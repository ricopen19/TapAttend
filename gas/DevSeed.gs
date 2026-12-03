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

// 「日本の祝日」カレンダーの各イベントのタイトルと説明欄をログに出す（T39 の祝日の見分け方の確認用）。
// 初回実行でカレンダー権限の承認を求められる。
function dumpHolidayDescriptions() {
  const cal = CalendarApp.getCalendarById(HOLIDAY_CALENDAR_ID) || CalendarApp.subscribeToCalendar(HOLIDAY_CALENDAR_ID)
  const from = new Date()
  const to = new Date(from.getFullYear() + 1, from.getMonth() + 1, 1)
  cal.getEvents(from, to).forEach(e => {
    console.log(`${Utilities.formatDate(e.getAllDayStartDate(), 'Asia/Tokyo', 'yyyy-MM-dd')} ${e.getTitle()} | ${e.getDescription()} | 祝日扱い=${isPublicHoliday_(e)}`)
  })
}

// T39 の画面検証用に「試験」「休業期間」タブへ決まった行を書く（既存の行は消す）。
// 時間割 月1,水3,金2 の 1年クラスで、2026-12-02 から数えると 12 回になる。
// （成人の日 1/11 は除外、クリスマス 12/25 は祭日なので数える、休業期間 12/26〜1/7 は除外）
function seedSchedule() {
  getSchedule() // タブが無ければ作らせる
  const ss = getAttendanceSs_()
  const exam = ss.getSheetByName(EXAM_SHEET)
  if (exam.getLastRow() > 1) exam.getRange(2, 1, exam.getLastRow() - 1, 5).clearContent().uncheck()
  exam.getRange(2, 1, 2, 2).setValues([['学年末試験', new Date(2027, 0, 13)], ['2年だけの試験', new Date(2026, 11, 9)]])
  exam.getRange(2, 3).check()
  exam.getRange(3, 4).check()
  const closure = ss.getSheetByName(CLOSURE_SHEET)
  if (closure.getLastRow() > 1) closure.getRange(2, 1, closure.getLastRow() - 1, 3).clearContent()
  closure.getRange(2, 1, 1, 3).setValues([['冬休み', new Date(2026, 11, 26), new Date(2027, 0, 7)]])
  console.log(ss.getSpreadsheetTimeZone())
}

// T41a の移行検証用: 旧形式（教科タブ、D列以降=日付）のクラスに授業日の列を足す。移行前に1回だけ実行する。
// 出欠は番号と日付から決まる記号、備考は一部のセルにだけ付ける（照合で値と備考の両方を確かめるため）。
function seedLegacyLessons() {
  const dates = ['2026-11-02', '2026-11-04', '2026-11-06', '2026-11-07', '2026-11-11', '2026-11-13', '2026-11-16', '2026-11-18']
  const symbols = ['○', '○', '○', '／', '遅', '○', '早', '公', '○', '忌']
  listClasses().forEach(c => {
    const { groupSsId, tabName } = decodeClassId_(c.id)
    const sheet = openGroupSs_(groupSsId).getSheetByName(tabName)
    if (!sheet) return
    const lastRow = sheet.getLastRow()
    if (lastRow < 2) return
    const start = sheet.getLastColumn() + 1
    const header = sheet.getRange(1, start, 1, dates.length)
    header.setNumberFormat('@').setValues([dates])
    const values = []
    const notes = []
    for (let r = 0; r < lastRow - 1; r++) {
      values.push(dates.map((d, i) => symbols[(r * 3 + i * 7) % symbols.length]))
      notes.push(dates.map((d, i) => ((r + i) % 11 === 0 ? `備考 ${tabName} ${d} ${r + 1}` : '')))
    }
    sheet.getRange(2, start, lastRow - 1, dates.length).setValues(values).setNotes(notes)
    console.log(`${tabName}: ${dates.length}列を追加（${start}列目から）。時間割 ${c.timetable}`)
  })
}

// T41b の検証用: 「学期」タブに2・3学期を書き、全クラスの「授業日作成済み」を daysAgo 日前にする。
// 次にクラスを開くと、その翌日から今日までの授業日が自動で作られる。
function seedTermsAndBackdate() {
  const daysAgo = 8
  const ss = getAttendanceSs_()
  const terms = ss.getSheetByName(TERM_SHEET) || ss.insertSheet(TERM_SHEET)
  terms.clear()
  terms.getRange(1, 1, 3, 3).setValues([['名称', '開始日', '終了日'], ['2学期', '2026-09-01', '2026-12-24'], ['3学期', '2027-01-08', '2027-03-20']])
  terms.getRange(2, 2, 2, 2).setNumberFormat('yyyy-mm-dd')
  const ymd = Utilities.formatDate(new Date(Date.now() - daysAgo * 86400000), 'Asia/Tokyo', 'yyyy-MM-dd')
  const list = ss.getSheetByName(CLASS_LIST_SHEET)
  list.getRange(1, LESSONS_CREATED_COL).setValue('授業日作成済み')
  const n = list.getLastRow() - 1
  if (n > 0) list.getRange(2, LESSONS_CREATED_COL, n, 1).setNumberFormat('@').setValue(ymd)
  console.log(`学期を2行書き、${n}クラスの授業日作成済みを ${ymd} にしました`)
}
