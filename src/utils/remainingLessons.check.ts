// node src/utils/remainingLessons.check.ts
import { remainingLessons, type Schedule } from './remainingLessons.ts'

const eq = (actual: unknown, expected: unknown, label: string) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  }
}
const count = (r: ReturnType<typeof remainingLessons>) => (r.kind === 'ok' ? r.count : r.kind)

// 2026-12-07(月) 〜 12-20(日)。試験初日 12-21(月) → 月2回(7,14)・水2回(9,16)。
const base: Schedule = { exams: [{ name: '期末', start: '2026-12-21', grades: [1, 2] }], closures: [], holidays: [] }
const T = '月1,月2,水3'
const today = '2026-12-07'

eq(count(remainingLessons(T, 1, today, base)), 6, '基本')
eq(count(remainingLessons(T, 1, today, { ...base, holidays: ['2026-12-14'] })), 4, '月曜が祝日')
eq(count(remainingLessons(T, 1, today, { ...base, closures: [{ name: '休', start: '2026-12-09', end: '2026-12-10' }] })), 5, '休業期間に水曜')
eq(count(remainingLessons(T, 1, '2026-12-14', base)), 3, '今日が月曜なら今日も数える（14月,16水）')
{
  // 今日(12/21月)が初日の試験は対象外。次の試験(1/4)までを数える: 12/21月2・23水1・28月2・30水1 = 6
  const s: Schedule = { ...base, exams: [...base.exams, { name: '次', start: '2027-01-04', grades: [1] }] }
  const r = remainingLessons(T, 1, '2026-12-21', s)
  eq(r.kind === 'ok' && r.examName, '次', '今日が初日: 次の試験')
  eq(count(r), 6, '今日が初日: 次の試験までの回数')
}
eq(remainingLessons(T, 1, '2026-12-21', base), { kind: 'none' }, '今日が初日で次が無ければ none')
{
  const s: Schedule = { ...base, exams: [{ name: '近', start: '2026-12-14', grades: [1] }, { name: '遠', start: '2026-12-21', grades: [1, 2] }] }
  const r = remainingLessons(T, 2, today, s)
  eq(r.kind === 'ok' && r.examName, '遠', '学年外の近い試験を飛ばす')
  eq(count(r), 6, '遠い試験まで')
}
eq(remainingLessons(T, 3, today, base), { kind: 'none' }, '対象の試験なし')
eq(remainingLessons('', 1, today, base), { kind: 'unset' }, '時間割が空')
// 土曜: 12/12,19,26 の3回。授業のない土曜は休業期間（開始日＝終了日）で表す
{
  const s: Schedule = { ...base, exams: [{ name: '期末', start: '2026-12-28', grades: [1] }] } // 土曜 12/12,19,26 の3回
  eq(count(remainingLessons('土1,土2', 1, today, s)), 6, '土曜3回×2')
  const s2: Schedule = { ...s, closures: [{ name: '休校', start: '2026-12-19', end: '2026-12-19' }] }
  eq(count(remainingLessons('土1,土2', 1, today, s2)), 4, '土曜1回が休業期間')
}
eq(count(remainingLessons('日1,月1', 1, today, base)), 2, '日曜は時間割に入らず数えない（月のみ）')
console.log('remainingLessons: OK')
