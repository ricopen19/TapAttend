// node src/utils/noteList.check.ts
import { collectNotes } from './noteList.ts'
import type { AttendanceCell, AttendanceData } from '../types/index.ts'

const eq = (actual: unknown, expected: unknown, label: string) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  }
}

const students = [1, 2, 3, 5].map(number => ({ number, name: `生徒${number}` }))
const L = (date: string, period: number | null) => ({ date, period, state: 'recorded' as const })
const cell = (note: string): AttendanceCell => ({ status: null, note })
const key = (date: string, period: number | null) => `${date}#${period ?? ''}`
const order = (items: { date: string; period: number | null; number: number }[]) => items.map(i => `${i.date.slice(5)}/${i.period ?? '?'}/${i.number}`)

const data: Pick<AttendanceData, 'students' | 'lessons' | 'records'> = {
  students,
  lessons: [L('2026-12-02', 3), L('2026-12-02', 1), L('2026-11-30', 2), L('2026-12-02', null), L('2026-12-01', 1)],
  records: {
    [key('2026-12-02', 3)]: { 5: cell('a'), 2: cell('b') },
    [key('2026-12-02', 1)]: { 3: cell('c') },
    [key('2026-11-30', 2)]: { 1: cell('d') },
    [key('2026-12-02', null)]: { 1: cell('e') },
    [key('2026-12-01', 1)]: { 1: cell(''), 2: cell('  '), 3: cell('\n') }, // 消した備考
  },
}

eq(order(collectNotes(data)), ['12-02/1/3', '12-02/3/2', '12-02/3/5', '12-02/?/1', '11-30/2/1'], '新しい日付順、同じ日は時限順（未設定は最後）、同じ授業日は番号順')
eq(collectNotes(data).length, 5, '空の備考は件数に入らない')
eq(collectNotes({ ...data, records: {} }), [], '備考がなければ空')
eq(collectNotes({ ...data, students: students.filter(s => s.number !== 5) }).length, 4, '名簿にいない生徒の備考は出さない')
console.log('noteList: OK')
