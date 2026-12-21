// 担任出席簿（T62）の純粋関数。日付計算・週間/月間ビューデータ組み立て・1日代表記号・月計・日別合計・列コピー文字列
import { periodLabel } from '../types/index.ts'
import type { AttendanceStatus, HomeroomColumn, SchoolClass, Student } from '../types/index.ts'
import type { SchoolDayOff } from './remainingLessons.ts'

export interface HomeroomGroupOption {
  groupSsId: string
  gradeClass: string
}

export const HOMEROOM_GROUP_STORAGE_KEY = 'tapattend-homeroom-group'

// 担当フィルタに関係なく全 classes から重複排除した学年組一覧を作る
export function homeroomGroupOptions(classes: SchoolClass[]): HomeroomGroupOption[] {
  const map = new Map<string, HomeroomGroupOption>()
  for (const c of classes) {
    const sep = c.id.indexOf(':')
    if (sep <= 0) continue
    const groupSsId = c.id.slice(0, sep)
    if (!map.has(groupSsId)) {
      map.set(groupSsId, { groupSsId, gradeClass: c.gradeClass })
    }
  }
  return Array.from(map.values()).sort((a, b) =>
    String(a.gradeClass).localeCompare(String(b.gradeClass), 'ja', { numeric: true }),
  )
}

export function resolveInitialGroupSsId(
  options: HomeroomGroupOption[],
  savedGroupSsId: string | null,
): string | null {
  if (savedGroupSsId && options.some(o => o.groupSsId === savedGroupSsId)) {
    return savedGroupSsId
  }
  return options[0]?.groupSsId ?? null
}

// --- 日付ユーティリティ（UTC 基準で実行環境のタイムゾーンに依存しない） ---

const DAY_MS = 86400000
const WEEKDAYS = '日月火水木金土'

const toUtc = (ymd: string) =>
  Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10))

export const addDays = (ymd: string, delta: number): string =>
  new Date(toUtc(ymd) + delta * DAY_MS).toISOString().slice(0, 10)

export const weekdayIndex = (ymd: string): number => new Date(toUtc(ymd)).getUTCDay() // 0=日..6=土
export const weekdayChar = (ymd: string): string => WEEKDAYS[weekdayIndex(ymd)]

export function listDates(startDate: string, endDate: string): string[] {
  const out: string[] = []
  for (let t = toUtc(startDate); t <= toUtc(endDate); t += DAY_MS) {
    out.push(new Date(t).toISOString().slice(0, 10))
  }
  return out
}

// --- 週の範囲計算（月曜始まり。日曜起点でも直前の月曜〜その日曜を含む週） ---

export function weekMonday(ymd: string): string {
  const dow = weekdayIndex(ymd)
  const offset = dow === 0 ? -6 : 1 - dow
  return addDays(ymd, offset)
}

export function weekFetchRange(baseYmd: string): { startDate: string; endDate: string } {
  const startDate = weekMonday(baseYmd)
  return { startDate, endDate: addDays(startDate, 6) }
}

export function shiftWeek(baseYmd: string, deltaWeeks: number): string {
  return addDays(weekMonday(baseYmd), deltaWeeks * 7)
}

// 月曜〜土曜の6日間＋日曜（その週の日曜に列があるか、日曜が登校日（!dayOffs[sunday]）のときのみ7日目）
export function weekDaysToShow(
  mondayYmd: string,
  columns: Pick<HomeroomColumn, 'date'>[],
  dayOffs: Record<string, SchoolDayOff>,
): string[] {
  const monday = weekMonday(mondayYmd)
  const days = [0, 1, 2, 3, 4, 5].map(i => addDays(monday, i))
  const sunday = addDays(monday, 6)
  if (columns.some(c => c.date === sunday) || !dayOffs[sunday]) {
    days.push(sunday)
  }
  return days
}

export function formatWeekLabel(days: string[]): string {
  if (days.length === 0) return ''
  const first = days[0]
  const last = days[days.length - 1]
  const fy = +first.slice(0, 4), fm = +first.slice(5, 7), fd = +first.slice(8, 10)
  const ly = +last.slice(0, 4), lm = +last.slice(5, 7), ld = +last.slice(8, 10)
  return fy === ly
    ? `${fy}年${fm}月${fd}日〜${lm}月${ld}日`
    : `${fy}年${fm}月${fd}日〜${ly}年${lm}月${ld}日`
}

// --- 月の範囲計算（1日〜末日） ---

export interface YearMonth {
  year: number
  month: number // 1..12
}

export interface MonthDay {
  date: string
  day: number
  weekday: string
}

export function monthOf(ymd: string): YearMonth {
  return { year: +ymd.slice(0, 4), month: +ymd.slice(5, 7) }
}

export function shiftMonth(ym: YearMonth, deltaMonths: number): YearMonth {
  const total = ym.year * 12 + (ym.month - 1) + deltaMonths
  return { year: Math.floor(total / 12), month: ((total % 12) + 12) % 12 + 1 }
}

export function monthRange(ym: YearMonth): { startDate: string; endDate: string; days: MonthDay[] } {
  const lastDay = new Date(Date.UTC(ym.year, ym.month, 0)).getUTCDate()
  const ymStr = `${ym.year}-${String(ym.month).padStart(2, '0')}`
  const startDate = `${ymStr}-01`
  const endDate = `${ymStr}-${String(lastDay).padStart(2, '0')}`
  const days: MonthDay[] = Array.from({ length: lastDay }, (_, i) => {
    const day = i + 1
    const date = `${ymStr}-${String(day).padStart(2, '0')}`
    return { date, day, weekday: weekdayChar(date) }
  })
  return { startDate, endDate, days }
}

export function formatMonthLabel(ym: YearMonth): string {
  return `${ym.year}年${ym.month}月`
}

// --- 共通ヘルパー ---

// SHR(0) → 1限..7限 → 時限？(null)、同時限は列の順（Board.gs の byPeriod_ と同じ）
export const compareHomeroomColumns = (a: HomeroomColumn, b: HomeroomColumn): number =>
  (a.period === null ? 1 : 0) - (b.period === null ? 1 : 0) ||
  (a.period ?? 0) - (b.period ?? 0) ||
  a.col - b.col

const isNonBlank = (s: string | undefined | null): boolean => String(s ?? '').trim() !== ''

// Code.gs の latestSymbols_ と同じ優先順位（欠席・公欠・忌引・出停 → 遅刻・早退 → 出席）
const statusRank = (s: AttendanceStatus): number =>
  s === 'absent' || s === 'official' || s === 'mourning' || s === 'suspension'
    ? 0
    : s === 'late' || s === 'earlyLeave'
      ? 1
      : 2

// 1日1マスの代表記号。Code.gs の latestSymbols_ と完全一致させる。
// 休講の列と時限未設定（period === null）の列を除き、値の入った最も遅い時限の値（同時限重複時は優先順）。
export function dailyRepresentativeStatus(
  dayColumns: HomeroomColumn[],
  studentNumber: number,
): AttendanceStatus | null {
  const usable = dayColumns.filter(c => c.period !== null && c.state !== 'cancelled')
  const filled = usable.filter(c => {
    const st = c.cells[studentNumber]?.status
    return st !== null && st !== undefined
  })
  if (filled.length === 0) return null
  const latest = Math.max(...filled.map(c => c.period as number))
  const statuses = filled
    .filter(c => c.period === latest)
    .map(c => c.cells[studentNumber]!.status as AttendanceStatus)
  return statuses.reduce((best, s) => (statusRank(s) < statusRank(best) ? s : best))
}

// 休講を除く列に備考があるか
export function hasDayNote(dayColumns: HomeroomColumn[], studentNumber: number): boolean {
  return dayColumns.some(
    c => c.state !== 'cancelled' && isNonBlank(c.cells[studentNumber]?.note),
  )
}

// 月間のセルタップ可否: 休講を除く列に値または備考が1つ以上あるか
export function isDayCellInteractive(dayColumns: HomeroomColumn[], studentNumber: number): boolean {
  return dayColumns.some(c => {
    if (c.state === 'cancelled') return false
    const cell = c.cells[studentNumber]
    return (cell?.status !== null && cell?.status !== undefined) || isNonBlank(cell?.note)
  })
}

// 出席扱い（遅刻・早退を含む）
export const isAttendedStatus = (status: AttendanceStatus | null): boolean =>
  status === 'present' || status === 'late' || status === 'earlyLeave'

// --- 週間ビュー用データ組み立て ---

export interface WeekDayBlock {
  date: string
  dayLabel: string // 例: 12/21（月）
  columns: HomeroomColumn[] // その日の列（時限順）
  emptyOff: SchoolDayOff | null // 列が1本もない非登校日（noTerms を除く）のとき理由
  notesByStudent: Record<number, string[]> // 出席番号 → ['SHR: 風邪', '2限: 保健室']
}

export function formatShortMd(ymd: string): string {
  return `${+ymd.slice(5, 7)}/${+ymd.slice(8, 10)}（${weekdayChar(ymd)}）`
}

export function buildWeekView(
  days: string[],
  students: Student[],
  columns: HomeroomColumn[],
  dayOffs: Record<string, SchoolDayOff>,
): WeekDayBlock[] {
  return days.map(date => {
    const dayCols = columns.filter(c => c.date === date).sort(compareHomeroomColumns)
    const off = dayOffs[date]
    const emptyOff = dayCols.length === 0 && off && off.reason !== 'noTerms' ? off : null
    const notesByStudent: Record<number, string[]> = {}
    for (const s of students) {
      const notes: string[] = []
      for (const c of dayCols) {
        if (c.state === 'cancelled') continue
        const note = c.cells[s.number]?.note
        if (isNonBlank(note)) {
          notes.push(`${periodLabel(c.period)}: ${String(note).trim()}`)
        }
      }
      if (notes.length > 0) notesByStudent[s.number] = notes
    }
    return {
      date,
      dayLabel: formatShortMd(date),
      columns: dayCols,
      emptyOff,
      notesByStudent,
    }
  })
}

// --- 月間ビュー用データ組み立て・月計・日別合計・列コピー ---

export type MonthlySummaryKey = AttendanceStatus

export interface MonthlySummary {
  present: number // 遅刻・早退を含む登校日数
  absent: number
  late: number
  earlyLeave: number
  official: number
  mourning: number
  suspension: number
}

export const MONTHLY_SUMMARY_COLUMNS: { key: MonthlySummaryKey; label: string }[] = [
  { key: 'present', label: '出席' },
  { key: 'absent', label: '欠席' },
  { key: 'late', label: '遅刻' },
  { key: 'earlyLeave', label: '早退' },
  { key: 'official', label: '公欠' },
  { key: 'mourning', label: '忌引' },
  { key: 'suspension', label: '出停' },
]

export const emptyMonthlySummary = (): MonthlySummary => ({
  present: 0,
  absent: 0,
  late: 0,
  earlyLeave: 0,
  official: 0,
  mourning: 0,
  suspension: 0,
})

export function countMonthlySummary(statuses: (AttendanceStatus | null)[]): MonthlySummary {
  const s = emptyMonthlySummary()
  for (const st of statuses) {
    if (!st) continue
    if (isAttendedStatus(st)) s.present++
    if (st === 'absent') s.absent++
    if (st === 'late') s.late++
    if (st === 'earlyLeave') s.earlyLeave++
    if (st === 'official') s.official++
    if (st === 'mourning') s.mourning++
    if (st === 'suspension') s.suspension++
  }
  return s
}

export interface MonthDayCell {
  status: AttendanceStatus | null
  hasNote: boolean
  interactive: boolean
}

export interface DailyTotal {
  presentCount: number | null // 誰にも代表記号が無い日は null（空欄）
  absentCount: number | null
}

export interface MonthViewData {
  days: MonthDay[]
  hasNoTerms: boolean
  columnsByDate: Record<string, HomeroomColumn[]>
  dayOffBand: Record<string, SchoolDayOff | null> // noTerms 以外の非登校日だけ値が入る（グレー帯用）
  cellsByStudent: Record<number, Record<string, MonthDayCell>>
  summaryByStudent: Record<number, MonthlySummary>
  dailyTotals: Record<string, DailyTotal>
  classTotals: MonthlySummary
}

export function buildMonthView(
  days: MonthDay[],
  students: Student[],
  columns: HomeroomColumn[],
  dayOffs: Record<string, SchoolDayOff>,
): MonthViewData {
  const hasNoTerms = Object.values(dayOffs).some(d => d.reason === 'noTerms')
  const columnsByDate: Record<string, HomeroomColumn[]> = {}
  const dayOffBand: Record<string, SchoolDayOff | null> = {}
  for (const d of days) {
    columnsByDate[d.date] = columns.filter(c => c.date === d.date).sort(compareHomeroomColumns)
    const off = dayOffs[d.date]
    dayOffBand[d.date] = off && off.reason !== 'noTerms' ? off : null
  }

  const cellsByStudent: Record<number, Record<string, MonthDayCell>> = {}
  const summaryByStudent: Record<number, MonthlySummary> = {}
  const classTotals = emptyMonthlySummary()

  for (const s of students) {
    const rowCells: Record<string, MonthDayCell> = {}
    const statuses: (AttendanceStatus | null)[] = []
    for (const d of days) {
      const dayCols = columnsByDate[d.date]
      const status = dailyRepresentativeStatus(dayCols, s.number)
      rowCells[d.date] = {
        status,
        hasNote: hasDayNote(dayCols, s.number),
        interactive: isDayCellInteractive(dayCols, s.number),
      }
      statuses.push(status)
    }
    cellsByStudent[s.number] = rowCells
    const summary = countMonthlySummary(statuses)
    summaryByStudent[s.number] = summary
    for (const col of MONTHLY_SUMMARY_COLUMNS) {
      classTotals[col.key] += summary[col.key]
    }
  }

  const dailyTotals: Record<string, DailyTotal> = {}
  for (const d of days) {
    let anyFilled = false
    let presentCount = 0
    let absentCount = 0
    for (const s of students) {
      const st = cellsByStudent[s.number][d.date].status
      if (st === null) continue
      anyFilled = true
      if (isAttendedStatus(st)) presentCount++
      if (st === 'absent') absentCount++
    }
    dailyTotals[d.date] = anyFilled
      ? { presentCount, absentCount }
      : { presentCount: null, absentCount: null }
  }

  return {
    days,
    hasNoTerms,
    columnsByDate,
    dayOffBand,
    cellsByStudent,
    summaryByStudent,
    dailyTotals,
    classTotals,
  }
}

// 月計列のクリップボード用コピー文字列（出席番号順・1行1人・見出しなし・0 も '0'）
export function formatMonthlyCopyColumn(
  students: Student[],
  summaryByStudent: Record<number, MonthlySummary>,
  key: MonthlySummaryKey,
): string {
  return [...students]
    .sort((a, b) => a.number - b.number)
    .map(s => String(summaryByStudent[s.number]?.[key] ?? 0))
    .join('\n')
}
