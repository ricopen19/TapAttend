// TapAttend GAS: 開いた人のメールアドレスから担当教員名を決める（T57）。Code.gs の関数を同じ名前空間で使う。
//
// 司令塔スプレッドシートの「教員」タブ（メールアドレス, 担当教員名, 更新日時）を 1人1行で管理する。
// ⚠️ トップレベルでは Code.gs の定数・関数を読まない（GAS はファイルを名前順に実行する）。使うのは関数の中だけ。
// scripts/groupSheet.check.mjs が読み込み順を変えてこの誤りを見つける。

const TEACHERS_SHEET = '教員'

// --- 純粋関数（GAS の API を呼ばない。scripts/groupSheet.check.mjs が検査する） ---

function normalizeEmail_(email) {
  return String(email == null ? '' : email).trim().toLowerCase()
}

// rows: [[メールアドレス, 担当教員名], ...]（見出し行を除いた2行目以降の配列）
// 同じメールアドレスの行が複数あるときは上の行を返す。
function findTeacherRowIndex_(rows, email) {
  const target = normalizeEmail_(email)
  if (!target) return -1
  return rows.findIndex(r => normalizeEmail_(r[0]) === target)
}

// 行の一覧・メールアドレス → 担当教員名（前後の空白を除く。無ければ空文字）
function lookupTeacher_(rows, email) {
  const idx = findTeacherRowIndex_(rows, email)
  return idx === -1 ? '' : String(rows[idx][1] == null ? '' : rows[idx][1]).trim()
}

// 行の一覧・メールアドレス・名前 → 書き換える行（update）か足す行（append）を決める。
// rowOffset は rows の 0始まり添字（シートの行番号は rowOffset + 2）。
// 担当教員名は前後の空白を除いて保存する。空の名前・空のメールアドレスはエラーにする。
function planTeacherWrite_(rows, email, name) {
  const teacher = String(name == null ? '' : name).trim()
  if (!teacher) throw new Error('担当教員名が空です。')
  const trimmedEmail = String(email == null ? '' : email).trim()
  if (!trimmedEmail) throw new Error('メールアドレスが取得できません。')
  const idx = findTeacherRowIndex_(rows, trimmedEmail)
  if (idx !== -1) {
    return { action: 'update', rowOffset: idx, teacher }
  }
  return { action: 'append', email: trimmedEmail, teacher }
}

// --- 内部ヘルパー ---

function getTeachersSheet_() {
  const ss = getAttendanceSs_()
  let sheet = ss.getSheetByName(TEACHERS_SHEET)
  if (!sheet) {
    sheet = ss.insertSheet(TEACHERS_SHEET)
    sheet.getRange(1, 1, 1, 3).setNumberFormat('@').setValues([['メールアドレス', '担当教員名', '更新日時']])
  }
  return sheet
}

function readTeacherRows_(sheet) {
  const lastRow = sheet.getLastRow()
  return lastRow > 1 ? sheet.getRange(2, 1, lastRow - 1, 2).getValues() : []
}

// --- 公開関数（引数にメールアドレスを取らない。Session.getActiveUser().getEmail() だけを使う） ---

// 開いた人のメールアドレスと「教員」タブの担当教員名を返す（行が無ければ teacher は空文字、メールが取れなければ両方空文字）。
// google.script.run が応答しなくなるため、更新日時の Date は戻り値に含めず文字列だけを返す。
function getMyTeacher() {
  const email = String(Session.getActiveUser().getEmail() || '').trim()
  if (!email) return { email: '', teacher: '' }
  const ss = getAttendanceSs_()
  let sheet = ss.getSheetByName(TEACHERS_SHEET)
  if (!sheet) sheet = withLock_(() => getTeachersSheet_())
  return { email, teacher: lookupTeacher_(readTeacherRows_(sheet), email) }
}

// 開いた人の行の担当教員名と更新日時を書き換える（無ければ足す）。戻り値なし。
function setMyTeacher(name) {
  if (!String(name == null ? '' : name).trim()) throw new Error('担当教員名が空です。')
  const email = String(Session.getActiveUser().getEmail() || '').trim()
  if (!email) throw new Error('メールアドレスが取得できません。')
  withLock_(() => {
    const sheet = getTeachersSheet_()
    const plan = planTeacherWrite_(readTeacherRows_(sheet), email, name)
    const now = new Date()
    if (plan.action === 'update') {
      const range = sheet.getRange(plan.rowOffset + 2, 2, 1, 2)
      range.setNumberFormats([['@', 'yyyy-mm-dd hh:mm:ss']])
      range.setValues([[plan.teacher, now]])
    } else {
      const row = Math.max(sheet.getLastRow(), 1) + 1
      const range = sheet.getRange(row, 1, 1, 3)
      range.setNumberFormats([['@', '@', 'yyyy-mm-dd hh:mm:ss']])
      range.setValues([[plan.email, plan.teacher, now]])
    }
  })
}
