// 授業日を追加するときの時限（T41a）。副作用のない計算のみ。
import { parseTimetable } from './remainingLessons.ts'

// その曜日（'月'〜'土'、日曜は '日'）の時間割の時限
export const periodsOn = (timetable: string, day: string): number[] =>
  parseTimetable(timetable).filter(slot => slot[0] === day).map(slot => Number(slot[1]))

// 選ばずに決められる時限。その曜日のコマが1つで、その時限の授業日がまだ無いときだけ返す
// （0個・2個以上、またはもう作ってあるときは null＝時限を選ぶ画面を出す）
export function autoPeriod(timetable: string, day: string, existing: (number | null)[]): number | null {
  const periods = periodsOn(timetable, day)
  return periods.length === 1 && !existing.includes(periods[0]) ? periods[0] : null
}
