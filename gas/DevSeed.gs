// 個人アカウントの検証用プロジェクト専用（clasp push でだけ送る。npm run copy:gas は Code.gs しか送らないので本番には入らない）。
// GAS エディタで seedDummyRoster を1回実行すると、ダミー名簿マスタ（1学年、タブ 1-1 / 1-2）を作り「設定」タブの1学年の行に登録する（既にあれば上書き）。
function seedDummyRoster() {
  const ss = SpreadsheetApp.create('TapAttend_ダミー名簿_1学年')
  ;['1-1', '1-2'].forEach((gradeClass, i) => {
    const sheet = i === 0 ? ss.getSheets()[0].setName(gradeClass) : ss.insertSheet(gradeClass)
    const rows = Array.from({ length: 30 }, (_, n) => [n + 1, '', `ダミー${gradeClass}-${String(n + 1).padStart(2, '0')}`])
    sheet.getRange(4, 1, rows.length, 3).setValues(rows)
  })
  const settings = getSettingsSheet_()
  const grades = settings.getLastRow() > 1 ? settings.getRange(2, 1, settings.getLastRow() - 1, 1).getValues().map(r => String(r[0]).trim()) : []
  const i = grades.indexOf('1')
  if (i === -1) settings.appendRow([1, ss.getId()])
  else settings.getRange(i + 2, 2).setValue(ss.getId())
  DriveApp.getRootFolder() // Drive の権限承認を促すため（createClass のフォルダ移動に要る）
  Logger.log('名簿マスタ: ' + ss.getUrl())
}

// クラス一覧の各セルの型を出す（google.script.run は Date を含む戻り値を返せない）
function dumpClassListTypes() {
  const sheet = getAttendanceSs_().getSheetByName(CLASS_LIST_SHEET)
  Logger.log('locale=' + getAttendanceSs_().getSpreadsheetLocale())
  sheet.getDataRange().getValues().forEach(r => Logger.log(r.map(v => (v instanceof Date ? 'Date:' : typeof v + ':') + v).join(' | ')))
}

// クラス一覧の見出し行より下を消す（検証環境のやり直し用。学年組のスプレッドシート自体は残る）
function resetClassList() {
  const sheet = getAttendanceSs_().getSheetByName(CLASS_LIST_SHEET)
  if (sheet.getLastRow() > 1) sheet.deleteRows(2, sheet.getLastRow() - 1)
}
