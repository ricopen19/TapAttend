// 残り授業回数（T39）。副作用のない計算のみ。T41 でも使う。
// 日付はすべて `yyyy-MM-dd` の文字列。

export const DAYS = ['月', '火', '水', '木', '金', '土'] as const
export const PERIODS = [1, 2, 3, 4, 5, 6, 7] as const

export interface Exam { name: string; start: string; end: string; grades: number[] } // end は初日と同じなら1日の試験
export interface Closure { name: string; start: string; end: string; grades?: number[] } // grades が空または未定義なら全学年共通
export interface SchoolEvent { name: string; start: string; end: string; grades?: number[] } // grades が空または未定義なら全学年対象
export interface Holiday { date: string; name: string }
export interface Term { name: string; start: string; end: string }
export interface Schedule { exams: Exam[]; closures: Closure[]; events?: SchoolEvent[]; holidays: Holiday[]; terms: Term[] }

export type SchoolDayOffReason = 'noTerms' | 'outOfTerm' | 'closure' | 'sunday' | 'holiday'
export interface SchoolDayOff { reason: SchoolDayOffReason; label: string }

// 数えた授業日（日付＋時限）と、時間割上は授業があるのに数えなかった日（祝日は1日、休業期間・学校行事は1期間で1件）。
export interface CountedLesson { date: string; period: number }
export interface SkippedDay { reason: 'holiday' | 'closure' | 'event'; start: string; end: string; name: string }

export type RemainingLessons =
  | { kind: 'unset' }
  | { kind: 'noTerms' } // 「学期」タブが空
  | { kind: 'none' }
  | { kind: 'ok'; count: number; examName: string; lessons: CountedLesson[]; skipped: SkippedDay[] }

// `月1,水3` → ['月1', '水3']。空・不正な要素は捨て、同じコマの重複は1つにする。
export function parseTimetable(s: string): string[] {
  return [...new Set(s.split(',').map(x => x.trim()).filter(x => /^[月火水木金土][1-7]$/.test(x)))]
}

const toUtc = (ymd: string) => Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10))
const DAY_MS = 86400000

// 対象学年の一致規則（T61）。grades が空配列または未定義なら全学年対象（grade === null にも適用）。
export function matchesGrade(grades: number[] | undefined, grade: number | null): boolean {
  if (!grades || grades.length === 0) return true
  return grade !== null && grades.includes(grade)
}

// 授業日の自動作成（Code.gs の lessonsToCreate_）と同じ規則。この関数を変えたら Code.gs も変えること
// （scripts/groupSheet.check.mjs が同じ入力で両方の結果を突き合わせる）。
// 授業のある日なら null。無いなら理由（closure / event / holiday だけは内訳に出すので中身も返す）。
type DayOff =
  | { reason: 'silent' }
  | { reason: 'closure'; closure: Closure }
  | { reason: 'event'; event: SchoolEvent }
  | { reason: 'holiday'; name: string }

function dayOff(ymd: string, grade: number, schedule: Schedule, holidays: Map<string, string>): DayOff | null {
  if (!schedule.terms.some(t => t.start <= ymd && ymd <= t.end)) return { reason: 'silent' }
  if (schedule.exams.some(e => e.grades.includes(grade) && e.start <= ymd && ymd <= e.end)) return { reason: 'silent' }
  // 休業期間 → 学校行事 → 祝日の順。休業期間の中の行事・祝日、行事と重なった祝日は先の方だけ出す
  const closure = schedule.closures.find(c => matchesGrade(c.grades, grade) && c.start <= ymd && ymd <= c.end)
  if (closure) return { reason: 'closure', closure }
  const event = (schedule.events ?? []).find(e => matchesGrade(e.grades, grade) && e.start <= ymd && ymd <= e.end)
  if (event) return { reason: 'event', event }
  const holiday = holidays.get(ymd)
  return holiday === undefined ? null : { reason: 'holiday', name: holiday }
}

// 登校日判定（Board.gs の schoolDayOff_ と同じ規則）。変えたら両方そろえること
// （scripts/groupSheet.check.mjs が同じ入力で両方の結果を突き合わせる）。
// 登校日なら null、非登校なら { reason, label }。学校行事は日曜・祝日より優先して登校日扱いとする。
export function schoolDayOff(ymd: string, grade: number | null, schedule: Schedule): SchoolDayOff | null {
  if (schedule.terms.length === 0) return { reason: 'noTerms', label: '学期が未登録' }
  if (!schedule.terms.some(t => t.start <= ymd && ymd <= t.end)) return { reason: 'outOfTerm', label: '学期の外' }
  const closure = schedule.closures.find(c => matchesGrade(c.grades, grade) && c.start <= ymd && ymd <= c.end)
  if (closure) return { reason: 'closure', label: closure.name }
  if ((schedule.events ?? []).some(e => matchesGrade(e.grades, grade) && e.start <= ymd && ymd <= e.end)) return null
  if (new Date(toUtc(ymd)).getUTCDay() === 0) return { reason: 'sunday', label: '日曜日' }
  const holiday = schedule.holidays.find(h => h.date === ymd)
  if (holiday) return { reason: 'holiday', label: `祝日 ${holiday.name}` }
  return null
}

const periodsByDay = (slots: string[]) => DAYS.map(d => slots.filter(s => s[0] === d).map(s => +s[1]).sort((a, b) => a - b)) // 月=0 … 土=5

// from〜to（両端を含む）の、時間割どおりに授業日を作る日付と時限。日曜・時間割にない曜日・学期の外・祝日・休業期間・試験期間は作らない。
export function lessonsToCreate(timetable: string, grade: number, from: string, to: string, schedule: Schedule): CountedLesson[] {
  const byDay = periodsByDay(parseTimetable(timetable))
  const holidays = new Map(schedule.holidays.map(h => [h.date, h.name]))
  const out: CountedLesson[] = []
  for (let t = toUtc(from); t <= toUtc(to); t += DAY_MS) {
    const dow = new Date(t).getUTCDay() // 日=0
    if (dow === 0 || byDay[dow - 1].length === 0) continue
    const ymd = new Date(t).toISOString().slice(0, 10)
    if (dayOff(ymd, grade, schedule, holidays) === null) byDay[dow - 1].forEach(period => out.push({ date: ymd, period }))
  }
  return out
}

export function remainingLessons(
  timetable: string, grade: number, today: string, schedule: Schedule,
): RemainingLessons {
  const slots = parseTimetable(timetable)
  if (slots.length === 0) return { kind: 'unset' }
  if (schedule.terms.length === 0) return { kind: 'noTerms' }

  // yyyy-MM-dd は辞書順＝日付順
  const exam = schedule.exams
    .filter(e => e.grades.includes(grade) && e.start > today)
    .sort((a, b) => (a.start < b.start ? -1 : 1))[0]
  if (!exam) return { kind: 'none' }

  const byDay = periodsByDay(slots)
  const holidays = new Map(schedule.holidays.map(h => [h.date, h.name]))
  const lessons: CountedLesson[] = []
  const skipped: SkippedDay[] = []
  const skippedClosures = new Set<Closure>()
  const skippedEvents = new Set<SchoolEvent>()
  const lastDay = new Date(toUtc(exam.start) - DAY_MS).toISOString().slice(0, 10) // 試験前日
  for (let t = toUtc(today); t < toUtc(exam.start); t += DAY_MS) {
    const ymd = new Date(t).toISOString().slice(0, 10)
    const dow = new Date(t).getUTCDay() // 日=0
    if (dow === 0 || byDay[dow - 1].length === 0) continue
    const off = dayOff(ymd, grade, schedule, holidays)
    if (off === null) {
      for (const period of byDay[dow - 1]) lessons.push({ date: ymd, period })
    } else if (off.reason === 'closure') {
      skippedClosures.add(off.closure)
    } else if (off.reason === 'event') {
      skippedEvents.add(off.event)
    } else if (off.reason === 'holiday') {
      skipped.push({ reason: 'holiday', start: ymd, end: ymd, name: off.name })
    }
  }
  // 休業期間・学校行事は、今日〜試験前日に収まる部分を1行にする
  for (const c of skippedClosures) {
    skipped.push({ reason: 'closure', start: c.start > today ? c.start : today, end: c.end < lastDay ? c.end : lastDay, name: c.name })
  }
  for (const e of skippedEvents) {
    skipped.push({ reason: 'event', start: e.start > today ? e.start : today, end: e.end < lastDay ? e.end : lastDay, name: e.name })
  }
  skipped.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0))
  return { kind: 'ok', count: lessons.length, examName: exam.name, lessons, skipped }
}

export const formatMd = (ymd: string) =>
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
  if (r.kind === 'noTerms') return '学期が未登録'
  if (r.kind === 'none') return null
  return `${r.examName}まで あと${r.count}回`
}
