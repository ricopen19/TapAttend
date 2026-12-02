// 残り授業回数（T39）。副作用のない計算のみ。T41 でも使う。
// 日付はすべて `yyyy-MM-dd` の文字列。

export const DAYS = ['月', '火', '水', '木', '金', '土'] as const
export const PERIODS = [1, 2, 3, 4, 5, 6, 7] as const

export interface Exam { name: string; start: string; grades: number[] }
export interface Closure { name: string; start: string; end: string }
export interface Schedule { exams: Exam[]; closures: Closure[]; holidays: string[] }

export type RemainingLessons =
  | { kind: 'unset' }
  | { kind: 'none' }
  | { kind: 'ok'; count: number; examName: string }

// `月1,水3` → ['月1', '水3']。空・不正な要素は捨てる。
export function parseTimetable(s: string): string[] {
  return s.split(',').map(x => x.trim()).filter(x => /^[月火水木金土][1-7]$/.test(x))
}

const toUtc = (ymd: string) => Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10))
const DAY_MS = 86400000

export function remainingLessons(
  timetable: string, grade: number, today: string, schedule: Schedule,
): RemainingLessons {
  const slots = parseTimetable(timetable)
  if (slots.length === 0) return { kind: 'unset' }

  // yyyy-MM-dd は辞書順＝日付順
  const exam = schedule.exams
    .filter(e => e.grades.includes(grade) && e.start > today)
    .sort((a, b) => (a.start < b.start ? -1 : 1))[0]
  if (!exam) return { kind: 'none' }

  const perDay = DAYS.map(d => slots.filter(s => s[0] === d).length) // 月=0 … 土=5
  const holidays = new Set(schedule.holidays)
  let count = 0
  for (let t = toUtc(today); t < toUtc(exam.start); t += DAY_MS) {
    const ymd = new Date(t).toISOString().slice(0, 10)
    const dow = new Date(t).getUTCDay() // 日=0
    if (dow === 0 || holidays.has(ymd)) continue
    if (schedule.closures.some(c => c.start <= ymd && ymd <= c.end)) continue
    count += perDay[dow - 1]
  }
  return { kind: 'ok', count, examName: exam.name }
}

export function formatRemaining(r: RemainingLessons): string | null {
  if (r.kind === 'unset') return '時間割未設定'
  if (r.kind === 'none') return null
  return `${r.examName}まで あと${r.count}回`
}
