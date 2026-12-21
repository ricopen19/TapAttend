// TapAttend GAS バックエンド
//
// スプレッドシート構成:
// - 名簿マスタ（学年ごとに別スプレッドシート、IDは「設定」タブで管理）: 学年組と同名タブ。
//   3行目ヘッダー、4行目以降がデータ。A列=出席番号、C列=氏名。読み取り専用。
// - 司令塔スプレッドシート（ATTENDANCE_SPREADSHEET_ID）: 初回アクセス時に「TapAttend出欠データ」の
//   名前で自動作成される索引ファイル。作成後にリネームしてよく、本番では「TapAttend設定シート」に
//   改名済み（コードはIDで開くのでファイル名には依存しない）。ATTENDANCE_FOLDER_NAME のフォルダとは別物。
//   - 「クラス一覧」タブ: 学年組, 教科名, 組スプレッドシートID, タブ名, 表示順, 作成日時, 担当教員, 時間割（`月1,水3` 形式）,
//     授業日作成済み（`yyyy-MM-dd`。授業日を自動作成した最後の日。T41b）
//   - 「試験」タブ: 名称, 初日, 1年, 2年, 3年（チェックボックス）, 最終日（空なら初日だけ）。
//     「休業期間」タブ: 名称, 開始日, 終了日, 1年, 2年, 3年（全未チェック＝全学年共通）。
//     「行事」タブ: 名称, 開始日, 終了日, 1年, 2年, 3年（全未チェック＝全学年対象）。
//     「学期」タブ: 名称, 開始日, 終了日。管理者が直接書く（T39, T41b, T61）
//   - 「設定」タブ: 学年, スプレッドシートID（名簿マスタの参照先。年度更新時はここを書き換える）
// - 組ごとの出欠データ（`${年度}_${学年組}_出欠席データ`、ATTENDANCE_FOLDER_NAME フォルダ配下に自動作成）:
//   「出席簿」タブ1枚が学年組出席簿（出欠データの正本）。見出し5行（日付 / 時限 / 科目 / クラスID / 状態）、
//   6行目から生徒（A列=出席番号, B列=氏名）、C列以降=授業日の列（1列=1クラスの1授業日、日付＋時限）。
//   セルの値=出欠記号、セルのノート=その日の備考。見出しはすべて書式なしテキスト。
//   時限の見出しが `SHR`、クラスIDが `SHR` の列は、担任の欠席連絡（T42、Board.gs）。時限 0 として読み、どのクラスにも属さない。
//   「状態」行: 空=記録済み、`未記録`（自動作成した授業日。先生が「記録」で確定させる）、`休講`。
//   番号・氏名はクラス作成時と「名簿を再取り込み」（syncRoster）のときだけ名簿マスタから取り込む（学年組の全クラスに効く）。
//   1つのスプレッドシートが学年組全体×1年分に膨れ上がらないよう、学年組単位でファイルを分けている。
//   T41a 以前の教科ごとのタブ（`教科名_担当者名`）は「旧_」付きで残っている（移行は本番で完了済み。移行コードは T41b で削除）。
//
// クラスの id はクライアントに対しては `${組スプレッドシートID}:${タブ名}` という不透明な文字列として渡す。
// 学年組のリネームは非対応（別ファイルへの移動が必要になるため）。クラスを削除して作り直してもらう。
//
// 初回セットアップ: 司令塔スプレッドシート（TapAttend設定シート）の「設定」タブに学年とスプレッドシートIDを入力する。

const CLASS_LIST_SHEET = 'クラス一覧'
const SETTINGS_SHEET = '設定'
const EXAM_SHEET = '試験'
const CLOSURE_SHEET = '休業期間'
const EVENT_SHEET = '行事'
const TERM_SHEET = '学期'
const HOLIDAY_CALENDAR_ID = 'ja.japanese#holiday@group.v.calendar.google.com'
const ATTENDANCE_FOLDER_NAME = 'TapAttend出欠データ'
const CLASS_ID_SEP = ':'
const ATTENDANCE_SHEET = '出席簿'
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

// 引き継ぐ値（遅刻・早退は引き継がない）
const INHERITED_SYMBOLS = ['absent', 'official', 'mourning', 'suspension'].map(status => STATUS_TO_SYMBOL[status])
// SHR の列は見出しの時限・科目・クラス ID をこの文字列にする。時限は 0（1限より前）として扱う（T42）
const SHR_LABEL = 'SHR'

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

// 生徒（行）ごとに、休講の列と時限未設定の列を除いた列のうち、その生徒のセルに値が入っている最も遅い時限の記号（値が無ければ ''）。
// 同じ時限に複数列あれば、引き継ぐ値（欠席・公欠・忌引・出停）→ 遅刻・早退 → 出席 の順に優先する（列の並び順には頼らない）。未記録の列でも、値の入ったセルは元になる（空のセルは飛ばす）。
// columns: [{ period, state?, values }]（values は生徒の行ごとの出欠記号）。rows は行の数
function latestSymbols_(columns, rows) {
  const usable = columns.filter(c => c.period !== null && c.state !== 'cancelled')
  return Array.from({ length: rows }, (_, i) => {
    const filled = usable.filter(c => c.values[i] !== '')
    if (filled.length === 0) return ''
    const latest = Math.max(...filled.map(c => c.period))
    const symbols = filled.filter(c => c.period === latest).map(c => c.values[i])
    const rank = s => (INHERITED_SYMBOLS.includes(s) ? 0 : s === STATUS_TO_SYMBOL.late || s === STATUS_TO_SYMBOL.earlyLeave ? 1 : 2)
    return symbols.reduce((best, s) => (rank(s) < rank(best) ? s : best))
  })
}

// 引き継ぎ: 同じ日で新しい授業日（period）より前の時限の列（SHR を含む、どのクラスでもよい）のうち、生徒ごとに値の入った最も遅い時限の値が
// 欠席・公欠・忌引・出停なら、その値を引き継ぐ。columns: [{ date, period, state?, values }]。戻り値は [{ row, symbol }]（行の添字の昇順）。
function inheritedRows_(columns, date, period) {
  const before = columns.filter(c => c.date === date && c.period !== null && c.period < period)
  return latestSymbols_(before, Math.max(0, ...before.map(c => c.values.length)))
    .map((symbol, row) => ({ row, symbol }))
    .filter(x => INHERITED_SYMBOLS.includes(x.symbol))
}

// 引き継ぎの値を行の添字から引く。無ければ出席
const inheritedSymbolOf_ = (inherited, row) => (inherited.find(x => x.row === row) || { symbol: STATUS_TO_SYMBOL.present }).symbol

// クライアントへ返す形: 引き継ぎで決まる出欠（出席番号 → 状態）。引き継ぐ生徒だけ入れる
const inheritedByNumber_ = (inherited, students) =>
  Object.fromEntries(students.flatMap(s => inherited.filter(x => x.row === s.index).map(x => [s.number, SYMBOL_TO_STATUS[x.symbol]])))

// 授業日の状態（出席簿の見出し5行目）。空=記録済み。クライアントには recorded / unrecorded / cancelled で渡す
// 休講は、休講にする前の状態を残す（戻すときに元の状態へ戻すため）: 記録済みから `休講`、未記録から `休講:未記録`
const STATE_UNRECORDED = '未記録'
const STATE_CANCELLED = '休講'
const STATE_CANCELLED_UNRECORDED = '休講:未記録'
function lessonState_(raw) {
  return raw === STATE_UNRECORDED ? 'unrecorded' : raw === STATE_CANCELLED || raw === STATE_CANCELLED_UNRECORDED ? 'cancelled' : 'recorded'
}

// 対象学年の一致規則（T61）。grades が空配列または未定義なら全学年対象（grade === null にも適用）。
function matchesGrade_(grades, grade) {
  if (!grades || grades.length === 0) return true
  return grade !== null && grades.includes(grade)
}

// 授業日の自動作成（T41b, T61）。from〜to（両端を含む）に作る授業日 [{ date, period }]。
// 残り授業回数（src/utils/remainingLessons.ts の lessonsToCreate）と同じ規則。変えたら両方そろえる
// （scripts/groupSheet.check.mjs が同じ入力で突き合わせる）。
// 作らない日: 日曜、時間割にない曜日、学期の外（学期が空なら全部）、その学年が対象の試験の初日〜最終日、対象学年の休業期間、対象学年の学校行事、祝日。
// schedule: { exams: [{ start, end, grades }], closures: [{ start, end, grades? }], events?: [{ start, end, grades? }], holidays: [{ date }], terms: [{ start, end }] }
function lessonsToCreate_(timetable, grade, from, to, schedule) {
  const slots = [...new Set(String(timetable || '').split(',').map(x => x.trim()).filter(x => /^[月火水木金土][1-7]$/.test(x)))]
  const parse = ymd => Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10))
  const inRange = (ymd, r) => r.start <= ymd && ymd <= r.end
  const out = []
  for (let t = parse(from); t <= parse(to); t += 86400000) {
    const dow = new Date(t).getUTCDay() // 日=0
    if (dow === 0) continue
    const periods = slots.filter(x => x[0] === '日月火水木金土'[dow]).map(x => Number(x[1])).sort((a, b) => a - b)
    if (periods.length === 0) continue
    const ymd = new Date(t).toISOString().slice(0, 10)
    if (!schedule.terms.some(r => inRange(ymd, r))) continue
    if (schedule.exams.some(e => e.grades.includes(grade) && inRange(ymd, e))) continue
    if (schedule.closures.some(r => matchesGrade_(r.grades, grade) && inRange(ymd, r))) continue
    if ((schedule.events || []).some(e => matchesGrade_(e.grades, grade) && inRange(ymd, e))) continue
    if (schedule.holidays.some(h => h.date === ymd)) continue
    periods.forEach(period => out.push({ date: ymd, period }))
  }
  return out
}

// クライアントから渡された ID の照合（T58）
const ALLOWED_IDS_CACHE_KEY = 'allowedClassIds1'
const ALLOWED_IDS_CACHE_TTL = 600
const GROUP_SS_NOT_FOUND = '学年組が見つかりません。画面を開き直してください。'
const CLASS_NOT_FOUND = 'クラスが見つかりません。画面を開き直してください。'

function isNonBlankString_(value) {
  return typeof value === 'string' && value.trim() !== ''
}

// 許可 classId の一覧から、完全一致照合用のセット（classIds, groupSsIds）を組み立てる。
// groupSsId は classId の CLASS_ID_SEP より前の部分から導出する。
function buildAllowedIds_(classIds) {
  const classIdSet = new Set()
  const groupSsIdSet = new Set()
  if (Array.isArray(classIds)) {
    classIds.forEach(id => {
      if (!isNonBlankString_(id)) return
      classIdSet.add(id)
      const sep = id.indexOf(CLASS_ID_SEP)
      if (sep > 0) groupSsIdSet.add(id.slice(0, sep))
    })
  }
  return { classIds: classIdSet, groupSsIds: groupSsIdSet }
}

// 型チェック・空白のみチェックを含め、trim なしの完全一致で許可判定する。
function isAllowedId_(allowed, kind, value) {
  if (!isNonBlankString_(value)) return false
  const set = kind === 'groupSsId' ? allowed.groupSsIds : allowed.classIds
  return set.has(value)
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
    try {
      SpreadsheetApp.flush() // 書き込みを確定してから手放す（次の呼び出しが古い内容を読まないように）
    } finally {
      lock.releaseLock()
    }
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
  sheet.getRange(1, 1, 1, 9).setValues([['学年組', '教科名', '組スプレッドシートID', 'タブ名', '表示順', '作成日時', '担当教員', '時間割', '授業日作成済み']])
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
const groupSsCache_ = Object.create(null)
let allowedIdsMemory_ = null
let allowedIdsCachePutDone_ = false

function activeUserEmail_() {
  try {
    return String(Session.getActiveUser().getEmail() || '').trim()
  } catch (e) {
    return ''
  }
}

function formatInvalidId_(value) {
  if (value === undefined) return 'undefined'
  try {
    return JSON.stringify(value)
  } catch (e) {
    return String(value)
  }
}

function rejectInvalidId_(kind, value) {
  const email = activeUserEmail_()
  console.warn(`未登録の ${kind} が指定されました: email=${email}, ${kind}=${formatInvalidId_(value)}`)
  throw new Error(kind === 'groupSsId' ? GROUP_SS_NOT_FOUND : CLASS_NOT_FOUND)
}

function withScriptCache_(label, fn) {
  let cache = null
  try {
    cache = CacheService.getScriptCache()
  } catch (e) {
    console.warn('スクリプトキャッシュの取得に失敗しました: ' + e)
    return null
  }
  if (!cache) return null
  try {
    return fn(cache)
  } catch (e) {
    console.warn(`${label}に失敗しました: ` + e)
    return null
  }
}

function readAllowedIdsCache_() {
  return withScriptCache_('許可 ID キャッシュの読み取り', cache => {
    const raw = cache.get(ALLOWED_IDS_CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : null
  })
}

function writeAllowedIdsCache_(classIds) {
  withScriptCache_('許可 ID キャッシュの書き込み', cache => {
    cache.put(ALLOWED_IDS_CACHE_KEY, JSON.stringify(classIds), ALLOWED_IDS_CACHE_TTL)
  })
}

function clearAllowedIdsCache_() {
  allowedIdsMemory_ = null
  allowedIdsCachePutDone_ = false
  withScriptCache_('許可 ID キャッシュの削除', cache => {
    cache.remove(ALLOWED_IDS_CACHE_KEY)
  })
}

function syncAllowedIds_(classIds, forcePut) {
  allowedIdsMemory_ = buildAllowedIds_(classIds)
  if (forcePut || !allowedIdsCachePutDone_) {
    writeAllowedIdsCache_(classIds)
    allowedIdsCachePutDone_ = true
  }
  return allowedIdsMemory_
}

function readAllowedClassIds_() {
  const sheet = getAttendanceSs_().getSheetByName(CLASS_LIST_SHEET)
  if (!sheet) return []
  const lastRow = sheet.getLastRow()
  if (lastRow < 2) return []
  return sheet.getRange(2, 3, lastRow - 1, 2).getValues()
    .filter(row => row[0] && row[1])
    .map(row => encodeClassId_(row[0], row[1]))
}

function reloadAllowedIds_() {
  return syncAllowedIds_(readAllowedClassIds_(), true)
}

function verifyAllowedId_(kind, value) {
  if (!isNonBlankString_(value)) rejectInvalidId_(kind, value)
  if (allowedIdsMemory_ && isAllowedId_(allowedIdsMemory_, kind, value)) return

  let loadedFromMaster = false
  if (!allowedIdsMemory_) {
    const cached = readAllowedIdsCache_()
    if (cached) {
      allowedIdsMemory_ = buildAllowedIds_(cached)
      if (isAllowedId_(allowedIdsMemory_, kind, value)) return
    } else {
      allowedIdsMemory_ = reloadAllowedIds_()
      loadedFromMaster = true
      if (isAllowedId_(allowedIdsMemory_, kind, value)) return
    }
  }

  if (!loadedFromMaster) {
    allowedIdsMemory_ = reloadAllowedIds_()
    if (isAllowedId_(allowedIdsMemory_, kind, value)) return
  }

  rejectInvalidId_(kind, value)
}

function openGroupSs_(groupSsId) {
  if (!isNonBlankString_(groupSsId)) rejectInvalidId_('groupSsId', groupSsId)
  if (groupSsCache_[groupSsId]) return groupSsCache_[groupSsId]
  verifyAllowedId_('groupSsId', groupSsId)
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

// 「授業日作成済み」のセル。yyyy-MM-dd でなければ空（そのクラスは今日の分だけ作る）
function createdThrough_(v) {
  const ymd = v === '' ? '' : headerDate_(v)
  return /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? ymd : ''
}

// T54: Web アプリの /exec URL を返す（授業時間に開く設定画面の URL 作成に使う）
function getWebAppUrl() {
  return ScriptApp.getService().getUrl() || ''
}

function listClasses() {
  const ss = getAttendanceSs_()
  const sheet = ss.getSheetByName(CLASS_LIST_SHEET)
  const lastRow = sheet.getLastRow()
  if (lastRow < 2) {
    syncAllowedIds_([], false)
    return []
  }
  const values = sheet.getRange(2, 1, lastRow - 1, LESSONS_CREATED_COL).getValues()
  // 日付に化けた値を返すと google.script.run が応答しなくなるため、黙って固まらず原因を伝える
  values.forEach((row, i) => {
    if ([row[0], row[1], row[3]].some(v => v instanceof Date)) {
      throw new Error(`クラス一覧の学年組が日付に変換されています（行 ${i + 2}）。セルを書式なしテキストにして入力し直してください`)
    }
  })
  const classes = values
    .filter(row => row[2] && row[3])
    .map(row => ({
      id: encodeClassId_(row[2], row[3]),
      gradeClass: row[0],
      subject: row[1],
      teacher: row[6] || '',
      sortOrder: row[4],
      createdAt: row[5],
      timetable: String(row[7] || ''),
      lessonsCreatedThrough: createdThrough_(row[LESSONS_CREATED_COL - 1]),
    }))
    .sort((a, b) => a.sortOrder - b.sortOrder)
  syncAllowedIds_(classes.map(c => c.id), false)
  return classes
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

    return { id, gradeClass, subject, teacher: teacherName, sortOrder, createdAt, timetable: '', lessonsCreatedThrough: '' }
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
const LESSONS_CREATED_COL = 9 // 授業日を自動作成した最後の日（T41b）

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
    events: readEvents_(),
    holidays: getHolidays_(),
    terms: readTerms_(),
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
  // 後から足した列（試験の「最終日」）の見出しが無い既存のタブを直す
  const head = sheet.getRange(1, 1, 1, headers.length)
  const have = head.getValues()[0]
  if (have.some((v, i) => v === '' && headers[i] !== '')) head.setValues([have.map((v, i) => (v === '' ? headers[i] : v))])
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
  return readAdminSheet_(EXAM_SHEET, ['名称', '初日', '1年', '2年', '3年', '最終日'],
    sheet => {
      sheet.getRange(2, 3, 100, 3).insertCheckboxes()
      sheet.getRange(2, 2, 100, 1).setNumberFormat('yyyy-mm-dd')
      sheet.getRange(2, 6, 100, 1).setNumberFormat('yyyy-mm-dd')
    },
    row => {
      const start = toYmd_(row[1])
      if (!start) return null
      // 最終日が空・日付でない・初日より前なら初日だけの1日の試験とみなす
      const end = row[5] === '' ? null : toYmd_(row[5])
      return { name: String(row[0]), start, end: end && end >= start ? end : start, grades: [1, 2, 3].filter(g => row[1 + g] === true) }
    })
}

function readTerms_() {
  return readAdminSheet_(TERM_SHEET, ['名称', '開始日', '終了日'],
    sheet => sheet.getRange(2, 2, 100, 2).setNumberFormat('yyyy-mm-dd'),
    row => {
      const start = toYmd_(row[1])
      const end = toYmd_(row[2])
      if (!start || !end || end < start) return null
      return { name: String(row[0]), start, end }
    })
}

function readClosures_() {
  return readAdminSheet_(CLOSURE_SHEET, ['名称', '開始日', '終了日', '1年', '2年', '3年'],
    sheet => {
      sheet.getRange(2, 2, 100, 2).setNumberFormat('yyyy-mm-dd')
      sheet.getRange(2, 4, 100, 3).insertCheckboxes()
    },
    row => {
      const start = toYmd_(row[1])
      const end = toYmd_(row[2])
      if (!start || !end || end < start) return null
      return { name: String(row[0]), start, end, grades: [1, 2, 3].filter(g => row[2 + g] === true) }
    })
}

function readEvents_() {
  return readAdminSheet_(EVENT_SHEET, ['名称', '開始日', '終了日', '1年', '2年', '3年'],
    sheet => {
      sheet.getRange(2, 2, 100, 2).setNumberFormat('yyyy-mm-dd')
      sheet.getRange(2, 4, 100, 3).insertCheckboxes()
    },
    row => {
      const start = toYmd_(row[1])
      if (!start) return null
      // 終了日が空・日付でない・開始日より前なら開始日だけの1日の行事とみなす（readExams_ と同じ）
      const end = row[2] === '' ? null : toYmd_(row[2])
      return { name: String(row[0]), start, end: end && end >= start ? end : start, grades: [1, 2, 3].filter(g => row[2 + g] === true) }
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
  clearAllowedIdsCache_()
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
    throw new Error('この学年組はまだ学年組出席簿に移行されていません。管理者に連絡してください。')
  }
  return sheet
}

function getClassSheet_(id) {
  verifyAllowedId_('classId', id)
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

// 出席簿の A・B 列（番号・氏名）の行から生徒を作る。rows は見出し5行を除いた行（添字 index はその行の位置）
function studentsOf_(rows) {
  const students = []
  rows.forEach((r, i) => {
    if (r[0] !== '' && r[0] !== null) students.push({ number: Number(r[0]), name: String(r[1]), index: i })
  })
  return students
}

// 授業日の列1本。header は見出し5行のその列の値、values・notes は生徒の行ごと（notes が無ければ null）
function lessonColumnOf_(col, header, values, notes) {
  return {
    col,
    date: headerDate_(header[0]),
    period: header[1] === '' ? null : header[1] === SHR_LABEL ? 0 : Number(header[1]),
    subject: String(header[2]),
    classId: String(header[3]),
    stateRaw: String(header[4]).trim(),
    state: lessonState_(String(header[4]).trim()),
    values: values.map(String),
    notes,
  }
}

// 出席簿タブ全体を1回で読む。1学年組・1年で約1000列×40行の想定。
// students[].index と columns[].values/notes の添字は、見出し5行を除いた行（0始まり）で揃っている。
function readGroupSheet_(sheet, withNotes) {
  const width = Math.max(sheet.getLastColumn(), FIRST_LESSON_COL - 1)
  const rows = sheet.getRange(1, 1, Math.max(sheet.getLastRow(), HEADER_ROWS), width).getValues() // 見出しは5行（状態は rows[4]）
  const body = rows.slice(HEADER_ROWS)
  const notes = withNotes && body.length > 0 ? sheet.getRange(HEADER_ROWS + 1, 1, body.length, width).getNotes() : null
  const columns = []
  for (let c = FIRST_LESSON_COL - 1; c < width; c++) {
    if (headerDate_(rows[0][c]) === '') continue
    columns.push(lessonColumnOf_(c + 1, rows.slice(0, HEADER_ROWS).map(r => r[c]), body.map(r => r[c]), notes ? notes.map(r => r[c]) : null))
  }
  return { students: studentsOf_(body), columns, bodyRows: body.length }
}

// クライアント（src/types の LESSON_NOT_FOUND）がこの文言で再送の要否を見分ける。同じ文字列にしておくこと
const LESSON_NOT_FOUND = '授業日が見つかりません。画面を開き直してください。'
// 授業日の状態が他の端末で変わっていた（記録済み・休講の授業日を記録する、休講の列へ書き込む）。同じく src/types の LESSON_STATE_CHANGED と同じ文字列にすること
const LESSON_STATE_CHANGED = '授業日の状態が他の端末で変わりました。画面を開き直してください。'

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

const todayTokyo_ = () => Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd')

// 祝日 [{ date, name }]。今日以降は getHolidays_（キャッシュ付き）、過去の日（前回から日が空いたとき）はカレンダーを直接読む
function holidaysBetween_(from, to) {
  if (from >= todayTokyo_()) return getHolidays_().filter(h => h.date >= from && h.date <= to)
  const tz = Session.getScriptTimeZone()
  const calendar = CalendarApp.getCalendarById(HOLIDAY_CALENDAR_ID) || CalendarApp.subscribeToCalendar(HOLIDAY_CALENDAR_ID)
  const end = new Date(new Date(to + 'T00:00:00+09:00').getTime() + 86400000)
  return calendar.getEvents(new Date(from + 'T00:00:00+09:00'), end).filter(isPublicHoliday_)
    .map(e => ({ date: Utilities.formatDate(e.getAllDayStartDate(), tz, 'yyyy-MM-dd'), name: e.getTitle() }))
    .filter(h => h.date >= from && h.date <= to)
}

const addDays_ = (ymd, n) => new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10)) + n * 86400000).toISOString().slice(0, 10)

const hasTimetable_ = info => info.timetable.trim() !== ''

// 前回作った日の翌日〜今日の授業日を、時間割から空（未記録）で作る（T41b）。呼び出し側が withLock_ の中で呼ぶ。
// 学期が空・時間割が空のときは何も作らず、作成済みの日も進めない（書き忘れを直したら、そこから作る）。
function createDueLessons_(id, today) {
  const info = getClassInfo_(id)
  const row = findClassRow_(id)
  if (!row || info.lessonsCreatedThrough === today || !hasTimetable_(info)) return
  const terms = readTerms_()
  if (terms.length === 0) return
  const from = info.lessonsCreatedThrough ? addDays_(info.lessonsCreatedThrough, 1) : today // 初めて開くクラスは今日の分だけ
  if (from <= today) {
    const schedule = { exams: readExams_(), closures: readClosures_(), events: readEvents_(), holidays: holidaysBetween_(from, today), terms }
    const due = lessonsToCreate_(info.timetable, Number(gradeOf_(info.gradeClass)), from, today, schedule)
    const sheet = getClassSheet_(id)
    const { columns, bodyRows } = readGroupSheet_(sheet, false)
    appendUnrecordedLessons_(sheet, bodyRows, info, due.filter(l => !findLessonCol_(columns, id, l.date, l.period)))
  }
  setLessonsCreatedThrough_(row, today)
}

// 空（状態 `未記録`）の授業日の列を、出席簿の右端にまとめて足す
function appendUnrecordedLessons_(sheet, bodyRows, info, lessons) {
  if (lessons.length === 0) return
  const start = Math.max(sheet.getLastColumn(), FIRST_LESSON_COL - 1) + 1
  ensureSize_(sheet, HEADER_ROWS + bodyRows, start + lessons.length - 1)
  const range = sheet.getRange(1, start, HEADER_ROWS, lessons.length)
  range.setNumberFormat('@')
  range.setValues([0, 1, 2, 3, 4].map(r => lessons.map(l => [l.date, String(l.period), info.subject, info.id, STATE_UNRECORDED][r])))
}

function setLessonsCreatedThrough_(row, ymd) {
  const header = row.listSheet.getRange(1, LESSONS_CREATED_COL)
  if (!header.getValue()) header.setValue('授業日作成済み') // この列より前に作られた司令塔の自己修復
  const cell = row.listSheet.getRange(row.rowIndex, LESSONS_CREATED_COL)
  cell.setNumberFormat('@')
  cell.setValue(ymd)
}

// --- これまでの授業日を補う（T49） ---

// 補う範囲: 今日を含む学期の開始日〜今日。今日が学期の外なら、今日より前で最後に終わった学期の開始日〜終了日。無ければ null
function backfillRange_(terms, today) {
  const current = terms.find(t => t.start <= today && today <= t.end)
  if (current) return { term: current, from: current.start, to: today }
  const past = terms.filter(t => t.end < today).sort((a, b) => (a.end < b.end ? 1 : -1))[0]
  return past ? { term: past, from: past.start, to: past.end } : null
}

// 補う候補から、そのクラスに同じ日付の列が1本でもある日を丸ごと除く（記録済み・未記録・休講・時限未設定のどれでも。
// 時限未設定の列や、同じ日の別の時限の列と二重にしないため）。columns は readGroupSheet_ の列（他のクラスの列は数えない）。
function lessonsNotYetOnSheet_(candidates, columns, id) {
  const existing = new Set(columns.filter(c => c.classId === id).map(c => c.date))
  return candidates.filter(l => !existing.has(l.date))
}

// 補う候補（出席簿に既にある日を除く前）。予定（試験・休業期間・祝日）と時間割を読むので、ロックの外で呼ぶ。
// 判定は自動作成と同じ lessonsToCreate_。
function backfillCandidates_(id) {
  const info = getClassInfo_(id)
  const terms = readTerms_()
  const range = backfillRange_(terms, todayTokyo_())
  let candidates = []
  if (range && hasTimetable_(info)) {
    const schedule = { exams: readExams_(), closures: readClosures_(), events: readEvents_(), holidays: holidaysBetween_(range.from, range.to), terms }
    candidates = lessonsToCreate_(info.timetable, Number(gradeOf_(info.gradeClass)), range.from, range.to, schedule)
  }
  return { info, terms, range, candidates }
}

// 確認画面用。書かずに、補う授業日の一覧だけ返す
function previewBackfill(id) {
  const { info, terms, range, candidates } = backfillCandidates_(id)
  if (terms.length === 0) return { kind: 'noTerms' }
  if (!hasTimetable_(info)) return { kind: 'noTimetable' }
  const { columns } = readGroupSheet_(getClassSheet_(id), false)
  return { kind: 'ok', termName: range ? range.term.name : '', termStart: range ? range.term.start : '', lessons: lessonsNotYetOnSheet_(candidates, columns, id) }
}

// 補う授業日を未記録で作り、作った件数を返す（確認画面の後に出席簿が変わっていれば、一覧と件数が違うことがある）。
// 予定と時間割はロックの外で読み、ロックの中では出席簿の列を読み直して書くだけにする。「授業日作成済み」は今日より前に戻さない。
function backfillLessons(id) {
  const { info, candidates } = backfillCandidates_(id)
  if (candidates.length === 0) return 0
  return withLock_(() => {
    const sheet = getClassSheet_(id)
    const { columns, bodyRows } = readGroupSheet_(sheet, false)
    const lessons = lessonsNotYetOnSheet_(candidates, columns, id)
    const row = findClassRow_(id)
    if (!row || lessons.length === 0) return 0
    appendUnrecordedLessons_(sheet, bodyRows, info, lessons)
    const today = todayTokyo_()
    const current = getClassInfo_(id).lessonsCreatedThrough
    setLessonsCreatedThrough_(row, current > today ? current : today)
    return lessons.length
  })
}

// 返す lessons[].state は recorded / unrecorded / cancelled。inherited は未記録の授業日ごとの「引き継ぎで決まる出欠（出席番号 → 状態）」
// （クライアントは他クラスの列を持たないのでサーバが返す）。授業日の自動作成もここで行うが、失敗しても出席簿は開けるようにする。
function getAttendanceData(id) {
  verifyAllowedId_('classId', id)
  const today = todayTokyo_()
  try {
    const info = getClassInfo_(id)
    // ロックを取るのは、作る見込みがあるときだけ（学期か時間割が空なら取らない）
    if (info.lessonsCreatedThrough !== today && hasTimetable_(info) && readTerms_().length > 0) {
      withLock_(() => createDueLessons_(id, today))
    }
  } catch (e) {
    console.error('授業日の自動作成に失敗しました（出席簿はそのまま返します）: ' + e)
  }
  const { students, columns } = readGroupSheet_(getClassSheet_(id), true)
  const mine = columns.filter(c => c.classId === id)
  const records = {}
  const inherited = {}
  mine.forEach(c => {
    const cells = {}
    // 未記録（空）で備考もないセルは含めない。備考だけあるセルは status が null（クライアントは空白で表し、集計に入れない）
    students.forEach(s => {
      const status = cellStatus_(c.values[s.index])
      const note = c.notes[s.index] || ''
      if (status !== null || note !== '') cells[s.number] = { status, note }
    })
    records[lessonKey_(c.date, c.period)] = cells
    if (c.state === 'unrecorded' && c.period !== null) {
      inherited[lessonKey_(c.date, c.period)] = inheritedByNumber_(inheritedRows_(columns, c.date, c.period), students)
    }
  })
  return {
    classId: id,
    students: students.map(s => ({ number: s.number, name: s.name })),
    lessons: mine.map(c => ({ date: c.date, period: c.period, state: c.state })),
    records,
    inherited,
  }
}

// 未記録の授業日を記録済みにする。その時点の引き継ぎを反映して空のセルを埋める（引き継ぎの生徒はその値、ほかは出席）。
// 先生が付けた値のあるセルはそのまま残す。未記録でなければ（他の端末で記録・休講にされた）エラー。クライアントは読み直す。
// 呼び出し側が withLock_ の中で呼ぶ（SHR の記録は Board.gs の recordShr）。
function recordLessonIn_(sheet, id, date, period) {
  const { students, columns } = readGroupSheet_(sheet, false)
  const col = findLessonCol_(columns, id, date, period)
  if (!col) throw new Error(LESSON_NOT_FOUND)
  if (col.state !== 'unrecorded') throw new Error(LESSON_STATE_CHANGED)
  const inherited = col.period === null ? [] : inheritedRows_(columns, col.date, col.period)
  if (col.values.length > 0) {
    const isStudent = new Set(students.map(s => s.index))
    const cells = col.values.map((v, i) => [v === '' && isStudent.has(i) ? inheritedSymbolOf_(inherited, i) : v])
    sheet.getRange(HEADER_ROWS + 1, col.col, cells.length, 1).setValues(cells)
  }
  sheet.getRange(HEADER_ROWS, col.col).setValue('') // 状態 → 記録済み（最後に書く。途中で失敗したらもう一度記録できる）
}

function recordLesson(id, date, period) {
  withLock_(() => recordLessonIn_(getClassSheet_(id), id, date, period))
}

// 休講にする／戻す。休講にする前の状態を状態の値に残し、戻すときはそれに戻す。すでにその状態なら何もしない
function setLessonCancelled(id, date, period, cancelled) {
  withLock_(() => {
    const sheet = getClassSheet_(id)
    const col = findLessonCol_(readGroupSheet_(sheet, false).columns, id, date, period)
    if (!col) throw new Error(LESSON_NOT_FOUND)
    if (cancelled === (col.state === 'cancelled')) return
    const value = cancelled
      ? (col.state === 'unrecorded' ? STATE_CANCELLED_UNRECORDED : STATE_CANCELLED)
      : (col.stateRaw === STATE_CANCELLED_UNRECORDED ? STATE_UNRECORDED : '')
    sheet.getRange(HEADER_ROWS, col.col).setValue(value)
  })
}

// 授業日（date・period 限）を未記録で追加する。セルは空で、「この授業を記録」で確定する（自動作成した列と同じ）。
// 戻り値の inherited は引き継ぎで決まる出欠（出席番号 → 状態。クライアントが薄い表示に使う）。
// 他教員の同時操作は操作後に読み直さないため反映されない（画面を開き直せば正しくなる）。
function addLesson(id, date, period) {
  const p = Number(period)
  if (!(p >= 1 && p <= 7)) throw new Error('時限が不正です: ' + period)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('日付が不正です: ' + date)
  return withLock_(() => {
    const classInfo = getClassInfo_(id)
    const sheet = getClassSheet_(id)
    const { students, columns, bodyRows } = readGroupSheet_(sheet, false)
    if (findLessonCol_(columns, id, date, p)) throw new Error(`${date}の${p}限の授業日は既にあります。`)
    const inherited = inheritedByNumber_(inheritedRows_(columns, date, p), students)
    appendUnrecordedLessons_(sheet, bodyRows, classInfo, [{ date, period: p }])
    return { date, period: p, inherited }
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
// 呼び出し側が withLock_ の中で呼ぶ（学年組の画面の欠席連絡は Board.gs の saveBoardEdits）。
function saveEditsIn_(sheet, id, edits) {
  const { students, columns } = readGroupSheet_(sheet, false)
  const rowByNumber = new Map(students.map(s => [s.number, s.index]))

  // 1件でも列が無ければ、何も書かずに止める（他の教員が授業日を消した・直した場合）
  const targets = edits.map(edit => ({ edit, col: findLessonCol_(columns, id, edit.date, edit.period) }))
  if (targets.some(t => !t.col)) throw new Error(LESSON_NOT_FOUND)
  if (targets.some(t => t.col.state === 'cancelled')) throw new Error(LESSON_STATE_CHANGED) // 休講の列には書かない

  // 列ごとに読んでまとめ書きする形も試したが、実行時間の揺れ（同じコードで1〜3秒）に埋もれて差を確認できなかったため、単純なこの形にしている。
  targets.forEach(({ edit, col }) => {
    const index = rowByNumber.get(edit.number)
    if (index === undefined) return
    const range = sheet.getRange(HEADER_ROWS + 1 + index, col.col)
    range.setValue(STATUS_TO_SYMBOL[edit.status] || '')
    range.setNote(edit.note || '')
  })
}

function saveAttendanceEdits(id, edits) {
  withLock_(() => saveEditsIn_(getClassSheet_(id), id, edits))
}
