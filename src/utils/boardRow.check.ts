// node src/utils/boardRow.check.ts
import { gradeOf, gradesOf, subtotalOf, unrecordedWithShr } from './boardRow.ts'
import type { BoardRowData } from '../types/index.ts'

const eq = (actual: unknown, expected: unknown, label: string) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  }
}

const row = (hasShr: boolean, unrecorded: string[] = []) => ({ hasShr, unrecorded })
eq(unrecordedWithShr(row(false), true), ['SHR'], 'SHR の列が無い学年組で、SHR のある日 → 未記録に SHR')
eq(unrecordedWithShr(row(false, ['2限 英語（田中）']), true), ['SHR', '2限 英語（田中）'], 'SHR は先頭')
eq(unrecordedWithShr(row(false, ['2限 英語']), false), ['2限 英語'], 'SHR のある日でない（学期の外・祝日・休業期間・日曜、予定が読めなかった）→ 出さない')
eq(unrecordedWithShr(row(true), true), [], 'SHR の列がある学年組には足さない（未記録なら行の unrecorded に入っている）')
eq(unrecordedWithShr(row(true, ['SHR']), true), ['SHR'], 'SHR の列が未記録なら1回だけ')

// 学年と小計（T51）
eq(gradesOf(['2-1', '1-1', '1-2']), ['1年', '2年'], '1-1・1-2・2-1 → 1年と2年に分かれる')
eq(gradesOf(['2-1', 'A組', '10-1', '1-1']), ['1年', '2年', '10年', 'その他'], '学年は数字の順、その他は最後')
eq([gradeOf('1-1'), gradeOf(12), gradeOf('専攻科'), gradeOf('')], ['1年', '12年', 'その他', 'その他'], '数字で始まらない学年組名は その他')

const data = (enrolled: number, confirmed: number, absent: number | null, late: number | null, earlyLeave: number | null): BoardRowData =>
  ({ enrolled, confirmed, absent, late, earlyLeave, absentees: [], unrecorded: [], hasShr: true, noteCount: 0 })
eq(subtotalOf([data(30, 28, 2, 1, 0), data(31, 31, 1, 0, 1)]), { enrolled: 61, confirmed: 59, absent: 3, late: 1, earlyLeave: 1 }, '1年の小計は1-1と1-2の合計')
eq(subtotalOf([data(30, 28, 2, 1, 0), undefined]), null, '読み込み中の行がある → 決まらない（…）')
eq(subtotalOf([data(30, 28, 2, 1, 0), null]), null, '読めなかった行がある → 決まらない（…）')
eq(subtotalOf([data(30, 0, null, null, null), data(31, 0, null, null, null)]), { enrolled: 61, confirmed: 0, absent: null, late: null, earlyLeave: null }, '誰にも値が無い → 欠席・遅刻・早退は null（—）')
eq(subtotalOf([data(30, 0, null, null, null), data(31, 5, 1, 0, 0)]), { enrolled: 61, confirmed: 5, absent: 1, late: 0, earlyLeave: 0 }, '片方だけ値がある → 合計（値の無い行は 0 として足す）')

console.log('boardRow: OK')
