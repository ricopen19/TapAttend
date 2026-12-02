// 残り授業回数（T39）。副作用のない計算のみ。T41 でも使う。
// 日付はすべて `yyyy-MM-dd` の文字列。

export const DAYS = ['月', '火', '水', '木', '金', '土'] as const
export const PERIODS = [1, 2, 3, 4, 5, 6, 7] as const

export interface Exam { name: string; start: string; grades: number[] }
export interface Closure { name: string; start: string; end: string }
export interface Holiday { date: string; name: string }
export interface Schedule { exams: Exam[]; closures: Closure[]; holidays: Holiday[] }

// 数えた授業日（日付＋時限）と、時間割上は授業があるのに数えなかった日（祝日は1日、休業期間は1期間で1件）。
export interface CountedLesson { date: string; period: number }
export interface SkippedDay { reason: 'holiday' | 'closure'; start: string; end: string; name: string }

export type RemainingLessons =
  | { kind: 'unset' }
  | { kind: 'none' }
  | { kind: 'ok'; count: number; examName: string; lessons: CountedLesson[]; skipped: SkippedDay[] }

// `月1,水3` → ['月1', '水3']。空・不正な要素は捨て、同じコマの重複は1つにする。
export function parseTimetable(s: string): string[] {
  return [...new Set(s.split(',').map(x => x.trim()).filter(x => /^[月火水木金土][1-7]$/.test(x)))]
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

  const periodsByDay = DAYS.map(d => slots.filter(s => s[0] === d).map(s => +s[1]).sort((a, b) => a - b)) // 月=0 … 土=5
  const holidays = new Map(schedule.holidays.map(h => [h.date, h.name]))
  const lessons: CountedLesson[] = []
  const skipped: SkippedDay[] = []
  const skippedClosures = new Set<Closure>()
  const lastDay = new Date(toUtc(exam.start) - DAY_MS).toISOString().slice(0, 10) // 試験前日
  for (let t = toUtc(today); t < toUtc(exam.start); t += DAY_MS) {
    const ymd = new Date(t).toISOString().slice(0, 10)
    const dow = new Date(t).getUTCDay() // 日=0
    if (dow === 0 || periodsByDay[dow - 1].length === 0) continue
    // 休業期間が先。期間の中の祝日は休業期間の行だけにする
    const closure = schedule.closures.find(c => c.start <= ymd && ymd <= c.end)
    if (closure) {
      skippedClosures.add(closure)
      continue
    }
    const holiday = holidays.get(ymd)
    if (holiday !== undefined) {
      skipped.push({ reason: 'holiday', start: ymd, end: ymd, name: holiday })
      continue
    }
    for (const period of periodsByDay[dow - 1]) lessons.push({ date: ymd, period })
  }
  // 休業期間は、今日〜試験前日に収まる部分を1行にする
  for (const c of skippedClosures) {
    skipped.push({ reason: 'closure', start: c.start > today ? c.start : today, end: c.end < lastDay ? c.end : lastDay, name: c.name })
  }
  skipped.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0))
  return { kind: 'ok', count: lessons.length, examName: exam.name, lessons, skipped }
}

const formatMd = (ymd: string) =>
  `${+ymd.slice(5, 7)}/${+ymd.slice(8, 10)}（${'日月火水木金土'[new Date(toUtc(ymd)).getUTCDay()]}）`

// 内訳の1行ぶん: 「12/3（木）2限」
export const formatLesson = (l: CountedLesson) => `${formatMd(l.date)}${l.period}限`

// 内訳の1行ぶん: 「12/23（水）祝日 天皇誕生日」「12/26（土）〜1/7（木）冬休み」
export function formatSkipped(s: SkippedDay): string {
  const range = s.start === s.end ? formatMd(s.start) : `${formatMd(s.start)}〜${formatMd(s.end)}`
  return s.reason === 'holiday' ? `${range}祝日 ${s.name}` : `${range}${s.name}`
}

export function formatRemaining(r: RemainingLessons): string | null {
  if (r.kind === 'unset') return '時間割未設定'
  if (r.kind === 'none') return null
  return `${r.examName}まで あと${r.count}回`
}
