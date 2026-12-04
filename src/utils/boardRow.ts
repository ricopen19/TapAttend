import type { BoardRowData } from '../types'

// 全校の表の未記録の欄。今日が SHR のある日なのに今日の SHR の列が無い学年組（担任がまだ学年組の画面を開いていない）は、先頭に「SHR」を足す。
// shrDay は行とは別に届くので、どちらが先に届いても合わせられるよう、表示のときに足す
export const unrecordedWithShr = (row: Pick<BoardRowData, 'unrecorded' | 'hasShr'>, shrDay: boolean) =>
  shrDay && !row.hasShr ? ['SHR', ...row.unrecorded] : row.unrecorded

export const OTHER_GRADE = 'その他'

// 学年組の名前の先頭の数字から学年を決める（1-1 → 1年）。数字で始まらない名前は「その他」
export const gradeOf = (gradeClass: string | number) => {
  const digits = /^\d+/.exec(String(gradeClass).trim())
  return digits ? `${Number(digits[0])}年` : OTHER_GRADE
}

// 学年の一覧（学年の数字の順、その他は最後）
export const gradesOf = (gradeClasses: (string | number)[]) =>
  [...new Set(gradeClasses.map(gradeOf))].sort((a, b) => (a === OTHER_GRADE ? 1 : b === OTHER_GRADE ? -1 : parseInt(a) - parseInt(b)))

export interface Subtotal {
  enrolled: number
  confirmed: number
  absent: number | null // 学年の誰にも今日の値が無いときは null（「—」と出す）
  late: number | null
  earlyLeave: number | null
}

// 学年の小計。行は学年組ごとの中身（undefined は読み込み中、null は読めなかった行）。
// 読み込み中・読めなかった行があるうちは合計が決まらないので null（「…」と出す）
export const subtotalOf = (rows: (BoardRowData | null | undefined)[]): Subtotal | null => {
  const loaded = rows.filter((r): r is BoardRowData => !!r)
  if (loaded.length < rows.length) return null
  const sum = (pick: (r: BoardRowData) => number | null | undefined) => loaded.reduce((n, r) => n + (pick(r) ?? 0), 0)
  const confirmed = sum(r => r.confirmed)
  const count = (pick: (r: BoardRowData) => number | null | undefined) => (confirmed === 0 ? null : sum(pick))
  return { enrolled: sum(r => r.enrolled), confirmed, absent: count(r => r.absent), late: count(r => r.late), earlyLeave: count(r => r.earlyLeave) }
}
