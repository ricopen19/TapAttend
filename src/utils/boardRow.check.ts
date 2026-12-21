// node src/utils/boardRow.check.ts
import { boardAllOffMessage, gradeOf, gradesOf, planBoardLoad, subtotalOf, unrecordedWithShr } from './boardRow.ts'
import type { BoardGroupRef, BoardRowData } from '../types/index.ts'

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

// --- 全校/学年別休業の読み込み計画（T61） ---
{
  const g = (groupSsId: string, gradeClass: string): BoardGroupRef => ({ groupSsId, gradeClass, teachers: {} })
  const allGroups = [g('g11', '1-1'), g('g21', '2-1'), g('g31', '3-1')]

  // 全校休業（学期タブ空・学期の外・日曜・祝日）
  for (const off of [
    { reason: 'noTerms' as const, label: '学期が未登録' },
    { reason: 'outOfTerm' as const, label: '学期の外' },
    { reason: 'sunday' as const, label: '日曜日' },
    { reason: 'holiday' as const, label: '祝日 建国記念の日' },
  ]) {
    const plan = planBoardLoad(allGroups, { allOff: off, byGrade: { '1年': off, '2年': off, '3年': off } })
    eq(plan.allOff, off, `全校休業 (${off.reason}): allOff が返る`)
    eq(plan.groupsToLoad, [], `全校休業 (${off.reason}): getBoardRow 対象は空`)
    eq(plan.shrDayByGrade, { '1年': false, '2年': false, '3年': false }, `全校休業 (${off.reason}): SHR 対象日なし`)
  }
  eq(boardAllOffMessage({ reason: 'noTerms', label: '学期が未登録' }), '学期が未登録です（司令塔の「学期」タブを設定してください）', '学期タブ空メッセージ')
  eq(boardAllOffMessage({ reason: 'sunday', label: '日曜日' }), '本日は休業日です（日曜日）', '日曜メッセージ')

  // 登録学年が1・2年のみで、それぞれ別の休業期間 → 全校休業で「・」つなぎ
  {
    const groups12 = [g('g11', '1-1'), g('g21', '2-1')]
    const plan = planBoardLoad(groups12, {
      allOff: null,
      byGrade: { '1年': { reason: 'closure', label: '振替休日' }, '2年': { reason: 'closure', label: '家庭学習日' } },
    })
    eq(plan.allOff, { reason: 'closure', label: '振替休日・家庭学習日' }, '1・2年が別々の休業期間 → 全校休業で「・」つなぎ')
    eq(plan.groupsToLoad, [], '1・2年が別々の休業期間 → getBoardRow 対象は空')
    eq(boardAllOffMessage(plan.allOff!), '本日は休業日です（振替休日・家庭学習日）', '複数理由のメッセージ')
  }

  // 一部学年のみ休業（3年のみ家庭学習日）
  {
    const plan = planBoardLoad(allGroups, {
      allOff: null,
      byGrade: { '1年': null, '2年': null, '3年': { reason: 'closure', label: '家庭学習日' } },
    })
    eq(plan.allOff, null, '3年のみ休業: 全校休業ではない')
    eq(plan.groupsToLoad.map(x => x.gradeClass), ['1-1', '2-1'], '3年のみ休業: 1・2年だけ読み込み対象')
    eq(plan.offByGrade, { '3年': { reason: 'closure', label: '家庭学習日' } }, '3年のみ休業: offByGrade に3年だけ')
    eq(plan.shrDayByGrade, { '1年': true, '2年': true, '3年': false }, '3年のみ休業: 3年は SHR 対象外')
  }

  // 祝日に2年のみ行事 → 2年だけ読み込み対象・SHR 対象
  {
    const plan = planBoardLoad(allGroups, {
      allOff: null,
      byGrade: { '1年': { reason: 'holiday', label: '祝日 文化の日' }, '2年': null, '3年': { reason: 'holiday', label: '祝日 文化の日' } },
    })
    eq(plan.allOff, null, '祝日に2年行事: 全校休業ではない')
    eq(plan.groupsToLoad.map(x => x.gradeClass), ['2-1'], '祝日に2年行事: 2年だけ読み込み対象')
    eq(plan.shrDayByGrade, { '1年': false, '2年': true, '3年': false }, '祝日に2年行事: 2年だけ SHR 対象')
  }
}

console.log('boardRow: OK')
