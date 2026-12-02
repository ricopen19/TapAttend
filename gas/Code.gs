// TapAttend GAS バックエンド
//
// スプレッドシート構成:
// - 名簿マスタ（学年ごとに別スプレッドシート、IDは「設定」タブで管理）: 学年組と同名タブ。
//   3行目ヘッダー、4行目以降がデータ。A列=出席番号、C列=氏名。読み取り専用。
// - 司令塔スプレッドシート（ATTENDANCE_SPREADSHEET_ID）: 初回アクセス時に「TapAttend出欠データ」の
//   名前で自動作成される索引ファイル。作成後にリネームしてよく、本番では「TapAttend設定シート」に
//   改名済み（コードはIDで開くのでファイル名には依存しない）。ATTENDANCE_FOLDER_NAME のフォルダとは別物。
//   - 「クラス一覧」タブ: 学年組, 教科名, 組スプレッドシートID, タブ名, 表示順, 作成日時, 担当教員, 時間割（`月1,水3` 形式）
//   - 「試験」タブ: 名称, 初日, 1年, 2年, 3年（チェックボックス）。「休業期間」タブ: 名称, 開始日, 終了日。管理者が直接書く（T39）
//   - 「設定」タブ: 学年, スプレッドシートID（名簿マスタの参照先。年度更新時はここを書き換える）
// - 組ごとの出欠データ（`${年度}_${学年組}_出欠席データ`、ATTENDANCE_FOLDER_NAME フォルダ配下に自動作成）:
//   「出席簿」タブ1枚が学年組出席簿（出欠データの正本）。見出し5行（日付 / 時限 / 科目 / クラスID / 状態）、
//   6行目から生徒（A列=出席番号, B列=氏名）、C列以降=授業日の列（1列=1クラスの1授業日、日付＋時限）。
//   セルの値=出欠記号、セルのノート=その日の備考。見出しはすべて書式なしテキスト。「状態」行は T41b 用で今は空。
//   番号・氏名はクラス作成時と「名簿を再取り込み」（syncRoster）のときだけ名簿マスタから取り込む（学年組の全クラスに効く）。
//   1つのスプレッドシートが学年組全体×1年分に膨れ上がらないよう、学年組単位でファイルを分けている。
//   T41a 以前は教科ごとのタブ（`教科名_担当者名`）だった。移行後は「旧_」付きで残る（migrateToGroupSheetForReal）。
//
// クラスの id はクライアントに対しては `${組スプレッドシートID}:${タブ名}` という不透明な文字列として渡す。
// 学年組のリネームは非対応（別ファイルへの移動が必要になるため）。クラスを削除して作り直してもらう。
//
// 初回セットアップ: 司令塔スプレッドシート（TapAttend設定シート）の「設定」タブに学年とスプレッドシートIDを入力する。

const CLASS_LIST_SHEET = 'クラス一覧'
const SETTINGS_SHEET = '設定'
const EXAM_SHEET = '試験'
const CLOSURE_SHEET = '休業期間'
const HOLIDAY_CALENDAR_ID = 'ja.japanese#holiday@group.v.calendar.google.com'
const ATTENDANCE_FOLDER_NAME = 'TapAttend出欠データ'
const CLASS_ID_SEP = ':'
const ATTENDANCE_SHEET = '出席簿'
const BUILDING_SHEET = '出席簿_作成中' // 移行中の組み立て用。照合に通ってから「出席簿」に改名する
const OLD_TAB_PREFIX = '旧_'
const HEADER_LABELS = ['日付', '時限', '科目', 'クラスID', '状態']
const HEADER_ROWS = HEADER_LABELS.length
const FIRST_LESSON_COL = 3

const STATUS_TO_SYMBOL = {
  present: '○',
  absent: '／',
  late: '遅',
  earlyLeave: '早',
  official: '公',
  mourning: '忌',
  suspension: '停',
}

const SYMBOL_TO_STATUS = Object.keys(STATUS_TO_SYMBOL).reduce((acc, status) => {
  acc[STATUS_TO_SYMBOL[status]] = status
  return acc
}, {})

function symbolToStatus_(symbol) {
  return SYMBOL_TO_STATUS[symbol] || 'present'
}

// 空のセルは未記録（null）。記号があれば状態にする（知らない記号は出席）
function cellStatus_(symbol) {
  return symbol === '' ? null : symbolToStatus_(symbol)
}

// --- 純粋関数（GAS の API を呼ばない。scripts/groupSheet.check.mjs が Code.gs を読んで検査する） ---

// 授業日のキー。クライアントの lessonKey（src/types）と同じ形にする。period は数値か null（時限未設定）
function lessonKey_(date, period) {
  return date + '#' + (period === null ? '' : period)
}

// 移行の時限の割り当て: その曜日の時間割のコマが1つならその時限、0個・2個以上なら null（時限未設定）
function assignPeriod_(timetable, ymd) {
  const [y, m, d] = ymd.split('-').map(Number)
  const day = '日月火水木金土'[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]
  const periods = new Set(String(timetable || '').split(',').map(x => x.trim())
    .filter(x => /^[月火水木金土][1-7]$/.test(x) && x[0] === day).map(x => Number(x[1])))
  return periods.size === 1 ? [...periods][0] : null
}

// 引き継ぎ: 同じ日で、新しい授業日より前の時限のうち最も遅い時限の列（どのクラスでもよい。同じ時限に複数列あれば
// どれか1本で欠席なら欠席）で欠席の行を返す。時限未設定の列は元にしない。
// columns: [{ date, period, values }]（values は生徒の行ごとの出欠記号）。戻り値は行の添字（昇順）。
function inheritedAbsentRows_(columns, date, period) {
  const before = columns.filter(c => c.date === date && c.period !== null && c.period < period)
  if (before.length === 0) return []
  const latest = Math.max(...before.map(c => c.period))
  const rows = new Set()
  before.filter(c => c.period === latest).forEach(c => {
    c.values.forEach((v, i) => { if (v === STATUS_TO_SYMBOL.absent) rows.add(i) })
  })
  return [...rows].sort((a, b) => a - b)
}

// クラス作成/削除や出欠の書き込みが複数教員から同時に来た場合の競合を防ぐ
// ponytail: スクリプト全体で単一ロック。学校規模の同時アクセスなら10秒以内に収まる想定。
// 待ち時間が問題になったらクラスID単位のロックに分ける。
function withLock_(fn) {
  const lock = LockService.getScriptLock()
  lock.waitLock(10000)
  try {
    return fn()
  } finally {
    lock.releaseLock()
  }
}

function doGet() {
  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle('TapAttend')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1.0, user-scalable=no')
}

function gradeOf_(gradeClass) {
  const m = String(gradeClass).match(/^\d+/)
  if (!m) throw new Error('学年組の先頭が数字ではないため学年を判定できません: ' + gradeClass)
  return m[0]
}

// 学年ごとの名簿マスタIDは司令塔スプレッドシート（TapAttend設定シート）の「設定」タブ（学年, スプレッドシートID）で管理する。
// 年度更新時はGASエディタを触らず、このタブのセルを書き換えるだけでよい。
function getSettingsSheet_() {
  const ss = getAttendanceSs_()
  let sheet = ss.getSheetByName(SETTINGS_SHEET)
  if (!sheet) {
    sheet = ss.insertSheet(SETTINGS_SHEET)
    sheet.getRange(1, 1, 1, 2).setValues([['学年', 'スプレッドシートID']])
  }
  return sheet
}

// ponytail: SpreadsheetApp.openById は呼ぶたびにGoogle側と通信が発生し無視できない遅さになるため、
// 1回のリクエスト（1回のスクリプト実行）内では同じスプレッドシートを開き直さず使い回す。
const rosterSsCache_ = {}

function getRosterSs_(gradeClass) {
  const grade = gradeOf_(gradeClass)
  if (rosterSsCache_[grade]) return rosterSsCache_[grade]

  const sheet = getSettingsSheet_()
  const lastRow = sheet.getLastRow()
  const row = lastRow > 1
    ? sheet.getRange(2, 1, lastRow - 1, 2).getValues().find(r => String(r[0]).trim() === grade)
    : null
  if (!row || !row[1]) {
    throw new Error(`${grade}学年の名簿マスタのスプレッドシートIDが「設定」タブに登録されていません。`)
  }
  const ss = SpreadsheetApp.openById(String(row[1]).trim())
  rosterSsCache_[grade] = ss
  return ss
}

let attendanceSs_ = null

function getAttendanceSs_() {
  if (attendanceSs_) return attendanceSs_

  const props = PropertiesService.getScriptProperties()
  let id = props.getProperty('ATTENDANCE_SPREADSHEET_ID')
  if (id) {
    attendanceSs_ = SpreadsheetApp.openById(id)
    // 司令塔ファイルをフォルダ配下へ移す機能より前に作られたデプロイの自己修復。
    // フラグで1回だけ実行し、以降はプロパティ読み取り1回で素通りする。
    // 共有は付随機能なので、Drive側の一時失敗で本体の読み書きを止めない（次回再試行）。
    if (!props.getProperty('ATTENDANCE_SS_IN_FOLDER')) {
      try {
        moveIntoAttendanceFolder_(id)
        props.setProperty('ATTENDANCE_SS_IN_FOLDER', '1')
      } catch (e) {
        console.error('司令塔ファイルのフォルダ移動に失敗（次回再試行）: ' + e)
      }
    }
    return attendanceSs_
  }

  // 自動生成時の名前。作成後は ID で開くので、運用側でリネームしてよい（本番は「TapAttend設定シート」）。
  const ss = SpreadsheetApp.create('TapAttend出欠データ')
  props.setProperty('ATTENDANCE_SPREADSHEET_ID', ss.getId())
  moveIntoAttendanceFolder_(ss.getId())
  props.setProperty('ATTENDANCE_SS_IN_FOLDER', '1')
  const sheet = ss.getSheets()[0]
  sheet.setName(CLASS_LIST_SHEET)
  sheet.getRange(1, 1, 1, 8).setValues([['学年組', '教科名', '組スプレッドシートID', 'タブ名', '表示順', '作成日時', '担当教員', '時間割']])
  attendanceSs_ = ss
  getSettingsSheet_()
  return ss
}

let attendanceFolder_ = null

function getAttendanceFolder_() {
  if (attendanceFolder_) return attendanceFolder_

  const props = PropertiesService.getScriptProperties()
  let id = props.getProperty('ATTENDANCE_FOLDER_ID')
  if (id) {
    attendanceFolder_ = DriveApp.getFolderById(id)
    return attendanceFolder_
  }

  const folder = DriveApp.createFolder(ATTENDANCE_FOLDER_NAME)
  props.setProperty('ATTENDANCE_FOLDER_ID', folder.getId())
  attendanceFolder_ = folder
  return attendanceFolder_
}

// SpreadsheetApp.create はルート直下にファイルを作る。教員への共有はこのフォルダを
// 「閲覧者」で1回共有するだけで済むよう（配下のファイルは共有設定を継承する）、
// 作成したスプレッドシートは必ずフォルダ配下へ移動する。編集はWebアプリ経由のみ。
function moveIntoAttendanceFolder_(fileId) {
  const file = DriveApp.getFileById(fileId)
  getAttendanceFolder_().addFile(file)
  DriveApp.getRootFolder().removeFile(file)
}

// 学校年度（4月始まり）。1〜3月は前年度扱い。
function fiscalYear_() {
  const now = new Date()
  const month = Number(Utilities.formatDate(now, 'Asia/Tokyo', 'M'))
  const year = Number(Utilities.formatDate(now, 'Asia/Tokyo', 'yyyy'))
  return month < 4 ? year - 1 : year
}

function sanitizeSheetName_(name) {
  return name.replace(/[[\]*/\\?:]/g, '_').slice(0, 90)
}

function encodeClassId_(groupSsId, tabName) {
  return groupSsId + CLASS_ID_SEP + tabName
}

function decodeClassId_(id) {
  const i = String(id).indexOf(CLASS_ID_SEP)
  if (i === -1) throw new Error('不正なクラスIDです: ' + id)
  return { groupSsId: id.slice(0, i), tabName: id.slice(i + 1) }
}

// ponytail: グループスプレッドシートも同じ理由（openByIdの通信コスト）で1回のリクエスト内は使い回す。
const groupSsCache_ = {}

function openGroupSs_(groupSsId) {
  if (groupSsCache_[groupSsId]) return groupSsCache_[groupSsId]
  const ss = SpreadsheetApp.openById(groupSsId)
  groupSsCache_[groupSsId] = ss
  return ss
}

function findGroupSpreadsheetId_(gradeClass) {
  const listSheet = getAttendanceSs_().getSheetByName(CLASS_LIST_SHEET)
  const lastRow = listSheet.getLastRow()
  if (lastRow < 2) return null
  const values = listSheet.getRange(2, 1, lastRow - 1, 4).getValues()
  const row = values.find(r => r[0] === gradeClass)
  return row ? row[2] : null
}

// 学年組ごとに1ファイル。既にその学年組のクラスがあれば同じファイルを使い回し、
// 無ければ新規作成する（教科タブはcreateClass側で追加する）。
function getOrCreateGroupSpreadsheet_(gradeClass) {
  const existingId = findGroupSpreadsheetId_(gradeClass)
  if (existingId) return { id: existingId, ss: openGroupSs_(existingId), isNew: false }

  const name = `${fiscalYear_()}_${gradeClass}_出欠席データ`
  const ss = SpreadsheetApp.create(name)
  moveIntoAttendanceFolder_(ss.getId())
  groupSsCache_[ss.getId()] = ss
  return { id: ss.getId(), ss, isNew: true }
}

function getRoster(gradeClass) {
  const ss = getRosterSs_(gradeClass)
  const sheet = ss.getSheetByName(gradeClass)
  if (!sheet) throw new Error('名簿シートが見つかりません: ' + gradeClass)
  const lastRow = sheet.getLastRow()
  if (lastRow < 4) return []
  const values = sheet.getRange(4, 1, lastRow - 3, 3).getValues()
  return values
    .filter(row => row[0] !== '' && row[0] !== null)
    .map(row => ({ number: row[0], name: row[2] }))
}

function listClasses() {
  const ss = getAttendanceSs_()
  const sheet = ss.getSheetByName(CLASS_LIST_SHEET)
  const lastRow = sheet.getLastRow()
  if (lastRow < 2) return []
  const values = sheet.getRange(2, 1, lastRow - 1, 8).getValues()
  // 日付に化けた値を返すと google.script.run が応答しなくなるため、黙って固まらず原因を伝える
  values.forEach((row, i) => {
    if ([row[0], row[1], row[3]].some(v => v instanceof Date)) {
      throw new Error(`クラス一覧の学年組が日付に変換されています（行 ${i + 2}）。セルを書式なしテキストにして入力し直してください`)
    }
  })
  return values
    .filter(row => row[2] && row[3])
    .map(row => ({
      id: encodeClassId_(row[2], row[3]),
      gradeClass: row[0],
      subject: row[1],
      teacher: row[6] || '',
      sortOrder: row[4],
      createdAt: row[5],
      timetable: String(row[7] || ''),
    }))
    .sort((a, b) => a.sortOrder - b.sortOrder)
}

function createClass(gradeClass, subject, teacher) {
  return withLock_(() => {
    const teacherName = String(teacher || '').trim()

    // 名簿が引けないなら、クラス一覧・クラスシートを作る前に失敗させる（壊れたクラスを残さない）
    const roster = getRoster(gradeClass)

    const classes = listClasses()
    if (classes.some(c => c.gradeClass === gradeClass && c.subject === subject)) {
      throw new Error(`${gradeClass} の ${subject} は既に存在します。`)
    }

    const { ss: groupSs, id: groupSsId, isNew } = getOrCreateGroupSpreadsheet_(gradeClass)
    // クラス ID は 組スプレッドシートID:タブ名。T41a 以降タブは作らず、名前としてだけ使い、rename でも変わらない。
    const tabName = sanitizeSheetName_(teacherName ? `${subject}_${teacherName}` : subject)
    const id = encodeClassId_(groupSsId, tabName)
    if (classes.some(c => c.id === id)) {
      throw new Error(`${gradeClass} に「${tabName}」のクラスが既に存在します。`)
    }

    // 出席簿タブと名簿を先に用意する（移行前の学年組ならここで止まり、失敗してもクラス一覧に行だけ残らない）。
    // 学年組の最初のクラスなら出席簿タブを作る（クラスごとのタブは作らない）。
    const sheet = isNew ? initAttendanceSheet_(groupSs.getSheets()[0]) : getGroupSheet_(groupSsId)
    mergeRoster_(sheet, roster)

    const listSheet = getAttendanceSs_().getSheetByName(CLASS_LIST_SHEET)
    const createdAt = new Date().toISOString()
    const sortOrder = classes.length > 0 ? Math.max(...classes.map(c => c.sortOrder)) + 1 : 0
    // appendRow だと「1-1」が日付に変換されるため、sortOrder 以外を書式なしテキストにして書く
    const newRow = listSheet.getRange(listSheet.getLastRow() + 1, 1, 1, 7)
    newRow.setNumberFormats([['@', '@', '@', '@', 'General', '@', '@']])
    newRow.setValues([[gradeClass, subject, groupSsId, tabName, sortOrder, createdAt, teacherName]])

    return { id, gradeClass, subject, teacher: teacherName, sortOrder, createdAt, timetable: '' }
  })
}

// クラス一覧からidに一致する行を探す。見つからなければnull。
function findClassRow_(id) {
  const listSheet = getAttendanceSs_().getSheetByName(CLASS_LIST_SHEET)
  const values = listSheet.getDataRange().getValues()
  for (let i = 1; i < values.length; i++) {
    if (encodeClassId_(values[i][2], values[i][3]) === id) {
      return { listSheet, rowIndex: i + 1, groupSsId: values[i][2], tabName: values[i][3] }
    }
  }
  return null
}

// 学年組の変更は非対応（別ファイルへの移動が必要になるため）。教科名と担当教員を変更できる。
function renameClass(id, gradeClass, subject, teacher) {
  withLock_(() => {
    const current = getClassInfo_(id)
    if (current.gradeClass !== gradeClass) {
      throw new Error('学年組は変更できません。クラスを削除して作り直してください。')
    }
    const row = findClassRow_(id)
    if (!row) throw new Error('クラスが見つかりません: ' + id)
    // 出席簿の科目の見出し（3行目）も書き換える。先に書いて、失敗したらクラス一覧は変えない
    const sheet = getGroupSheet_(row.groupSsId)
    const range = sheet.getRange(3, 1, 1, Math.max(sheet.getLastColumn(), FIRST_LESSON_COL - 1))
    const values = range.getValues()
    readGroupSheet_(sheet, false).columns.filter(c => c.classId === id).forEach(c => { values[0][c.col - 1] = subject })
    range.setValues(values)
    row.listSheet.getRange(row.rowIndex, 2).setValue(subject)
    row.listSheet.getRange(row.rowIndex, 7).setValue(String(teacher || '').trim())
  })
}

// 時間割（T39）: `月1,水3` 形式。曜日は月〜土、時限は1〜7。空文字＝未設定。
const TIMETABLE_PATTERN = /^([月火水木金土][1-7])(,[月火水木金土][1-7])*$/
const TIMETABLE_COL = 8

// 変わった複数クラスを1回の呼び出しで保存する（T46）。changes: [{ id, timetable }]。
// 形式の検査と行の存在確認を先に全部済ませ、1件でも不正なら何も書かない。
function saveTimetables(changes) {
  const items = changes.map(c => {
    const value = String(c.timetable || '').trim()
    if (value && !TIMETABLE_PATTERN.test(value)) throw new Error('時間割の形式が不正です: ' + value)
    return { id: c.id, value }
  })
  withLock_(() => {
    const rows = items.map(it => {
      const row = findClassRow_(it.id)
      if (!row) throw new Error('クラスが見つかりません: ' + it.id)
      return { row, value: it.value }
    })
    if (rows.length > 0) {
      const header = rows[0].row.listSheet.getRange(1, TIMETABLE_COL)
      if (!header.getValue()) header.setValue('時間割') // 時間割列より前に作られた司令塔の自己修復
    }
    rows.forEach(({ row, value }) => {
      const cell = row.listSheet.getRange(row.rowIndex, TIMETABLE_COL)
      cell.setNumberFormat('@')
      cell.setValue(value)
    })
  })
}

// 予定（T39）。試験・休業期間・祝日をまとめて返す。日付はすべて yyyy-MM-dd の文字列
// （Date を返すと google.script.run が応答しなくなる）。クラス一覧とは別呼び出しにして表示を待たせない。
function getSchedule() {
  return {
    exams: readExams_(),
    closures: readClosures_(),
    holidays: getHolidays_(),
  }
}

function toYmd_(v) {
  const tz = Session.getScriptTimeZone()
  if (v instanceof Date) return isNaN(v.getTime()) ? null : Utilities.formatDate(v, tz, 'yyyy-MM-dd')
  const m = String(v).trim().match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})$/)
  if (!m) return null
  const d = new Date(+m[1], +m[2] - 1, +m[3])
  if (d.getMonth() !== +m[2] - 1) return null // 2/30 など
  return Utilities.formatDate(d, tz, 'yyyy-MM-dd')
}

// 管理者が書くタブ。無ければ見出し付きで作る。日付でない行は読み飛ばしてログに出す（全体は止めない）。
function readAdminSheet_(name, headers, onCreate, parseRow) {
  const ss = getAttendanceSs_()
  let sheet = ss.getSheetByName(name)
  if (!sheet) {
    sheet = ss.insertSheet(name)
    sheet.getRange(1, 1, 1, headers.length).setValues([headers])
    onCreate(sheet)
  }
  const lastRow = sheet.getLastRow()
  if (lastRow < 2) return []
  const out = []
  sheet.getRange(2, 1, lastRow - 1, headers.length).getValues().forEach((row, i) => {
    if (row.every(v => v === '' || v === false)) return
    const parsed = parseRow(row)
    if (parsed) out.push(parsed)
    else console.warn(`「${name}」タブの ${i + 2} 行目を読み飛ばしました（日付が不正）: ${JSON.stringify(row)}`)
  })
  return out
}

function readExams_() {
  return readAdminSheet_(EXAM_SHEET, ['名称', '初日', '1年', '2年', '3年'],
    sheet => {
      sheet.getRange(2, 3, 100, 3).insertCheckboxes()
      sheet.getRange(2, 2, 100, 1).setNumberFormat('yyyy-mm-dd')
    },
    row => {
      const start = toYmd_(row[1])
      if (!start) return null
      return { name: String(row[0]), start, grades: [1, 2, 3].filter(g => row[1 + g] === true) }
    })
}

function readClosures_() {
  return readAdminSheet_(CLOSURE_SHEET, ['名称', '開始日', '終了日'],
    sheet => sheet.getRange(2, 2, 100, 2).setNumberFormat('yyyy-mm-dd'),
    row => {
      const start = toYmd_(row[1])
      const end = toYmd_(row[2])
      if (!start || !end || end < start) return null
      return { name: String(row[0]), start, end }
    })
}

// 「日本の祝日」カレンダーには節分などの祝日でない行事も入る。見分けはここ1か所に集める。
// 説明欄の1行目が、祝日は「祝日」、節分・七夕・銀行休業日などは「祭日」（2026-12 に実カレンダーで確認）。
// 祭日の2行目には「[日本の祝日] に移動」という案内文があるので、部分一致では見分けられない。
function isPublicHoliday_(event) {
  return String(event.getDescription() || '').split('\n')[0].trim() === '祝日'
}

// 今日から約13か月先までの祝日 [{ date, name }]。カレンダーを毎回読まないよう数時間キャッシュする（CacheService は最大6時間）。
// キーの版（holidays2）は値の形を変えたら上げる。古い形がキャッシュに残ると新しいクライアントが壊れた値を受け取るため。
function getHolidays_() {
  const tz = Session.getScriptTimeZone()
  const today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd')
  const cache = CacheService.getScriptCache()
  const key = 'holidays2:' + today
  const hit = cache.get(key)
  if (hit) return JSON.parse(hit)

  const calendar = CalendarApp.getCalendarById(HOLIDAY_CALENDAR_ID) || CalendarApp.subscribeToCalendar(HOLIDAY_CALENDAR_ID)
  const from = new Date()
  const to = new Date(from.getTime() + 400 * 86400000)
  const holidays = calendar.getEvents(from, to).filter(isPublicHoliday_)
    .map(e => ({ date: Utilities.formatDate(e.getAllDayStartDate(), tz, 'yyyy-MM-dd'), name: e.getTitle() }))
  cache.put(key, JSON.stringify(holidays), 6 * 60 * 60)
  return holidays
}

// そのクラスの列だけを出席簿から消す（ファイルは消さない。同じ学年組の他のクラスを巻き込まない）。
// 列を先に消してからクラス一覧の行を消す。途中で失敗しても行が残るので、もう一度削除できる。
function deleteClass(id) {
  withLock_(() => {
    const row = findClassRow_(id)
    if (!row) return
    const sheet = getGroupSheet_(row.groupSsId)
    const cols = readGroupSheet_(sheet, false).columns.filter(c => c.classId === id).map(c => c.col).sort((a, b) => b - a)
    // 右から、連続する列ごとにまとめて消す（列ごとに消すと列数ぶん通信する）
    for (let i = 0; i < cols.length;) {
      let j = i
      while (j + 1 < cols.length && cols[j + 1] === cols[j] - 1) j++
      sheet.deleteColumns(cols[j], j - i + 1)
      i = j + 1
    }
    row.listSheet.deleteRow(row.rowIndex)
  })
}

function getClassInfo_(id) {
  const classInfo = listClasses().find(c => c.id === id)
  if (!classInfo) throw new Error('クラスが見つかりません: ' + id)
  return classInfo
}


// --- 学年組出席簿（「出席簿」タブ） ---

function getGroupSheet_(groupSsId) {
  const sheet = openGroupSs_(groupSsId).getSheetByName(ATTENDANCE_SHEET)
  if (!sheet) {
    throw new Error('この学年組はまだ学年組出席簿に移行されていません。管理者が migrateToGroupSheetForReal を実行する必要があります。')
  }
  return sheet
}

function getClassSheet_(id) {
  return getGroupSheet_(decodeClassId_(id).groupSsId)
}

// 学年組の最初のクラスを作るとき、新規ファイルの先頭タブを出席簿にする
function initAttendanceSheet_(sheet) {
  sheet.setName(ATTENDANCE_SHEET)
  sheet.getRange(1, 1, HEADER_ROWS, 1).setNumberFormat('@').setValues(HEADER_LABELS.map(l => [l]))
  sheet.setFrozenRows(HEADER_ROWS)
  sheet.setFrozenColumns(FIRST_LESSON_COL - 1)
  return sheet
}

function ensureSize_(sheet, rows, cols) {
  if (sheet.getMaxRows() < rows) sheet.insertRowsAfter(sheet.getMaxRows(), rows - sheet.getMaxRows())
  if (sheet.getMaxColumns() < cols) sheet.insertColumnsAfter(sheet.getMaxColumns(), cols - sheet.getMaxColumns())
}

// 見出しの日付セル。書式なしテキストで書いているが、Date に化けていても文字列で返す（Date を返すと google.script.run が固まる）
function headerDate_(v) {
  return v instanceof Date ? (toYmd_(v) || '') : String(v).trim()
}

// 出席簿タブ全体を1回で読む。1学年組・1年で約1000列×40行の想定。
// students[].index と columns[].values/notes の添字は、見出し5行を除いた行（0始まり）で揃っている。
function readGroupSheet_(sheet, withNotes) {
  const width = Math.max(sheet.getLastColumn(), FIRST_LESSON_COL - 1)
  const rows = sheet.getRange(1, 1, Math.max(sheet.getLastRow(), HEADER_ROWS), width).getValues()
  const body = rows.slice(HEADER_ROWS)
  const notes = withNotes && body.length > 0 ? sheet.getRange(HEADER_ROWS + 1, 1, body.length, width).getNotes() : null
  const students = []
  body.forEach((r, i) => {
    if (r[0] !== '' && r[0] !== null) students.push({ number: Number(r[0]), name: String(r[1]), index: i })
  })
  const columns = []
  for (let c = FIRST_LESSON_COL - 1; c < width; c++) {
    const date = headerDate_(rows[0][c])
    if (date === '') continue
    columns.push({
      col: c + 1,
      date,
      period: rows[1][c] === '' ? null : Number(rows[1][c]),
      subject: String(rows[2][c]),
      classId: String(rows[3][c]),
      values: body.map(r => String(r[c])),
      notes: notes ? notes.map(r => r[c]) : null,
    })
  }
  return { students, columns, bodyRows: body.length }
}

// クライアント（src/types の LESSON_NOT_FOUND）がこの文言で再送の要否を見分ける。同じ文字列にしておくこと
const LESSON_NOT_FOUND = '授業日が見つかりません。画面を開き直してください。'

function findLessonCol_(columns, id, date, period) {
  const p = period === null || period === undefined || period === '' ? null : Number(period)
  return columns.find(c => c.classId === id && c.date === date && c.period === p)
}

// 名簿マスタの生徒（番号・氏名）を出席簿へ反映する。氏名が変わっていれば既存行を上書きし、
// 出席簿にいない生徒は末尾に追記する。学年組の全クラスに効く。
function mergeRoster_(sheet, roster) {
  const { students } = readGroupSheet_(sheet, false)
  const byNumber = new Map(students.map(s => [s.number, s]))
  const appended = []
  roster.forEach(r => {
    const s = byNumber.get(Number(r.number))
    if (!s) appended.push([r.number, r.name])
    else if (s.name !== String(r.name)) sheet.getRange(HEADER_ROWS + 1 + s.index, 2).setValue(r.name)
  })
  if (appended.length > 0) {
    const start = Math.max(sheet.getLastRow(), HEADER_ROWS) + 1
    ensureSize_(sheet, start + appended.length - 1, 2)
    sheet.getRange(start, 1, appended.length, 2).setValues(appended)
  }
}

function syncRoster(id) {
  return withLock_(() => {
    const classInfo = getClassInfo_(id)
    mergeRoster_(getClassSheet_(id), getRoster(classInfo.gradeClass))
    return getStudents(id)
  })
}

// 学年組の全生徒（クラスごとの対象生徒は T48）
function getStudents(id) {
  const { students } = readGroupSheet_(getClassSheet_(id), false)
  return students.map(s => ({ number: s.number, name: s.name }))
}

function getAttendanceData(id) {
  const { students, columns } = readGroupSheet_(getClassSheet_(id), true)
  const mine = columns.filter(c => c.classId === id)
  const records = {}
  mine.forEach(c => {
    const cells = {}
    // 未記録（空）で備考もないセルは含めない。備考だけあるセルは status が null（クライアントは空白で表し、集計に入れない）
    students.forEach(s => {
      const status = cellStatus_(c.values[s.index])
      const note = c.notes[s.index] || ''
      if (status !== null || note !== '') cells[s.number] = { status, note }
    })
    records[lessonKey_(c.date, c.period)] = cells
  })
  return {
    classId: id,
    students: students.map(s => ({ number: s.number, name: s.name })),
    lessons: mine.map(c => ({ date: c.date, period: c.period })),
    records,
  }
}

// 今日の授業日を period 限で追加する。初期値は全員出席だが、同じ学年組・同じ日の前の時限で欠席の生徒は欠席にする（引き継ぎ）。
// 戻り値の absent は欠席から始まる出席番号（クライアントが画面のデータを手元で更新する）。
// 他教員の同時操作は操作後に読み直さないため反映されない（画面を開き直せば正しくなる）。
function addLesson(id, period) {
  const p = Number(period)
  if (!(p >= 1 && p <= 7)) throw new Error('時限が不正です: ' + period)
  return withLock_(() => {
    const classInfo = getClassInfo_(id)
    const sheet = getClassSheet_(id)
    const { students, columns, bodyRows } = readGroupSheet_(sheet, false)
    const today = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd')
    if (findLessonCol_(columns, id, today, p)) throw new Error(`今日の${p}限の授業日は既にあります。`)

    const absentRows = new Set(inheritedAbsentRows_(columns, today, p))
    const isStudent = new Set(students.map(s => s.index))
    const col = Math.max(sheet.getLastColumn(), FIRST_LESSON_COL - 1) + 1
    ensureSize_(sheet, HEADER_ROWS + bodyRows, col)
    sheet.getRange(1, col, HEADER_ROWS - 1, 1).setNumberFormat('@').setValues([[today], [String(p)], [classInfo.subject], [id]])
    if (bodyRows > 0) {
      const cells = Array.from({ length: bodyRows }, (_, i) =>
        [!isStudent.has(i) ? '' : absentRows.has(i) ? STATUS_TO_SYMBOL.absent : STATUS_TO_SYMBOL.present])
      sheet.getRange(HEADER_ROWS + 1, col, bodyRows, 1).setValues(cells)
    }
    return { date: today, period: p, absent: students.filter(s => absentRows.has(s.index)).map(s => s.number) }
  })
}

function deleteLesson(id, date, period) {
  withLock_(() => {
    const sheet = getClassSheet_(id)
    const col = findLessonCol_(readGroupSheet_(sheet, false).columns, id, date, period)
    if (col) sheet.deleteColumn(col.col)
  })
}

// 日付と時限を変える。時限は 1〜7（時限未設定の列はここで時限を選ぶ）
function updateLesson(id, oldDate, oldPeriod, newDate, newPeriod) {
  const p = Number(newPeriod)
  if (!(p >= 1 && p <= 7) || !/^\d{4}-\d{2}-\d{2}$/.test(newDate)) throw new Error('日付または時限が不正です')
  withLock_(() => {
    const sheet = getClassSheet_(id)
    const { columns } = readGroupSheet_(sheet, false)
    const col = findLessonCol_(columns, id, oldDate, oldPeriod)
    if (!col) throw new Error(LESSON_NOT_FOUND)
    const dup = findLessonCol_(columns, id, newDate, p)
    if (dup && dup.col !== col.col) throw new Error(`その日付・時限の授業日は既に存在します: ${newDate} ${p}限`)
    sheet.getRange(1, col.col, 2, 1).setNumberFormat('@').setValues([[newDate], [String(p)]])
  })
}

// edits: [{ number, date, period, status, note }]
// 戻り値なし: クライアントは楽観的更新済みで、保存後のフル再取得は使っていない。
function saveAttendanceEdits(id, edits) {
  withLock_(() => {
    const sheet = getClassSheet_(id)
    const { students, columns } = readGroupSheet_(sheet, false)
    const rowByNumber = new Map(students.map(s => [s.number, s.index]))

    // 1件でも列が無ければ、何も書かずに止める（他の教員が授業日を消した・直した場合）
    const targets = edits.map(edit => ({ edit, col: findLessonCol_(columns, id, edit.date, edit.period) }))
    if (targets.some(t => !t.col)) throw new Error(LESSON_NOT_FOUND)

    // 列ごとに読んでまとめ書きする形も試したが、実行時間の揺れ（同じコードで1〜3秒）に埋もれて差を確認できなかったため、単純なこの形にしている。
    targets.forEach(({ edit, col }) => {
      const index = rowByNumber.get(edit.number)
      if (index === undefined) return
      const range = sheet.getRange(HEADER_ROWS + 1 + index, col.col)
      range.setValue(STATUS_TO_SYMBOL[edit.status] || '')
      range.setNote(edit.note || '')
    })
  })
}

// ===== T41a 移行（本番の移行が済んだら、別のコミットでこの節ごと消す） =====
//
// GAS エディタの「実行」は引数を渡せないため、引数なしの migrateToGroupSheetDryRun（試し実行。何も書かない）と
// migrateToGroupSheetForReal（本番）を実行する。本体の migrateToGroupSheet_ は末尾に _ を付けて一覧に出さない。
// 本体は引数が false 以外なら試し実行にする（うっかり本番にしない）。移行済み（「出席簿」タブがある）学年組は飛ばす。
// 組み立ては「出席簿_作成中」タブで行い、全セルの照合に通ってから、元のタブを「旧_」付きにし、最後に「出席簿」へ改名する。
// 途中で失敗しても、「出席簿」が無い学年組はもう一度実行すれば作成中タブを作り直して続きから進む。

function log_(msg) { Logger.log(msg) }

// 旧形式の教科タブを読む（改名済みなら「旧_」付きを探す）。無ければ null。
// A列=番号, B列=氏名, C列=メモ（移さない）, D列以降=授業日（見出し=日付）。
function readLegacyTab_(ss, tabName) {
  const sheet = ss.getSheetByName(tabName) || ss.getSheetByName(OLD_TAB_PREFIX + tabName)
  if (!sheet) return null
  const lastRow = Math.max(sheet.getLastRow(), 1)
  const width = Math.max(sheet.getLastColumn(), 3)
  const values = sheet.getRange(1, 1, lastRow, width).getValues()
  const notes = sheet.getRange(1, 1, lastRow, width).getNotes()
  const students = []
  values.slice(1).forEach((r, i) => {
    if (r[0] !== '' && r[0] !== null) students.push({ number: Number(r[0]), name: String(r[1]), row: i + 1 })
  })
  const dates = values[0].slice(3).map((raw, i) => ({ col: i + 4, raw: String(raw), date: headerDate_(raw) }))
  return { values, notes, students, dates }
}

// 学年組1つぶんの移行計画。試し実行も本番も同じ関数を通し、問題の検出も同じにする（何も書かない）。
function planGroup_(ss, classes) {
  const errors = []
  const names = new Map()
  const columns = []
  const sources = {}
  classes.forEach(c => {
    if (ss.getSheetByName(c.tabName) && ss.getSheetByName(OLD_TAB_PREFIX + c.tabName)) {
      errors.push(`${c.tabName}: 「${OLD_TAB_PREFIX}${c.tabName}」が既にあるため改名できません`)
      return
    }
    const src = readLegacyTab_(ss, c.tabName)
    if (!src) { errors.push(`${c.tabName}: タブが見つかりません`); return }
    sources[c.id] = src
    const numbers = new Set()
    src.students.forEach(s => {
      if (isNaN(s.number)) errors.push(`${c.tabName}: 出席番号が数値ではありません（行 ${s.row + 1}）`)
      else if (numbers.has(s.number)) errors.push(`${c.tabName}: 出席番号 ${s.number} が重複しています`)
      numbers.add(s.number)
      if (!names.has(s.number)) names.set(s.number, s.name)
    })
    const dates = new Set()
    src.dates.forEach(d => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) errors.push(`${c.tabName}: 日付として読めない見出し「${d.raw}」（${d.col}列目）`)
      else if (dates.has(d.date)) errors.push(`${c.tabName}: 同じ日付の列が複数あります ${d.date}`)
      else columns.push({ classId: c.id, subject: c.subject, date: d.date, period: assignPeriod_(c.timetable, d.date), srcCol: d.col })
      dates.add(d.date)
    })
  })
  const students = [...names.keys()].sort((a, b) => a - b).map(number => ({ number, name: names.get(number) }))
  return { students, columns, sources, errors }
}

function logPlan_(classes, plan) {
  classes.forEach(c => {
    const mine = plan.columns.filter(x => x.classId === c.id)
    log_(`  ${c.tabName}: ${mine.length}列、時限未設定 ${mine.filter(x => x.period === null).length}本`)
    mine.forEach(x => log_(`    ${x.date} → ${x.period === null ? '時限未設定' : x.period + '限'}`))
  })
  log_(`  生徒（全タブの和集合）: ${plan.students.length}人`)
  plan.errors.forEach(e => log_('  【問題】' + e))
}

function migrateToGroupSheetDryRun() { return migrateToGroupSheet_(true) }
function migrateToGroupSheetForReal() { return migrateToGroupSheet_(false) }

function migrateToGroupSheet_(dryRun) {
  const dry = dryRun !== false
  log_(dry ? '== 試し実行（何も書き込みません）==' : '== 本番の移行 ==')
  const groups = new Map()
  listClasses().forEach(c => {
    const { groupSsId, tabName } = decodeClassId_(c.id)
    if (!groups.has(groupSsId)) groups.set(groupSsId, [])
    groups.get(groupSsId).push({ ...c, tabName })
  })
  const result = { migrated: 0, skipped: 0, failed: 0 }
  groups.forEach((classes, groupSsId) => {
    const ss = openGroupSs_(groupSsId)
    log_(`■ ${classes[0].gradeClass}（${ss.getName()}）`)
    try {
      if (ss.getSheetByName(ATTENDANCE_SHEET)) { log_('  移行済みのため飛ばします'); result.skipped++; return }
      const plan = planGroup_(ss, classes)
      logPlan_(classes, plan)
      if (plan.errors.length > 0) throw new Error('問題があるため移行しません（元のデータは変更していません）')
      if (!dry) withLock_(() => migrateGroup_(ss, groupSsId, classes, plan))
      result.migrated++
    } catch (e) {
      log_('  失敗: ' + e.message)
      result.failed++
    }
  })
  log_(`== 完了: ${dry ? '移行できる' : '移行した'} ${result.migrated} / 飛ばした ${result.skipped} / 失敗 ${result.failed} ==`)
  return result
}

function migrateGroup_(ss, groupSsId, classes, plan) {
  // 1. バックアップ（同じフォルダに丸ごとコピー）
  const file = DriveApp.getFileById(groupSsId)
  const parents = file.getParents()
  const stamp = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd-HHmmss')
  const backup = file.makeCopy(`${file.getName()}_移行前バックアップ_${stamp}`, parents.hasNext() ? parents.next() : getAttendanceFolder_())
  log_('  バックアップ: ' + backup.getUrl())

  // 2. 作成中タブに組み立てる（前回の失敗の残りは消して作り直す）
  const stale = ss.getSheetByName(BUILDING_SHEET)
  if (stale) ss.deleteSheet(stale)
  const sheet = ss.insertSheet(BUILDING_SHEET)
  const nRows = HEADER_ROWS + plan.students.length
  const nCols = FIRST_LESSON_COL - 1 + plan.columns.length
  ensureSize_(sheet, nRows, nCols)
  const grid = Array.from({ length: nRows }, () => new Array(nCols).fill(''))
  const noteGrid = Array.from({ length: plan.students.length }, () => new Array(nCols).fill(''))
  HEADER_LABELS.forEach((label, r) => { grid[r][0] = label })
  const rowOf = new Map(plan.students.map((s, i) => [s.number, i]))
  plan.students.forEach((s, i) => { grid[HEADER_ROWS + i][0] = s.number; grid[HEADER_ROWS + i][1] = s.name })
  plan.columns.forEach((x, k) => {
    const c = FIRST_LESSON_COL - 1 + k
    grid[0][c] = x.date
    grid[1][c] = x.period === null ? '' : String(x.period)
    grid[2][c] = x.subject
    grid[3][c] = x.classId
    const src = plan.sources[x.classId]
    src.students.forEach(s => {
      const r = rowOf.get(s.number)
      grid[HEADER_ROWS + r][c] = src.values[s.row][x.srcCol - 1]
      noteGrid[r][c] = src.notes[s.row][x.srcCol - 1]
    })
  })
  sheet.getRange(1, 1, HEADER_ROWS, nCols).setNumberFormat('@') // 「1-1」や日付が勝手に変換されないように
  sheet.getRange(1, 1, nRows, nCols).setValues(grid)
  if (plan.students.length > 0) {
    sheet.getRange(HEADER_ROWS + 1, 2, plan.students.length, 1).setNumberFormat('@')
    sheet.getRange(HEADER_ROWS + 1, 1, plan.students.length, nCols).setNotes(noteGrid)
  }
  sheet.setFrozenRows(HEADER_ROWS)
  sheet.setFrozenColumns(FIRST_LESSON_COL - 1)
  SpreadsheetApp.flush()

  // 3. 元のタブと全セル（値と備考）を読み直して照合する。1つでも違えば改名せずに止める
  verifyGroup_(ss, classes, plan, sheet)

  // 4. 元のタブを「旧_」付きにし、最後に作成中タブを「出席簿」にする（これが確定。「出席簿」があれば移行済み）
  classes.forEach(c => {
    const tab = ss.getSheetByName(c.tabName)
    if (tab) tab.setName(OLD_TAB_PREFIX + c.tabName)
  })
  sheet.setName(ATTENDANCE_SHEET)
  log_('  移行完了')
}

function verifyGroup_(ss, classes, plan, builtSheet) {
  const built = readGroupSheet_(builtSheet, true)
  const indexOf = new Map(built.students.map(s => [s.number, s.index]))
  const bad = []
  let cells = 0
  if (built.students.length !== plan.students.length) bad.push(`生徒数 ${built.students.length} ≠ ${plan.students.length}`)
  classes.forEach(c => {
    const src = readLegacyTab_(ss, c.tabName)
    const mine = built.columns.filter(x => x.classId === c.id)
    if (mine.length !== src.dates.length) bad.push(`${c.tabName}: 列数 ${mine.length} ≠ ${src.dates.length}`)
    src.dates.forEach(d => {
      const col = mine.find(x => x.date === d.date && x.period === assignPeriod_(c.timetable, d.date))
      if (!col) { bad.push(`${c.tabName}: ${d.date} の列が無い`); return }
      if (col.subject !== c.subject) bad.push(`${c.tabName}: ${d.date} の科目 ${col.subject}`)
      src.students.forEach(s => {
        const i = indexOf.get(s.number)
        if (i === undefined) { bad.push(`${c.tabName}: ${s.number}番が出席簿に無い`); return }
        cells++
        const want = [String(src.values[s.row][d.col - 1]), String(src.notes[s.row][d.col - 1])]
        const got = [String(col.values[i]), String(col.notes[i])]
        if (want[0] !== got[0] || want[1] !== got[1]) bad.push(`${c.tabName}: ${d.date} ${s.number}番 ${JSON.stringify(want)} → ${JSON.stringify(got)}`)
      })
    })
  })
  bad.slice(0, 20).forEach(b => log_('  【照合不一致】' + b))
  if (bad.length > 0) throw new Error(`照合に失敗しました（${bad.length}件）。「${BUILDING_SHEET}」は残してあります。元のタブは変更していません`)
  log_(`  照合: ${cells}セル（値と備考）がすべて一致`)
}
