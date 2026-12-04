// 備考の一覧（T47）。出席簿の records から作る。件数・一覧・セルの目印は同じ hasNote を使う。
import type { AttendanceData, Lesson } from '../types/index.ts'
import { compareLessons, lessonKey } from '../types/index.ts'

export interface NoteItem extends Lesson {
  number: number
  name: string
  note: string
}

// 消した備考（空・空白だけ）は備考として数えない
export const hasNote = (note: string | undefined): note is string => (note ?? '').trim() !== ''

// 新しい日付から。同じ日は時限順（時限未設定は最後）、同じ授業日は番号順
export function collectNotes(data: Pick<AttendanceData, 'students' | 'lessons' | 'records'>): NoteItem[] {
  const items: NoteItem[] = []
  for (const l of data.lessons) {
    for (const s of data.students) {
      const note = data.records[lessonKey(l)]?.[s.number]?.note
      if (hasNote(note)) items.push({ date: l.date, period: l.period, number: s.number, name: s.name, note })
    }
  }
  return items.sort((a, b) => (a.date === b.date ? compareLessons(a, b) : compareLessons(b, a)) || a.number - b.number)
}
