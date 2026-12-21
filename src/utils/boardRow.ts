import type { BoardDayStatus, BoardGroupRef, BoardRowData } from '../types'
import type { SchoolDayOff } from './remainingLessons'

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

export interface BoardLoadPlan {
  allOff: SchoolDayOff | null
  groupsToLoad: BoardGroupRef[] // getBoardRow を呼ぶ対象（非登校の学年は含めない）
  offByGrade: Record<string, SchoolDayOff> // 非登校の学年だけ入る
  shrDayByGrade: Record<string, boolean> // 学年 → 今日が SHR 対象日か
}

// 今日の出欠の初回取得結果から、全校休業か／getBoardRow を呼ぶ学年組／各学年が SHR 対象日かを決める（T61）
export function planBoardLoad(groups: BoardGroupRef[], dayStatus: BoardDayStatus): BoardLoadPlan {
  const grades = gradesOf(groups.map(g => g.gradeClass))
  const offByGrade: Record<string, SchoolDayOff> = {}
  const shrDayByGrade: Record<string, boolean> = {}
  if (dayStatus.allOff) {
    for (const grade of grades) {
      offByGrade[grade] = dayStatus.byGrade[grade] ?? dayStatus.allOff
      shrDayByGrade[grade] = false
    }
    return { allOff: dayStatus.allOff, groupsToLoad: [], offByGrade, shrDayByGrade }
  }
  for (const grade of grades) {
    const off = dayStatus.byGrade[grade] ?? null
    if (off) {
      offByGrade[grade] = off
      shrDayByGrade[grade] = false
    } else {
      shrDayByGrade[grade] = true
    }
  }
  // allOff が未設定でも全登録学年が非登校なら全校休業として扱う
  if (grades.length > 0 && grades.every(g => offByGrade[g])) {
    const offs = grades.map(g => offByGrade[g])
    const allOff: SchoolDayOff = offs.some(o => o.reason === 'noTerms')
      ? { reason: 'noTerms', label: '学期が未登録' }
      : {
          reason: offs.every(o => o.reason === offs[0].reason) ? offs[0].reason : 'closure',
          label: [...new Set(offs.map(o => o.label))].join('・'),
        }
    return { allOff, groupsToLoad: [], offByGrade, shrDayByGrade }
  }
  return {
    allOff: null,
    groupsToLoad: groups.filter(g => !offByGrade[gradeOf(g.gradeClass)]),
    offByGrade,
    shrDayByGrade,
  }
}

export function boardAllOffMessage(off: SchoolDayOff): string {
  if (off.reason === 'noTerms') return '学期が未登録です（司令塔の「学期」タブを設定してください）'
  return `本日は休業日です（${off.label}）`
}
