// node src/utils/termStats.check.ts
import { absenceHours, csvFileName, csvLine, inPeriod, lessonsIn, outsideTermCount, periodFor, periodOptions, statsOf, ymdTokyo } from './termStats.ts'
import type { AttendanceCell, LessonInfo } from '../types/index.ts'

const eq = (actual: unknown, expected: unknown, label: string) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  }
}

const TERMS = [
  { name: '3学期', start: '2027-01-08', end: '2027-03-20' },
  { name: '2学期', start: '2026-09-01', end: '2026-12-24' },
]
const options = periodOptions(TERMS)
eq(options.map(o => o.name), ['2学期', '3学期', '年度'], '学期は開始日の順、最後に年度')
eq(periodFor(options, '2026-12-04').name, '2学期', '今日 12/4 → 初期値は 2学期')
eq(periodFor(options, '2026-12-24').name, '2学期', '終了日の今日も 2学期')
eq(periodFor(options, '2026-12-28').name, '年度', '今日 12/28（どの学期にも入らない）→ 年度')
eq(periodOptions([]).map(o => o.name), ['年度'], '学期タブが空 → 年度だけ')
eq(periodFor(periodOptions([]), '2026-12-04').name, '年度', '学期タブが空 → 初期値は年度')

const L = (date: string, state: LessonInfo['state'] = 'recorded'): LessonInfo => ({ date, period: 1, state })
const lessons = ['2026-08-20', '2026-09-02', '2026-12-24', '2027-01-08'].map(d => L(d))
const second = options[0]
eq(lessonsIn(lessons, second).map(l => l.date), ['2026-09-02', '2026-12-24'], '2学期は 9/2 と 12/24 だけ（終了日を含む）')
eq(lessonsIn(lessons, options[2]).length, 4, '年度はすべて')
eq(outsideTermCount(lessons, options), 1, '学期の外は 8/20 の1コマ')
eq(outsideTermCount(lessons, periodOptions([])), 4, '学期が無ければすべて学期の外')

// 2学期に遅刻2、3学期に遅刻2 → 学期の欠課時数は各 0、年度は 1
const late: AttendanceCell = { status: 'late', note: '' }
const ls = [L('2026-09-02'), L('2026-09-03'), L('2027-01-08'), L('2027-01-09')]
const records = Object.fromEntries(ls.map(l => [`${l.date}#1`, { 1: late }]))
const hours = (period: (typeof options)[number]) => absenceHours(statsOf(lessonsIn(ls, period), records, 1))
eq([hours(options[0]), hours(options[1]), hours(options[2])], [0, 0, 1], '遅刻2+2 → 2学期0・3学期0・年度1')
eq(absenceHours({ absent: 2, late: 2, earlyLeave: 1 }), 3, '欠席 + (遅刻+早退)/3 切り捨て')
eq(statsOf([L('2026-09-02', 'cancelled')], { '2026-09-02#1': { 1: late } }, 1).late, 0, '休講は数えない')

eq(csvLine(['佐藤,太郎', 'a"b', 3]), '"佐藤,太郎","a""b","3"', 'CSV の値は " で囲み、中の " は ""')
eq(csvFileName('1-1 数学', '2学期', new Date('2026-12-04T08:30:00+09:00')), 'attendance_1-1 数学_2学期_2026-12-04.csv', '朝8:30（日本時間）でも日付は 12/4')
eq(csvFileName('a/b', '年度', new Date('2026-12-04T23:30:00+09:00')), 'attendance_a_b_年度_2026-12-04.csv', '夜でも日付は 12/4。ファイル名に使えない文字は _')

// 期間は名称でなく開始日で見分ける（名称が同じ学期があっても別）
eq(periodOptions([{ name: '学期', start: '2026-04-01', end: '2026-07-20' }, { name: '学期', start: '2026-09-01', end: '2026-12-24' }]).map(o => o.key), ['2026-04-01', '2026-09-01', '年度'], '期間の key は開始日（年度は「年度」）')
// 授業日を作った・変えた日付が今の期間の外 → その日付の学期、どの学期にも入らなければ年度
eq([periodFor(options, '2027-01-08').name, periodFor(options, '2026-08-20').name], ['3学期', '年度'], '日付を含む学期、無ければ年度')
eq([inPeriod('2026-09-01', options[0]), inPeriod('2026-12-25', options[0]), inPeriod('2026-08-20', options[2])], [true, false, true], '学期は両端を含む。年度はすべて')
eq(csvFileName('1-1', '1/2 学期', new Date('2026-12-04T08:30:00+09:00')), 'attendance_1-1_1_2 学期_2026-12-04.csv', '期間名もファイル名に使えない文字を _ にする')
eq(ymdTokyo(new Date('2026-12-03T23:30:00Z')), '2026-12-04', '日本時間の日付（UTC では前日でも）')

console.log('termStats: OK')
