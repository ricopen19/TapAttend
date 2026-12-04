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

// 今日の列の列番号を、隣り合うものごとの組にする（今日の列は離れていることがある）。dates は FIRST_LESSON_COL 列目からの見出しの日付
function todayRuns_(dates, today) {
  const runs = []
  dates.forEach((d, i) => {
    if (headerDate_(d) !== today) return
    const col = FIRST_LESSON_COL + i
    const last = runs[runs.length - 1]
    if (last && last[last.length - 1] === col - 1) last.push(col)
    else runs.push([col])
  })
  return runs
}

// 時限順（時限未設定は最後）、同じ時限は列の順
const byPeriod_ = (a, b) => (a.period === null) - (b.period === null) || a.period - b.period || a.col - b.col

// 今日の出欠の1行分。生徒の今日の状態は、今日の列（休講を除く、SHR を含む）のうち値のある最も遅い時限の値。
// 確認済みは今日の値がある生徒の数。誰にも値が無いとき、欠席・遅刻・早退は null（0 ではなく「値なし」）。在籍には値の無い生徒も数える。
// 欠席は欠席だけ（公欠・忌引・出停は数えない）。columns: 今日の列 [{ period, state, values }]。students: [{ number, name, index }]
function summarizeToday_(columns, students) {
  const latest = latestSymbols_(columns, Math.max(0, ...columns.map(c => c.values.length), ...students.map(s => s.index + 1)))
  const symbols = students.map(s => latest[s.index])
  const confirmed = symbols.filter(symbol => symbol !== '').length
  const count = status => (confirmed === 0 ? null : symbols.filter(symbol => symbol === STATUS_TO_SYMBOL[status]).length)
  return {
    enrolled: students.length,
    confirmed,
    absent: count('absent'),
    late: count('late'),
    earlyLeave: count('earlyLeave'),
    absentees: students.filter((s, i) => symbols[i] === STATUS_TO_SYMBOL.absent).map(s => ({ number: s.number, name: s.name })),
  }
}

// 今日の未記録の授業（休講を除く）を時限順に「SHR」「2限 英語（田中）」の形で。teachers: クラスID → 担当教員（空なら科目だけ）
function unrecordedLessons_(columns, teachers) {
  return columns
    .filter(c => c.state === 'unrecorded')
    .sort(byPeriod_)
    .map(c => (c.period === 0 ? SHR_LABEL : `${c.period === null ? '時限？' : c.period + '限'} ${c.subject}${teachers[c.classId] ? `（${teachers[c.classId]}）` : ''}`))
}

// アプリにクラスがある学年組を、学年組名の順に。[{ groupSsId, gradeClass, teachers: クラスID → 担当教員 }]
function boardGroups_(classes) {
  const groups = new Map()
  classes.forEach(c => {
    const groupSsId = c.id.slice(0, c.id.indexOf(CLASS_ID_SEP))
    const g = groups.get(groupSsId) || { groupSsId, gradeClass: c.gradeClass, teachers: {} }
    g.teachers[c.id] = c.teacher
    groups.set(groupSsId, g)
  })
  return Array.from(groups.values()).sort((a, b) => String(a.gradeClass).localeCompare(String(b.gradeClass), 'ja', { numeric: true })) // 学年組が数値のセルでも落ちないように String にする
}

// --- サーバ関数 ---

// 学年組出席簿のうち今日の列と、A・B 列（番号・氏名）、今日の列の備考だけを読む（全体は読まない）。readGroupSheet_ と同じ形を返す。
// 今日の列は離れていることがあるので、隣り合う列ごとに読む
function readTodaySheet_(sheet, today) {
  const lastRow = sheet.getLastRow()
  const lastCol = sheet.getLastColumn()
  const bodyRows = Math.max(lastRow - HEADER_ROWS, 0)
  const students = studentsOf_(bodyRows > 0 ? sheet.getRange(HEADER_ROWS + 1, 1, bodyRows, 2).getValues() : [])
  const dates = lastCol >= FIRST_LESSON_COL ? sheet.getRange(1, FIRST_LESSON_COL, 1, lastCol - FIRST_LESSON_COL + 1).getValues()[0] : []
  const columns = todayRuns_(dates, today).flatMap(run => {
    const rows = sheet.getRange(1, run[0], Math.max(lastRow, HEADER_ROWS), run.length).getValues()
    const notes = bodyRows > 0 ? sheet.getRange(HEADER_ROWS + 1, run[0], bodyRows, run.length).getNotes() : []
    return run.map((col, j) => lessonColumnOf_(col, rows.slice(0, HEADER_ROWS).map(r => r[j]), rows.slice(HEADER_ROWS).map(r => r[j]), notes.map(r => r[j])))
  })
  return { students, columns, bodyRows }
}

const hasNote_ = note => String(note || '').trim() !== ''

// 全校の表の行の元になる、学年組の一覧。クラス一覧だけを読んで返す（学年組スプレッドシートも予定も読まないので、名前の行がすぐ出せる）。
// 行の中身はクライアントが getBoardRow で学年組ごとに読む
function getBoardGroups() {
  return boardGroups_(listClasses())
}

// 今日が SHR のある日か（shrToCreate_ と同じ判定）。予定（休業期間・祝日・学期）を読むので getBoardGroups とは別に呼ぶ。
// 予定が読めなくても全校の表は開けるよう、読めなければ false（SHR の欄だけ出さない）
function getShrDay() {
  const today = todayTokyo_()
  try {
    return shrToCreate_([], today, { closures: readClosures_(), holidays: holidaysBetween_(today, today), terms: readTerms_() })
  } catch (e) {
    console.error('今日が SHR のある日か判定できませんでした（false として返します）: ' + e)
    return false
  }
}

// 全校の表の1行。teachers は getBoardGroups が返したその学年組の担当教員。
// hasShr は今日の SHR の列があるか（無くて今日が SHR のある日なら、クライアントが未記録に SHR を足す）
function getBoardRow(groupSsId, teachers) {
  try {
    const { students, columns } = readTodaySheet_(getGroupSheet_(groupSsId), todayTokyo_())
    const noteCount = columns.reduce((n, c) => n + c.notes.filter(hasNote_).length, 0)
    return { ...summarizeToday_(columns, students), unrecorded: unrecordedLessons_(columns, teachers || {}), hasShr: columns.some(c => c.classId === SHR_LABEL), noteCount }
  } catch (e) {
    console.error(`今日の出欠: ${groupSsId} を読めませんでした: ` + e) // 行が読めなかった理由をログに残す（クライアントには失敗として返る）
    throw e
  }
}

// 今日の SHR の列が無ければ、未記録で作る。読んだ今日の分（readTodaySheet_）を返す。
// 先にロックの外で SHR があるか見て、作る必要があるときだけ予定を読んでロックを取り、ロックの中でもう一度確かめる（getAttendanceData と同じ）。
// 失敗しても学年組の画面は開けるようにする。
function ensureTodayShr_(sheet, today) {
  const first = readTodaySheet_(sheet, today)
  if (first.columns.some(c => c.classId === SHR_LABEL && c.date === today)) return first
  try {
    const schedule = { closures: readClosures_(), holidays: holidaysBetween_(today, today), terms: readTerms_() }
    return withLock_(() => {
      let read = readTodaySheet_(sheet, today)
      if (shrToCreate_(read.columns, today, schedule)) {
        appendUnrecordedLessons_(sheet, read.bodyRows, { subject: SHR_LABEL, id: SHR_LABEL }, [{ date: today, period: SHR_LABEL }])
        read = readTodaySheet_(sheet, today)
      }
      return read
    })
  } catch (e) {
    console.error('SHR の列の自動作成に失敗しました（学年組の画面はそのまま返します）: ' + e)
    return first
  }
}

// 学年組の画面。生徒と、今日の列を時限順に全部（SHR を含む。見出し・状態・各生徒のセル。入力できるのは shr: true の列だけ）、
// 今日の全教科・SHR の備考（時限順・番号順）を返す。
function getBoardGroup(groupSsId) {
  const today = todayTokyo_()
  const { students, columns } = ensureTodayShr_(getGroupSheet_(groupSsId), today)
  const group = boardGroups_(listClasses()).find(g => g.groupSsId === groupSsId)
  const teachers = group ? group.teachers : {}
  const todays = columns.sort(byPeriod_)
  const notes = todays
    .flatMap(c => students.filter(s => hasNote_(c.notes[s.index])).map(s => ({ col: c.col, period: c.period, subject: c.subject, number: s.number, name: s.name, note: c.notes[s.index] })))
    .sort((a, b) => (a.period === null) - (b.period === null) || a.period - b.period || a.number - b.number)
  return {
    date: today,
    students: students.map(s => ({ number: s.number, name: s.name })),
    columns: todays.map(c => {
      const cells = {}
      students.forEach(s => {
        const status = cellStatus_(c.values[s.index])
        const note = c.notes[s.index] || ''
        if (status !== null || note !== '') cells[s.number] = { status, note }
      })
      return { col: c.col, period: c.period, subject: c.subject, teacher: teachers[c.classId] || '', state: c.state, shr: c.classId === SHR_LABEL, cells }
    }),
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
