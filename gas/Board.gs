// TapAttend GAS: 今日の出欠と SHR への欠席連絡（T42）。Code.gs の関数・定数を同じ名前空間で使う。
//
// SHR の列は、学年組出席簿に日ごとに1本（見出しの時限・科目・クラスID が `SHR`。時限は 0 として扱う）。
// どのクラスにも属さないので、クラスの出席簿・集計には出ない。引き継ぎ（Code.gs の inheritedRows_）は SHR の値も元にする。

// ⚠️ トップレベルでは Code.gs の定数・関数を読まない（GAS はファイルを名前順に実行するので、Board.gs が先に動く）。使うのは関数の中だけ。
// scripts/groupSheet.check.mjs が Board.gs を先に読んで、この誤りを見つける。

// --- 純粋関数（GAS の API を呼ばない。scripts/groupSheet.check.mjs が Code.gs と一緒に読んで検査する） ---

// 学年組の先頭の数字を学年番号として返す（1-1 → 1）。数字で始まらない名前は null（全学年共通の予定だけ適用）。
function gradeNumber_(gradeClass) {
  const m = /^\d+/.exec(String(gradeClass).trim())
  return m ? Number(m[0]) : null
}

// 学年組のラベル（1-1 → '1年'、数字で始まらない名前は 'その他'）。src/utils/boardRow.ts の gradeOf と同じ規則
function gradeLabelOf_(gradeClass) {
  const g = gradeNumber_(gradeClass)
  return g === null ? 'その他' : `${g}年`
}

// 登校日判定（T61）。src/utils/remainingLessons.ts の schoolDayOff と同じ規則。変えたら両方そろえる
// （scripts/groupSheet.check.mjs が同じ入力で突き合わせる）。
// 登校日なら null、非登校なら { reason, label }。学校行事は日曜・祝日より優先して登校日扱いとする。
function schoolDayOff_(ymd, grade, schedule) {
  const terms = schedule.terms || []
  if (terms.length === 0) return { reason: 'noTerms', label: '学期が未登録' }
  if (!terms.some(t => t.start <= ymd && ymd <= t.end)) return { reason: 'outOfTerm', label: '学期の外' }
  const closure = (schedule.closures || []).find(c => matchesGrade_(c.grades, grade) && c.start <= ymd && ymd <= c.end)
  if (closure) return { reason: 'closure', label: closure.name }
  if ((schedule.events || []).some(e => matchesGrade_(e.grades, grade) && e.start <= ymd && ymd <= e.end)) return null
  const dow = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10))).getUTCDay()
  if (dow === 0) return { reason: 'sunday', label: '日曜日' }
  const holiday = (schedule.holidays || []).find(h => h.date === ymd)
  if (holiday) return { reason: 'holiday', label: '祝日 ' + holiday.name }
  return null
}

// 全校・学年別の休業判定（T61）。groups の全学年が非登校なら allOff にまとめた理由を入れる。
function boardDayStatus_(today, groups, schedule) {
  const labels = [...new Set(groups.map(g => gradeLabelOf_(g.gradeClass)))]
  const byGrade = {}
  if (labels.length === 0) {
    return { allOff: schoolDayOff_(today, null, schedule), byGrade }
  }
  labels.forEach(label => {
    byGrade[label] = schoolDayOff_(today, gradeNumber_(label), schedule)
  })
  const offs = labels.map(label => byGrade[label])
  if (offs.every(o => o !== null)) {
    if (offs.some(o => o.reason === 'noTerms')) {
      return { allOff: { reason: 'noTerms', label: '学期が未登録' }, byGrade }
    }
    const uniqueLabels = [...new Set(offs.map(o => o.label))]
    const reason = offs.every(o => o.reason === offs[0].reason) ? offs[0].reason : 'closure'
    return { allOff: { reason, label: uniqueLabels.join('・') }, byGrade }
  }
  return { allOff: null, byGrade }
}

// 今日（today）の SHR の列を作るか。その日の SHR が既にあれば作らない。非登校日は作らない（試験期間・学校行事は作る）。
// columns: readGroupSheet_ の列。schedule: { closures, events?, holidays, terms }。grade は学年番号か null（省略時は null）
function shrToCreate_(columns, today, schedule, grade) {
  if (columns.some(c => c.classId === SHR_LABEL && c.date === today)) return false
  return schoolDayOff_(today, grade === undefined ? null : grade, schedule) === null
}

// 対象期間（startDate〜endDate、両端含む）の列の列番号を、隣り合うものごとの組にする。dates は FIRST_LESSON_COL 列目からの見出しの日付
function dateRangeRuns_(dates, startDate, endDate) {
  const runs = []
  dates.forEach((d, i) => {
    const ymd = headerDate_(d)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd) || ymd < startDate || ymd > endDate) return
    const col = FIRST_LESSON_COL + i
    const last = runs[runs.length - 1]
    if (last && last[last.length - 1] === col - 1) last.push(col)
    else runs.push([col])
  })
  return runs
}

// 今日の列の列番号を、隣り合うものごとの組にする（今日の列は離れていることがある）。dates は FIRST_LESSON_COL 列目からの見出しの日付
const todayRuns_ = (dates, today) => dateRangeRuns_(dates, today, today)

// 実在する yyyy-MM-dd かどうかを検証する（2026-02-30 等を拒否）
function isValidYmd_(ymd) {
  if (typeof ymd !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return false
  const y = +ymd.slice(0, 4), m = +ymd.slice(5, 7), d = +ymd.slice(8, 10)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

// startDate〜endDate の日数（両端を含む）
function daysInclusive_(startDate, endDate) {
  const toUtc = ymd => Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10))
  return Math.round((toUtc(endDate) - toUtc(startDate)) / 86400000) + 1
}

// startDate〜endDate の全日付（yyyy-MM-dd）配列
function listDates_(startDate, endDate) {
  const toUtc = ymd => Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10))
  const out = []
  for (let t = toUtc(startDate); t <= toUtc(endDate); t += 86400000) {
    out.push(new Date(t).toISOString().slice(0, 10))
  }
  return out
}

// 時限順（時限未設定は最後）、同じ時限は列の順
const byPeriod_ = (a, b) => (a.period === null) - (b.period === null) || a.period - b.period || a.col - b.col

// 日付昇順 → 時限順（T62）
const byDateAndPeriod_ = (a, b) => (a.date === b.date ? byPeriod_(a, b) : (a.date < b.date ? -1 : 1))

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

// 学年組出席簿のうち対象期間（startDate〜endDate、両端含む）の列と、A・B 列（番号・氏名）、対象列の備考だけを読む（全体は読まない）。readGroupSheet_ と同じ形を返す。
// 対象期間の列は離れていることがあるので、隣り合う列ごとに読む
function readRangeSheet_(sheet, startDate, endDate) {
  const lastRow = sheet.getLastRow()
  const lastCol = sheet.getLastColumn()
  const bodyRows = Math.max(lastRow - HEADER_ROWS, 0)
  const students = studentsOf_(bodyRows > 0 ? sheet.getRange(HEADER_ROWS + 1, 1, bodyRows, 2).getValues() : [])
  const dates = lastCol >= FIRST_LESSON_COL ? sheet.getRange(1, FIRST_LESSON_COL, 1, lastCol - FIRST_LESSON_COL + 1).getValues()[0] : []
  const columns = dateRangeRuns_(dates, startDate, endDate).flatMap(run => {
    const rows = sheet.getRange(1, run[0], Math.max(lastRow, HEADER_ROWS), run.length).getValues()
    const notes = bodyRows > 0 ? sheet.getRange(HEADER_ROWS + 1, run[0], bodyRows, run.length).getNotes() : []
    return run.map((col, j) => lessonColumnOf_(col, rows.slice(0, HEADER_ROWS).map(r => r[j]), rows.slice(HEADER_ROWS).map(r => r[j]), notes.map(r => r[j])))
  })
  return { students, columns, bodyRows }
}

// 今日の列と、A・B 列（番号・氏名）、今日の列の備考だけを読む。readRangeSheet_ に委譲する。
function readTodaySheet_(sheet, today) {
  return readRangeSheet_(sheet, today, today)
}

const hasNote_ = note => String(note || '').trim() !== ''

// 今日の出欠の初回取得（T61）。学年組の一覧と、今日の登校日判定（全校休業理由・学年別休業理由）を1往復で返す。
// 祝日カレンダーの取得失敗は「祝日なし」、予定タブの取得失敗は「全学年登校日扱い」に倒し、表が開けるようにする。
function getBoardInit() {
  const groups = boardGroups_(listClasses())
  const today = todayTokyo_()
  try {
    let holidays = []
    try {
      holidays = holidaysBetween_(today, today)
    } catch (e) {
      console.error('祝日の取得に失敗しました（祝日なしとして扱います）: ' + e)
    }
    const schedule = { closures: readClosures_(), events: readEvents_(), holidays, terms: readTerms_() }
    return { groups, dayStatus: boardDayStatus_(today, groups, schedule) }
  } catch (e) {
    console.error('予定の取得に失敗しました（全学年登校日として扱います）: ' + e)
    const byGrade = {}
    groups.forEach(g => { byGrade[gradeLabelOf_(g.gradeClass)] = null })
    return { groups, dayStatus: { allOff: null, byGrade } }
  }
}

// 全校の表の1行。teachers は getBoardInit が返したその学年組の担当教員。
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
function ensureTodayShr_(sheet, today, grade) {
  const first = readTodaySheet_(sheet, today)
  if (first.columns.some(c => c.classId === SHR_LABEL && c.date === today)) return first
  try {
    const schedule = { closures: readClosures_(), events: readEvents_(), holidays: holidaysBetween_(today, today), terms: readTerms_() }
    return withLock_(() => {
      let read = readTodaySheet_(sheet, today)
      if (shrToCreate_(read.columns, today, schedule, grade)) {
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
  const group = boardGroups_(listClasses()).find(g => g.groupSsId === groupSsId)
  const teachers = group ? group.teachers : {}
  const grade = group ? gradeNumber_(group.gradeClass) : null
  const { students, columns } = ensureTodayShr_(getGroupSheet_(groupSsId), today, grade)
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

// 担任出席簿（T62）。指定期間（両端含む最大31日）の生徒・全列（日付昇順 → byPeriod_ 順）・非登校日辞書を返す。
// 閲覧専用のため SHR の自動作成や書き込みは行わない。
function getHomeroomAttendance(groupSsId, startDate, endDate) {
  if (!isValidYmd_(startDate) || !isValidYmd_(endDate)) {
    throw new Error('日付の形式が不正です（yyyy-MM-dd）')
  }
  if (startDate > endDate) {
    throw new Error('開始日は終了日以前にしてください')
  }
  if (daysInclusive_(startDate, endDate) > 31) {
    throw new Error('期間は31日以内で指定してください')
  }
  const sheet = getGroupSheet_(groupSsId)
  const { students, columns } = readRangeSheet_(sheet, startDate, endDate)
  const group = boardGroups_(listClasses()).find(g => g.groupSsId === groupSsId)
  const teachers = group ? group.teachers : {}
  const grade = group ? gradeNumber_(group.gradeClass) : null
  const sorted = columns.slice().sort(byDateAndPeriod_)
  let dayOffs = {}
  try {
    let holidays = []
    try {
      holidays = holidaysBetween_(startDate, endDate)
    } catch (e) {
      console.error('祝日の取得に失敗しました（祝日なしとして扱います）: ' + e)
    }
    const schedule = { closures: readClosures_(), events: readEvents_(), holidays, terms: readTerms_() }
    listDates_(startDate, endDate).forEach(ymd => {
      const off = schoolDayOff_(ymd, grade, schedule)
      if (off !== null) dayOffs[ymd] = off
    })
  } catch (e) {
    console.error('予定の取得に失敗しました（全日登校日として扱います）: ' + e)
    dayOffs = {}
  }
  return {
    startDate,
    endDate,
    students: students.map(s => ({ number: s.number, name: s.name })),
    columns: sorted.map(c => {
      const cells = {}
      students.forEach(s => {
        const status = cellStatus_(c.values[s.index])
        const note = c.notes[s.index] || ''
        if (status !== null || note !== '') cells[s.number] = { status, note }
      })
      return {
        date: c.date,
        col: c.col,
        period: c.period,
        subject: c.subject,
        teacher: teachers[c.classId] || '',
        state: c.state,
        shr: c.classId === SHR_LABEL,
        cells,
      }
    }),
    dayOffs,
  }
}
