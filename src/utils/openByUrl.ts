// T54: URL パラメータから開くクラスを選ぶ・担当教員ごとの URL 設定を作る純粋関数
import { periodsOn } from './lessonPeriod.ts'
import { DAYS, PERIODS, parseTimetable } from './remainingLessons.ts'

export interface OpenParams {
  teacher: string
  period: number
}

export interface PeriodDays {
  period: number
  days: string[]
}

// URL パラメータを解釈する。teacher が空、または period が 1〜7 の整数でないときは null
export function parseOpenParams(params: Record<string, string | undefined>): OpenParams | null {
  const teacher = (params.teacher ?? '').trim()
  const rawPeriod = (params.period ?? '').trim()
  if (!teacher || !/^[1-7]$/.test(rawPeriod)) return null
  return { teacher, period: Number(rawPeriod) }
}

// 曜日・時限・担当教員から該当するクラスをクラス一覧の並び順で最初の1件返す。
// 担当教員は前後の空白を除いた完全一致（空の担当教員は一致させない）。
export function findClassForSlot<T extends { teacher: string; timetable: string }>(
  classes: T[],
  day: string,
  period: number,
  teacher: string,
): T | null {
  const targetTeacher = teacher.trim()
  if (!targetTeacher) return null
  return (
    classes.find(c => c.teacher.trim() === targetTeacher && periodsOn(c.timetable, day).includes(period)) ?? null
  )
}

// クラス一覧から担当教員の空でない重複なし一覧（昇順）を返す
export function uniqueTeachers(classes: { teacher: string }[]): string[] {
  return Array.from(new Set(classes.map(c => c.teacher.trim()).filter(Boolean))).sort()
}

// 担当教員の時間割にある時限ごとの曜日一覧を作る（時限は 1〜7 昇順、曜日は月→土の順、無い時限は出さない）
export function slotsByPeriodForTeacher(
  classes: { teacher: string; timetable: string }[],
  teacher: string,
): PeriodDays[] {
  const targetTeacher = teacher.trim()
  if (!targetTeacher) return []
  const byPeriod = new Map<number, Set<string>>()
  for (const c of classes) {
    if (c.teacher.trim() !== targetTeacher) continue
    for (const slot of parseTimetable(c.timetable)) {
      const day = slot[0]
      const period = Number(slot[1])
      let days = byPeriod.get(period)
      if (!days) {
        days = new Set<string>()
        byPeriod.set(period, days)
      }
      days.add(day)
    }
  }
  const out: PeriodDays[] = []
  for (const period of PERIODS) {
    const set = byPeriod.get(period)
    if (!set || set.size === 0) continue
    const days = DAYS.filter(d => set.has(d))
    if (days.length > 0) out.push({ period, days })
  }
  return out
}

export function buildOpenUrl(baseUrl: string, teacher: string, period: number): string {
  return `${baseUrl}?teacher=${encodeURIComponent(teacher.trim())}&period=${period}`
}
