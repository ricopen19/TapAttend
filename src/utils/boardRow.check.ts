// node src/utils/boardRow.check.ts
import { unrecordedWithShr } from './boardRow.ts'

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

console.log('boardRow: OK')
