// node scripts/groupSheet.check.mjs
// Code.gs の純粋関数（時限の割り当て・引き継ぎ）を、GAS の API なしで読み込んで検査する。
import fs from 'node:fs'
import vm from 'node:vm'

const src = fs.readFileSync(new URL('../gas/Code.gs', import.meta.url), 'utf8')
const { assignPeriod_, inheritedAbsentRows_, lessonKey_, cellStatus_ } = vm.runInNewContext(
  src + '\n;({ assignPeriod_, inheritedAbsentRows_, lessonKey_, cellStatus_ })',
)

const eq = (actual, expected, label) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  }
}

// --- 移行の時限の割り当て（2026-12-07 は月曜、12-08 は火曜） ---
eq(assignPeriod_('月1,水3', '2026-12-07'), 1, 'コマが1つ（月）')
eq(assignPeriod_('月1,水3', '2026-12-09'), 3, 'コマが1つ（水）')
eq(assignPeriod_('月1,月2', '2026-12-07'), null, '同じ曜日に2コマ')
eq(assignPeriod_('月1', '2026-12-08'), null, '時間割にない曜日（補講）')
eq(assignPeriod_('', '2026-12-07'), null, '時間割が空')
eq(assignPeriod_('月1,月1', '2026-12-07'), 1, '同じコマの重複は1つ')
eq(assignPeriod_('土2', '2026-12-12'), 2, '土曜')

// --- 引き継ぎ ---
const col = (date, period, values) => ({ date, period, values })
const D = '2026-12-07'
const P = '○', A = '／'
// 1限（数学）で3番（行2）が欠席 → 2限は3番だけ欠席
eq(inheritedAbsentRows_([col(D, 1, [P, P, A, P])], D, 2), [2], '1限の欠席を2限へ')
// 1限で3番欠席、2限で出席に上書き済み、3限を作る → 直前の2限を見るので引き継がない
eq(inheritedAbsentRows_([col(D, 1, [P, P, A, P]), col(D, 2, [P, P, P, P])], D, 3), [], '直前の2限を見る')
// 同じ日の時限未設定の列は元にしない
eq(inheritedAbsentRows_([col(D, null, [P, P, A, P])], D, 2), [], '時限未設定は元にしない')
// 別の日の欠席は引き継がない
eq(inheritedAbsentRows_([col('2026-12-04', 1, [P, P, A, P])], D, 2), [], '別の日')
// 後の時限・同じ時限は元にしない
eq(inheritedAbsentRows_([col(D, 3, [A, A, A, A]), col(D, 2, [A, A, A, A])], D, 2), [], '同じ・後の時限')
// 遅刻・公欠などは引き継がない（欠席だけ）
eq(inheritedAbsentRows_([col(D, 1, ['遅', '公', A, '忌'])], D, 2), [2], '欠席だけ')
// 同じ時限に複数列（別クラス）: どれか1本で欠席なら欠席
eq(inheritedAbsentRows_([col(D, 1, [A, P, P, P]), col(D, 1, [P, P, A, P])], D, 2), [0, 2], '同じ時限の複数列')
// 前の時限のうち最も遅い時限だけを見る（1限の欠席は、2限があれば見ない）
eq(inheritedAbsentRows_([col(D, 1, [A, P, P, P]), col(D, 2, [P, A, P, P])], D, 4), [1], '最も遅い時限')

// --- 空のセルは未記録（出席にしない） ---
eq(cellStatus_(''), null, '空のセルは未記録')
eq(cellStatus_('○'), 'present', '○ は出席')
eq(cellStatus_('／'), 'absent', '／ は欠席')

eq(lessonKey_('2026-12-07', 2), '2026-12-07#2', 'キー')
eq(lessonKey_('2026-12-07', null), '2026-12-07#', 'キー（時限未設定）')
console.log('groupSheet: OK')
