// node src/utils/remainingLessons.check.ts
import { formatLesson, formatSkipped, lessonsToCreate, remainingLessons, schoolDayOff, type Schedule } from './remainingLessons.ts'

const eq = (actual: unknown, expected: unknown, label: string) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  }
}
const count = (r: ReturnType<typeof remainingLessons>) => (r.kind === 'ok' ? r.count : r.kind)

// 2026-12-07(月) 〜 12-20(日)。試験初日 12-21(月) → 月2回(7,14)・水2回(9,16)。
const TERM = [{ name: '2学期', start: '2026-09-01', end: '2027-03-31' }] // 検査の期間をすべて含む学期
const base: Schedule = { exams: [{ name: '期末', start: '2026-12-21', end: '2026-12-21', grades: [1, 2] }], closures: [], holidays: [], terms: TERM }
const T = '月1,月2,水3'
const today = '2026-12-07'

eq(count(remainingLessons(T, 1, today, base)), 6, '基本')
eq(count(remainingLessons(T, 1, today, { ...base, holidays: [{ date: '2026-12-14', name: '振替' }] })), 4, '月曜が祝日')
eq(count(remainingLessons(T, 1, today, { ...base, closures: [{ name: '休', start: '2026-12-09', end: '2026-12-10' }] })), 5, '休業期間に水曜')
eq(count(remainingLessons(T, 1, '2026-12-14', base)), 3, '今日が月曜なら今日も数える（14月,16水）')
{
  // 今日(12/21月)が初日の試験は対象外。次の試験(1/4)までを数える。
  // 12/21 は試験期間の日（その学年が対象）なので数えない（T41b で期待値 6→4: 試験期間中は普段の授業がなく、授業日の自動作成と同じ規則にそろえた）: 23水1・28月2・30水1 = 4
  const s: Schedule = { ...base, exams: [...base.exams, { name: '次', start: '2027-01-04', end: '2027-01-04', grades: [1] }] }
  const r = remainingLessons(T, 1, '2026-12-21', s)
  eq(r.kind === 'ok' && r.examName, '次', '今日が初日: 次の試験')
  eq(count(r), 4, '今日が初日: 次の試験までの回数')
}
eq(remainingLessons(T, 1, '2026-12-21', base), { kind: 'none' }, '今日が初日で次が無ければ none')
{
  const s: Schedule = { ...base, exams: [{ name: '近', start: '2026-12-14', end: '2026-12-14', grades: [1] }, { name: '遠', start: '2026-12-21', end: '2026-12-21', grades: [1, 2] }] }
  const r = remainingLessons(T, 2, today, s)
  eq(r.kind === 'ok' && r.examName, '遠', '学年外の近い試験を飛ばす')
  eq(count(r), 6, '遠い試験まで')
}
eq(remainingLessons(T, 3, today, base), { kind: 'none' }, '対象の試験なし')
eq(remainingLessons('', 1, today, base), { kind: 'unset' }, '時間割が空')
// 土曜: 12/12,19,26 の3回。授業のない土曜は休業期間（開始日＝終了日）で表す
{
  const s: Schedule = { ...base, exams: [{ name: '期末', start: '2026-12-28', end: '2026-12-28', grades: [1] }] } // 土曜 12/12,19,26 の3回
  eq(count(remainingLessons('土1,土2', 1, today, s)), 6, '土曜3回×2')
  const s2: Schedule = { ...s, closures: [{ name: '休校', start: '2026-12-19', end: '2026-12-19' }] }
  eq(count(remainingLessons('土1,土2', 1, today, s2)), 4, '土曜1回が休業期間')
}
eq(count(remainingLessons('日1,月1', 1, today, base)), 2, '日曜は時間割に入らず数えない（月のみ）')

// --- 内訳（T41c） ---
const ok = (r: ReturnType<typeof remainingLessons>) => {
  if (r.kind !== 'ok') throw new Error(`ok のはずが ${r.kind}`)
  return r
}
{
  const r = ok(remainingLessons(T, 1, today, base))
  eq(r.lessons.length, r.count, '授業日の件数＝count')
  eq(r.lessons.map(formatLesson), ['12/7（月）1限', '12/7（月）2限', '12/9（水）3限', '12/14（月）1限', '12/14（月）2限', '12/16（水）3限'], '日付順・同日は時限順')
  eq(r.skipped, [], '除いた日なし')
}
{
  const r = ok(remainingLessons(T, 1, today, { ...base, holidays: [{ date: '2026-12-14', name: '振替' }] }))
  eq(r.lessons.length, 4, '祝日: 授業日4件')
  eq(r.lessons.length, r.count, '祝日: count と一致')
  eq(r.skipped.map(formatSkipped), ['12/14（月）祝日 振替'], '祝日は名称つきで1件')
}
{
  const r = ok(remainingLessons(T, 1, today, { ...base, closures: [{ name: '冬休み', start: '2026-12-09', end: '2026-12-11' }] }))
  eq(r.skipped.map(formatSkipped), ['12/9（水）〜12/11（金）冬休み'], '休業期間は日ごとに分けず1件')
  eq(r.lessons.length, r.count, '休業期間: count と一致')
}
{
  const r = ok(remainingLessons(T, 1, today, { ...base, closures: [{ name: '冬休み', start: '2026-12-19', end: '2027-01-07' }] }))
  eq(r.skipped, [], '休業期間内に時間割の授業日がなければ出さない')
  const r2 = ok(remainingLessons(T, 1, today, { ...base, closures: [{ name: '冬休み', start: '2026-12-16', end: '2027-01-07' }] }))
  eq(r2.skipped.map(formatSkipped), ['12/16（水）〜12/20（日）冬休み'], '試験初日をまたぐ休業期間の終わりは試験前日')
}
{
  const r = ok(remainingLessons(T, 1, today, { ...base, holidays: [{ date: '2026-12-15', name: '火曜の祝日' }, { date: '2026-12-13', name: '日曜の祝日' }] }))
  eq(r.skipped, [], '時間割に無い曜日・日曜の祝日は出さない')
  eq(r.count, 6, '回数は変わらない')
}
{
  const r = ok(remainingLessons(T, 1, today, {
    ...base,
    closures: [{ name: '冬休み', start: '2026-12-13', end: '2026-12-17' }],
    holidays: [{ date: '2026-12-14', name: '振替' }],
  }))
  eq(r.skipped.map(formatSkipped), ['12/13（日）〜12/17（木）冬休み'], '休業期間の中の祝日は祝日として出ない')
  eq(r.count, 3, '回数は変わらない（12/7月2・12/9水1）')
}
eq(count(remainingLessons('月1,月1,月2,水3', 1, today, base)), 6, '同じコマの重複は1つに数える')
// --- 学期（T41b） ---
eq(remainingLessons(T, 1, today, { ...base, terms: [] }), { kind: 'noTerms' }, '学期が空')
eq(remainingLessons('', 1, today, { ...base, terms: [] }), { kind: 'unset' }, '時間割が空なら学期より先に unset')
eq(count(remainingLessons(T, 1, today, { ...base, terms: [{ name: '2学期', start: '2026-12-10', end: '2026-12-31' }] })), 3, '学期の外（12/7月2・12/9水1）は数えない')
eq(count(remainingLessons(T, 1, today, { ...base, terms: [{ name: 'a', start: '2026-09-01', end: '2026-12-08' }, { name: 'b', start: '2026-12-14', end: '2026-12-31' }] })), 5, '学期の間（12/9〜12/13）は数えない: 7月2・14月2・16水1')
// 学期の外は内訳（数えなかった日）に出ない
{
  const r = ok(remainingLessons(T, 1, today, { ...base, terms: [{ name: '2学期', start: '2026-12-10', end: '2026-12-31' }], holidays: [{ date: '2026-12-08', name: '学期の外の祝日' }] }))
  eq(r.skipped, [], '学期の外の祝日は出さない')
}

// --- 学校行事・学年別休業期間・登校日判定（T61） ---
{
  // 全学年対象の学校行事（grades: []）
  const sAll: Schedule = { ...base, events: [{ name: '体育祭', start: '2026-12-09', end: '2026-12-09', grades: [] }] }
  for (const g of [1, 2]) {
    const r = ok(remainingLessons(T, g, today, sAll))
    eq(r.count, 5, `全学年行事: ${g}年の回数から除かれる`)
    eq(r.skipped.map(formatSkipped), ['12/9（水）体育祭'], `全学年行事: ${g}年の内訳に出る`)
    eq(lessonsToCreate(T, g, today, '2026-12-20', sAll).some(l => l.date === '2026-12-09'), false, `全学年行事: ${g}年の授業日を作らない`)
    eq(schoolDayOff('2026-12-09', g, sAll), null, `全学年行事: ${g}年は登校日`)
  }
  eq(schoolDayOff('2026-12-09', null, sAll), null, '全学年行事: grade=null も登校日')

  // 2年のみ対象の学校行事（grades: [2]）
  const s2: Schedule = { ...base, events: [{ name: '修学旅行', start: '2026-12-09', end: '2026-12-09', grades: [2] }] }
  const r1 = ok(remainingLessons(T, 1, today, s2))
  const r2 = ok(remainingLessons(T, 2, today, s2))
  eq([r1.count, r1.skipped], [6, []], '2年のみ行事: 1年は影響なし')
  eq([r2.count, r2.skipped.map(formatSkipped)], [5, ['12/9（水）修学旅行']], '2年のみ行事: 2年は除かれ内訳に出る')
  eq(lessonsToCreate(T, 1, today, '2026-12-20', s2).some(l => l.date === '2026-12-09'), true, '2年のみ行事: 1年は授業日を作る')
  eq(lessonsToCreate(T, 2, today, '2026-12-20', s2).some(l => l.date === '2026-12-09'), false, '2年のみ行事: 2年は授業日を作らない')
  eq(schoolDayOff('2026-12-09', 2, s2), null, '2年のみ行事: 2年も登校日')

  // 複数日にまたがる学校行事（1行にまとまり、今日〜試験前日に切り詰め、重ならない場合は出ない）
  const sMulti: Schedule = { ...base, events: [{ name: '修学旅行', start: '2026-12-01', end: '2026-12-10', grades: [] }] }
  eq(ok(remainingLessons(T, 1, today, sMulti)).skipped.map(formatSkipped), ['12/7（月）〜12/10（木）修学旅行'], '複数日行事: 開始日を今日に切り詰める')
  const sMultiEnd: Schedule = { ...base, events: [{ name: '修学旅行', start: '2026-12-16', end: '2026-12-25', grades: [] }] }
  eq(ok(remainingLessons(T, 1, today, sMultiEnd)).skipped.map(formatSkipped), ['12/16（水）〜12/20（日）修学旅行'], '複数日行事: 終了日を試験前日に切り詰める')
  const sNoOverlap: Schedule = { ...base, events: [{ name: '火木行事', start: '2026-12-08', end: '2026-12-08', grades: [] }] }
  eq(ok(remainingLessons(T, 1, today, sNoOverlap)).skipped, [], '複数日行事: 時間割の授業日と重ならなければ出さない')

  // 3年のみ対象の休業期間（grades: [3]、家庭学習日）
  const s3Close: Schedule = {
    ...base,
    exams: [{ name: '期末', start: '2026-12-21', end: '2026-12-21', grades: [1, 2, 3] }],
    closures: [{ name: '家庭学習日', start: '2026-12-09', end: '2026-12-09', grades: [3] }],
  }
  eq([ok(remainingLessons(T, 1, today, s3Close)).count, ok(remainingLessons(T, 1, today, s3Close)).skipped], [6, []], '3年のみ休業: 1年は影響なし')
  eq([ok(remainingLessons(T, 2, today, s3Close)).count, ok(remainingLessons(T, 2, today, s3Close)).skipped], [6, []], '3年のみ休業: 2年は影響なし')
  eq([ok(remainingLessons(T, 3, today, s3Close)).count, ok(remainingLessons(T, 3, today, s3Close)).skipped.map(formatSkipped)], [5, ['12/9（水）家庭学習日']], '3年のみ休業: 3年は除かれ内訳に出る')
  eq(schoolDayOff('2026-12-09', 3, s3Close), { reason: 'closure', label: '家庭学習日' }, '3年のみ休業: 3年は非登校')
  eq(schoolDayOff('2026-12-09', 1, s3Close), null, '3年のみ休業: 1年は登校日')
  eq(schoolDayOff('2026-12-09', null, s3Close), null, '3年のみ休業: grade=null には適用されない')

  // 既存互換の休業期間（grades 省略 or []）
  for (const c of [{ name: '全校休', start: '2026-12-09', end: '2026-12-09' }, { name: '全校休', start: '2026-12-09', end: '2026-12-09', grades: [] }]) {
    const sc: Schedule = { ...base, closures: [c] }
    eq(schoolDayOff('2026-12-09', 1, sc), { reason: 'closure', label: '全校休' }, '全学年休業: 1年非登校')
    eq(schoolDayOff('2026-12-09', null, sc), { reason: 'closure', label: '全校休' }, '全学年休業: grade=null も非登校')
    eq(ok(remainingLessons(T, 1, today, sc)).count, 5, '全学年休業: 回数から除く')
  }

  // 祝日・日曜に学校行事が重なる（全学年 / 2年のみ）
  const sHolEvt: Schedule = {
    ...base,
    holidays: [{ date: '2026-12-14', name: '文化の日' }],
    events: [{ name: '文化祭', start: '2026-12-14', end: '2026-12-14', grades: [2] }],
  }
  eq(schoolDayOff('2026-12-14', 2, sHolEvt), null, '祝日に2年行事: 2年は登校日')
  eq(schoolDayOff('2026-12-14', 1, sHolEvt), { reason: 'holiday', label: '祝日 文化の日' }, '祝日に2年行事: 1年は祝日非登校')
  eq(schoolDayOff('2026-12-14', null, sHolEvt), { reason: 'holiday', label: '祝日 文化の日' }, '祝日に2年行事: grade=null は祝日非登校')
  eq(ok(remainingLessons(T, 2, today, sHolEvt)).skipped.map(formatSkipped), ['12/14（月）文化祭'], '祝日に2年行事: 2年の内訳は行事名')
  eq(ok(remainingLessons(T, 1, today, sHolEvt)).skipped.map(formatSkipped), ['12/14（月）祝日 文化の日'], '祝日に2年行事: 1年の内訳は祝日名')
  eq(lessonsToCreate(T, 1, today, '2026-12-20', sHolEvt).some(l => l.date === '2026-12-14'), false, '祝日に2年行事: 1年は授業日を作らない')
  eq(lessonsToCreate(T, 2, today, '2026-12-20', sHolEvt).some(l => l.date === '2026-12-14'), false, '祝日に2年行事: 2年も授業日を作らない')

  const sSunEvt: Schedule = { ...base, events: [{ name: '日曜参観', start: '2026-12-13', end: '2026-12-13', grades: [] }] }
  eq(schoolDayOff('2026-12-13', 1, sSunEvt), null, '日曜に全学年行事: 登校日')
  eq(schoolDayOff('2026-12-13', null, sSunEvt), null, '日曜に全学年行事: grade=null も登校日')
  const sSunEvt2: Schedule = { ...base, events: [{ name: '日曜参観', start: '2026-12-13', end: '2026-12-13', grades: [2] }] }
  eq(schoolDayOff('2026-12-13', 2, sSunEvt2), null, '日曜に2年行事: 2年は登校日')
  eq(schoolDayOff('2026-12-13', 1, sSunEvt2), { reason: 'sunday', label: '日曜日' }, '日曜に2年行事: 1年は日曜非登校')

  // 試験期間と学校行事が重なる → 試験が優先され内訳に出ない（silent）、登校日判定は登校日
  const sExamEvt: Schedule = {
    ...base,
    exams: [
      { name: '中間', start: '2026-12-14', end: '2026-12-14', grades: [1] },
      { name: '期末', start: '2026-12-21', end: '2026-12-21', grades: [1] },
    ],
    events: [{ name: '行事', start: '2026-12-14', end: '2026-12-14', grades: [1] }],
  }
  eq(ok(remainingLessons(T, 1, today, sExamEvt)).skipped, [], '試験期間と行事重複: 試験優先で内訳に出ない')
  eq(schoolDayOff('2026-12-14', 1, sExamEvt), null, '試験期間と行事重複: 登校日')

  // 休業期間と学校行事が同日に重なる → 休業期間が優先され非登校扱い（内訳も休業期間）
  const sCloseEvt: Schedule = {
    ...base,
    closures: [{ name: '臨休', start: '2026-12-14', end: '2026-12-14', grades: [] }],
    events: [{ name: '体育祭', start: '2026-12-14', end: '2026-12-14', grades: [] }],
  }
  eq(schoolDayOff('2026-12-14', 1, sCloseEvt), { reason: 'closure', label: '臨休' }, '休業と行事重複: 休業優先で非登校')
  eq(ok(remainingLessons(T, 1, today, sCloseEvt)).skipped.map(formatSkipped), ['12/14（月）臨休'], '休業と行事重複: 内訳も休業期間')

  // 学期タブが空 / 学期の外 / 日曜 / 祝日（行事なし）
  eq(schoolDayOff('2026-12-09', 1, { ...base, terms: [] }), { reason: 'noTerms', label: '学期が未登録' }, '学期タブ空')
  eq(schoolDayOff('2026-08-01', 1, base), { reason: 'outOfTerm', label: '学期の外' }, '学期の外')
  eq(schoolDayOff('2026-12-13', 1, base), { reason: 'sunday', label: '日曜日' }, '日曜')
  eq(schoolDayOff('2026-12-14', 1, { ...base, holidays: [{ date: '2026-12-14', name: '振替' }] }), { reason: 'holiday', label: '祝日 振替' }, '祝日（行事なし）')
  // 学期の外の行事があっても学期の外が優先
  eq(schoolDayOff('2026-08-01', 1, { ...base, events: [{ name: '夏期行事', start: '2026-08-01', end: '2026-08-01', grades: [] }] }), { reason: 'outOfTerm', label: '学期の外' }, '学期の外 > 行事')
}
console.log('remainingLessons: OK')
