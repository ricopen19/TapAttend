// TapAttend GAS: 今日の出欠と SHR への欠席連絡（T42）。Code.gs の関数・定数を同じ名前空間で使う。
//
// SHR の列は、学年組出席簿に日ごとに1本（見出しの時限・科目・クラスID が `SHR`。時限は 0 として扱う）。
// どのクラスにも属さないので、クラスの出席簿・集計には出ない。引き継ぎ（Code.gs の inheritedRows_）は SHR の値も元にする。

// ⚠️ トップレベルでは Code.gs の定数・関数を読まない（GAS はファイルを名前順に実行するので、Board.gs が先に動く）。使うのは関数の中だけ。
// scripts/groupSheet.check.mjs が Board.gs を先に読んで、この誤りを見つける。

// 平日と土曜を毎日1コマある時間割とみなす。SHR を作る日の判定を lessonsToCreate_ に任せるため（試験期間は作るので exams は空にする）
const SHR_TIMETABLE = '月1,火1,水1,木1,金1,土1'

// --- 純粋関数（GAS の API を呼ばない。scripts/groupSheet.check.mjs が Code.gs と一緒に読んで検査する） ---

// 今日（today）の SHR の列を作るか。その日の SHR が既にあれば作らない。学期の外・祝日・休業期間・日曜は作らない（試験期間は作る）。
// columns: readGroupSheet_ の列。schedule: { closures, holidays, terms }
function shrToCreate_(columns, today, schedule) {
  if (columns.some(c => c.classId === SHR_LABEL && c.date === today)) return false
  return lessonsToCreate_(SHR_TIMETABLE, 0, today, today, { ...schedule, exams: [] }).length > 0
}

// 今日の出欠の1行分。生徒の今日の状態は、今日の列（休講を除く、SHR を含む）のうち値のある最も遅い時限の値。値がどこにも無い生徒は数えない（在籍には数える）。
// 欠席は欠席だけ（公欠・忌引・出停は数えない）。columns: 今日の列 [{ period, state, values }]。students: [{ number, name, index }]
function summarizeToday_(columns, students) {
  const latest = latestSymbols_(columns, Math.max(0, ...columns.map(c => c.values.length), ...students.map(s => s.index + 1)))
  const symbols = students.map(s => latest[s.index])
  const count = status => symbols.filter(symbol => symbol === STATUS_TO_SYMBOL[status]).length
  return {
    enrolled: students.length,
    absent: count('absent'),
    late: count('late'),
    earlyLeave: count('earlyLeave'),
    absentees: students.filter((s, i) => symbols[i] === STATUS_TO_SYMBOL.absent).map(s => ({ number: s.number, name: s.name })),
  }
}

// --- サーバ関数 ---

// 今日の列だけに備考（セルのノート）を付ける。ノートは出席簿全体を読むと重いので、今日の列を含む範囲だけ読む。
function attachTodayNotes_(sheet, bodyRows, columns) {
  columns.forEach(c => { c.notes = [] })
  if (columns.length === 0 || bodyRows === 0) return
  const first = Math.min(...columns.map(c => c.col))
  const last = Math.max(...columns.map(c => c.col))
  const notes = sheet.getRange(HEADER_ROWS + 1, first, bodyRows, last - first + 1).getNotes()
  columns.forEach(c => { c.notes = notes.map(r => r[c.col - first]) })
}

const hasNote_ = note => String(note || '').trim() !== ''

// 全校の今日の出欠。アプリにクラスがある学年組を1行ずつ（学年組名の順）。1つの学年組が読めなくても他の行は出す
function getBoard() {
  const today = todayTokyo_()
  const groups = new Map(listClasses().map(c => [c.id.slice(0, c.id.indexOf(CLASS_ID_SEP)), c.gradeClass]))
  return Array.from(groups, ([groupSsId, gradeClass]) => {
    try {
      const sheet = getGroupSheet_(groupSsId)
      const { students, columns, bodyRows } = readGroupSheet_(sheet, false)
      const todays = columns.filter(c => c.date === today)
      attachTodayNotes_(sheet, bodyRows, todays)
      const noteCount = todays.reduce((n, c) => n + c.notes.filter(hasNote_).length, 0)
      return { groupSsId, gradeClass, ...summarizeToday_(todays, students), noteCount }
    } catch (e) {
      console.error(`今日の出欠: ${gradeClass} を読めませんでした: ` + e)
      return { groupSsId, gradeClass, failed: true }
    }
  }).sort((a, b) => String(a.gradeClass).localeCompare(String(b.gradeClass), 'ja', { numeric: true })) // 学年組が数値のセルでも落ちないように String にする
}

// 今日の SHR の列が無ければ、未記録で作る。読んだ出席簿（readGroupSheet_）を返す。
// 先にロックの外で SHR があるか見て、作る必要があるときだけ予定を読んでロックを取り、ロックの中でもう一度確かめる（getAttendanceData と同じ）。
// 失敗しても学年組の画面は開けるようにする。
function ensureTodayShr_(sheet, today) {
  const first = readGroupSheet_(sheet, false)
  if (first.columns.some(c => c.classId === SHR_LABEL && c.date === today)) return first
  try {
    const schedule = { closures: readClosures_(), holidays: holidaysBetween_(today, today), terms: readTerms_() }
    return withLock_(() => {
      let read = readGroupSheet_(sheet, false)
      if (shrToCreate_(read.columns, today, schedule)) {
        appendUnrecordedLessons_(sheet, read.bodyRows, { subject: SHR_LABEL, id: SHR_LABEL }, [{ date: today, period: SHR_LABEL }])
        read = readGroupSheet_(sheet, false)
      }
      return read
    })
  } catch (e) {
    console.error('SHR の列の自動作成に失敗しました（学年組の画面はそのまま返します）: ' + e)
    return first
  }
}

// 学年組の画面。生徒、今日の SHR の列（無ければ null）の状態と各生徒の欠席連絡、今日の全教科・SHR の備考（時限順・番号順）を返す。
function getBoardGroup(groupSsId) {
  const today = todayTokyo_()
  const sheet = getGroupSheet_(groupSsId)
  const { students, columns, bodyRows } = ensureTodayShr_(sheet, today)
  const todays = columns.filter(c => c.date === today)
  attachTodayNotes_(sheet, bodyRows, todays)
  const shr = todays.find(c => c.classId === SHR_LABEL)
  const cells = {}
  if (shr) {
    students.forEach(s => {
      const status = cellStatus_(shr.values[s.index])
      const note = shr.notes[s.index] || ''
      if (status !== null || note !== '') cells[s.number] = { status, note }
    })
  }
  const notes = todays
    .flatMap(c => students.filter(s => hasNote_(c.notes[s.index])).map(s => ({ col: c.col, period: c.period, subject: c.subject, number: s.number, name: s.name, note: c.notes[s.index] })))
    .sort((a, b) => (a.period === null) - (b.period === null) || a.period - b.period || a.number - b.number)
  return {
    students: students.map(s => ({ number: s.number, name: s.name })),
    lesson: shr ? { date: shr.date, period: 0, state: shr.state } : null,
    cells,
    notes,
  }
}

// 欠席連絡（SHR の列への書き込み）。edits は saveAttendanceEdits と同じ形で、period は 0
function saveBoardEdits(groupSsId, edits) {
  withLock_(() => saveEditsIn_(getGroupSheet_(groupSsId), SHR_LABEL, edits))
}

// SHR を記録済みにする（空のセルを出席にする）。date は画面が開いている SHR の日付
function recordShr(groupSsId, date) {
  withLock_(() => recordLessonIn_(getGroupSheet_(groupSsId), SHR_LABEL, date, 0))
}
