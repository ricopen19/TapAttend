// 学期ごとの集計（T15）。期間の選択・授業日の絞り込み・集計・CSV の整形（純粋関数）
import type { AttendanceData, Lesson, LessonInfo } from '../types/index.ts'
import { EXCLUDED_FROM_TOTAL, lessonKey } from '../types/index.ts'
import type { Term } from './remainingLessons.ts'

export const WHOLE_YEAR = '年度'

// 切り替えの選択肢。学期（開始日の順）と、最後に「年度」（すべての授業日）。
// 選択の状態と React の key には、名称ではなく key（学期は開始日、年度は「年度」）を使う（名称が重なる学期があっても見分けられる）
export interface PeriodOption { key: string; name: string; start: string | null; end: string | null }

export const periodOptions = (terms: Term[]): PeriodOption[] => [
  ...[...terms].sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0)).map(t => ({ key: t.start, name: t.name, start: t.start, end: t.end })),
  { key: WHOLE_YEAR, name: WHOLE_YEAR, start: null, end: null },
]

// その日を含む学期、無ければ年度。開いたとき（今日）と、期間の外の日付の授業日を作った・変えたときに選ぶもの
export const periodFor = (options: PeriodOption[], date: string) =>
  options.find(o => o.start !== null && inPeriod(date, o)) ?? options[options.length - 1]

export const inPeriod = (date: string, p: Pick<PeriodOption, 'start' | 'end'>) => p.start === null || p.end === null || (p.start <= date && date <= p.end)

// 期間（開始日〜終了日、両端を含む）の授業日だけ。年度はすべて
export const lessonsIn = <T extends Lesson>(lessons: T[], period: PeriodOption) => lessons.filter(l => inPeriod(l.date, period))

// どの学期にも入らない授業日の数
export const outsideTermCount = (lessons: Lesson[], options: PeriodOption[]) =>
  lessons.filter(l => !options.some(o => o.start !== null && inPeriod(l.date, o))).length

// 生徒1人の集計。lessons の中だけで数える（休講は入れない。公欠・忌引・出停は出席率の分母に入れない）
export function statsOf(lessons: LessonInfo[], records: AttendanceData['records'], number: number) {
  let total = 0, present = 0, absent = 0, late = 0, earlyLeave = 0, official = 0, suspensionMourning = 0
  for (const lesson of lessons) {
    if (lesson.state === 'cancelled') continue
    const rec = records[lessonKey(lesson)]?.[number]
    if (!rec?.status) continue
    if (EXCLUDED_FROM_TOTAL.includes(rec.status)) {
      if (rec.status === 'official') official++
      if (rec.status === 'mourning' || rec.status === 'suspension') suspensionMourning++
      continue
    }
    total++
    if (rec.status === 'present') present++
    if (rec.status === 'absent') absent++
    if (rec.status === 'late') late++
    if (rec.status === 'earlyLeave') earlyLeave++
  }
  const rate = total > 0 ? Math.round((present / total) * 1000) / 10 : 0
  return { total, present, absent, late, earlyLeave, official, suspensionMourning, rate }
}

// 欠課時数 = 実欠席 + (遅刻+早退)を3回で1回換算した分（切り捨て）。選んだ期間の中の数で計算する
export const absenceHours = (s: { absent: number; late: number; earlyLeave: number }) => s.absent + Math.floor((s.late + s.earlyLeave) / 3)

// CSV の値は `"` で囲み、中の `"` は `""` にする（氏名や科目名の `,` で列がずれないように）
export const csvLine = (cells: (string | number)[]) => cells.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')

// 日本時間の日付 yyyy-MM-dd（端末の時刻設定に関係なく、今日・ファイル名の日付をそろえる）
export const ymdTokyo = (now: Date) => now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' })

// CSV のファイル名
const safeFileName = (name: string) => name.replace(/[/\\:*?"<>|]/g, '_')
export const csvFileName = (className: string, periodName: string, now: Date) =>
  `attendance_${safeFileName(className)}_${safeFileName(periodName)}_${ymdTokyo(now)}.csv`
