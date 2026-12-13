// node scripts/groupSheet.check.mjs
// Code.gs・Board.gs の純粋関数（引き継ぎ・授業日の自動作成・今日の出欠・SHR）を、GAS の API なしで読み込んで検査する。
import fs from 'node:fs'
import vm from 'node:vm'

// GAS は同じプロジェクトの .gs を1つの名前空間で、clasp では名前順に実行する（Board.gs が Code.gs より先、Teachers.gs が後）。
// 一方のトップレベルが他方の定義を読む誤りを見つけるため、すべての読み込み順で評価する（上のトップレベルの実行が通ること）
for (const order of [
  ['Board.gs', 'Code.gs', 'Teachers.gs'],
  ['Board.gs', 'Teachers.gs', 'Code.gs'],
  ['Code.gs', 'Board.gs', 'Teachers.gs'],
  ['Code.gs', 'Teachers.gs', 'Board.gs'],
  ['Teachers.gs', 'Board.gs', 'Code.gs'],
  ['Teachers.gs', 'Code.gs', 'Board.gs'],
]) {
  vm.runInNewContext(order.map(f => fs.readFileSync(new URL(`../gas/${f}`, import.meta.url), 'utf8')).join('\n'))
}
const src = ['Board.gs', 'Code.gs', 'Teachers.gs'].map(f => fs.readFileSync(new URL(`../gas/${f}`, import.meta.url), 'utf8')).join('\n')
const { inheritedRows_, lessonsToCreate_, backfillRange_, lessonsNotYetOnSheet_, lessonKey_, cellStatus_, lessonState_, shrToCreate_, summarizeToday_, readGroupSheet_, inheritedByNumber_, inheritedSymbolOf_, unrecordedLessons_, todayRuns_, readTodaySheet_, boardGroups_, lookupTeacher_, planTeacherWrite_ } = vm.runInNewContext(
  src + '\n;({ inheritedRows_, lessonsToCreate_, backfillRange_, lessonsNotYetOnSheet_, lessonKey_, cellStatus_, lessonState_, shrToCreate_, summarizeToday_, readGroupSheet_, inheritedByNumber_, inheritedSymbolOf_, unrecordedLessons_, todayRuns_, readTodaySheet_, boardGroups_, lookupTeacher_, planTeacherWrite_ })',
)
const { lessonsToCreate } = await import('../src/utils/remainingLessons.ts')

const eq = (actual, expected, label) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  }
}

// --- 引き継ぎ ---
// 行の添字だけ見る（値は下の「引き継ぎの値」で検査する）
const inheritedAbsentRows_ = (columns, date, period) => inheritedRows_(columns, date, period).map(x => x.row)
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
// 遅刻・早退は引き継がない。欠席・公欠・忌引・出停は引き継ぐ
eq(inheritedAbsentRows_([col(D, 1, ['遅', '公', A, '忌', '停', '早', P])], D, 2), [1, 2, 3, 4], '遅刻・早退・出席は引き継がない')
eq(inheritedRows_([col(D, 1, ['遅', '公', A, '忌', '停'])], D, 2), [{ row: 1, symbol: '公' }, { row: 2, symbol: A }, { row: 3, symbol: '忌' }, { row: 4, symbol: '停' }], '引き継ぐ値はそのまま')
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
// 未記録の列も、先生が値を入れたセルは引き継ぐ（1限の先生が記録を押す前でも、2限の3番は欠席）。休講の列と全セル空の列は元にしない
{
  const c = (period, values, state) => ({ date: D, period, values, state })
  eq(inheritedAbsentRows_([c(1, [P, P, A, P], 'unrecorded')], D, 2), [2], '未記録の列の欠席も引き継ぐ')
  eq(inheritedAbsentRows_([c(1, [P, P, A, P], 'recorded'), c(2, ['', '', '', ''], 'unrecorded')], D, 3), [2], '全セル空の未記録の列は飛ばし、さらに前の欠席を見る')
  eq(inheritedAbsentRows_([c(1, [P, P, A, P], 'cancelled')], D, 2), [], '休講の列は元にしない')
  eq(inheritedAbsentRows_([c(1, [P, P, A, P], 'recorded'), c(2, [A, '', '', ''], 'cancelled')], D, 3), [2], '休講の列を飛ばして前の列を見る')
}
// 生徒ごとに、値が入っている最も遅い時限を見る（レビューの例: 1限の5番が欠席、2限は2番だけ入力済み → 3限で5番は欠席、2番は出席のまま）
{
  const c = (period, values, state) => ({ date: D, period, values, state })
  eq(inheritedAbsentRows_([c(1, [P, P, P, P, A], 'recorded'), c(2, ['', P, '', '', ''], 'unrecorded')], D, 3), [4], '2限で空の生徒は1限の欠席を引き継ぐ')
  eq(inheritedAbsentRows_([c(1, [A, A, P, P, P], 'recorded'), c(2, ['', P, '', '', ''], 'unrecorded')], D, 3), [0], '2限で値のある生徒は2限を見る（1番は引き継ぐ、2番は出席）')
}
eq(['', '未記録', '休講', '休講:未記録', '不明'].map(lessonState_), ['recorded', 'unrecorded', 'cancelled', 'cancelled', 'recorded'], '状態の読み取り')

// --- 授業日の自動作成（2026-12-07 は月曜） ---
const TERMS = [{ name: '2学期', start: '2026-09-01', end: '2026-12-25' }]
const sched = (over = {}) => ({ exams: [], closures: [], holidays: [], terms: TERMS, ...over })
const L = (date, period) => ({ date, period })
const make = (tt, grade, from, to, s) => lessonsToCreate_(tt, grade, from, to, s)
eq(make('月1,水3', 1, '2026-12-08', '2026-12-09', sched()), [L('2026-12-09', 3)], '前回が月曜・今日が水曜: 水3だけ（火曜はコマ無し）')
eq(make('月1,水3', 1, '2026-12-09', '2026-12-09', sched()), [L('2026-12-09', 3)], '初めて開くクラス: 今日の分だけ')
eq(make('月1,月2', 1, '2026-12-07', '2026-12-07', sched()), [L('2026-12-07', 1), L('2026-12-07', 2)], '同じ日に2コマ')
eq(make('月1', 1, '2026-12-07', '2026-12-21', sched({ holidays: [{ date: '2026-12-14', name: '祝日' }] })), [L('2026-12-07', 1), L('2026-12-21', 1)], '祝日の月曜は作らない')
eq(make('土1', 1, '2026-12-12', '2026-12-19', sched({ closures: [{ name: '休', start: '2026-12-12', end: '2026-12-12' }] })), [L('2026-12-19', 1)], '休業期間の土曜は作らない')
eq(make('月1', 1, '2026-12-28', '2027-01-04', sched()), [], '学期の外（冬休み）は作らない')
eq(make('月1', 1, '2026-12-07', '2026-12-14', sched({ terms: [] })), [], '学期が空なら作らない')
eq(make('日1', 1, '2026-12-06', '2026-12-06', sched()), [], '日曜は作らない')
eq(make('', 1, '2026-12-07', '2026-12-14', sched()), [], '時間割が空')
{
  const exams = [{ name: '期末', start: '2026-12-07', end: '2026-12-09', grades: [1] }]
  eq(make('月1,水3,金5', 1, '2026-12-07', '2026-12-11', sched({ exams })), [L('2026-12-11', 5)], '1年が対象の試験期間（初日〜最終日）は作らない')
  eq(make('月1,水3,金5', 3, '2026-12-07', '2026-12-11', sched({ exams })), [L('2026-12-07', 1), L('2026-12-09', 3), L('2026-12-11', 5)], '対象外の学年は作る')
  const oneDay = [{ name: '小テスト', start: '2026-12-07', end: '2026-12-07', grades: [1] }] // 最終日が空の試験はサーバが初日にそろえる
  eq(make('月1,月2', 1, '2026-12-07', '2026-12-08', sched({ exams: oneDay })), [], '最終日が空の試験は初日だけ作らない')
  eq(make('月1,水3', 1, '2026-12-07', '2026-12-09', sched({ exams: oneDay })), [L('2026-12-09', 3)], '最終日が空の試験: 翌日以降は作る')
}

// GAS 側とクライアント側（remainingLessons.ts）で、同じ入力から同じ日付・時限の一覧になる
{
  const s = {
    exams: [{ name: '期末', start: '2026-12-14', end: '2026-12-16', grades: [1, 2] }, { name: '小', start: '2026-12-02', end: '2026-12-02', grades: [3] }],
    closures: [{ name: '休', start: '2026-12-19', end: '2026-12-19' }, { name: '冬', start: '2026-12-24', end: '2027-01-07' }],
    holidays: [{ date: '2026-12-10', name: '祝' }, { date: '2026-12-23', name: '祝2' }],
    terms: [{ name: 'a', start: '2026-10-01', end: '2026-12-22' }, { name: 'b', start: '2026-12-23', end: '2027-03-20' }],
  }
  for (const tt of ['月1,水3', '月1,月2,火2,木4,金7,土1', '土1,日3', '', '水3,水3'])
    for (const grade of [1, 2, 3])
      for (const [from, to] of [['2026-11-30', '2027-01-10'], ['2026-12-07', '2026-12-07'], ['2026-12-12', '2026-12-26'], ['2026-12-08', '2026-12-07']])
        eq(make(tt, grade, from, to, s), lessonsToCreate(tt, grade, from, to, s), `GAS とクライアントの一致 ${tt} ${grade}年 ${from}〜${to}`)
}
// --- これまでの授業日を補う（T49）。2026-09-02 は水曜、09-07 は月曜 ---
{
  const T1 = { name: '2学期', start: '2026-09-01', end: '2026-12-24' }
  // existing: 列のある日付の配列（状態はばらばらにする）。判定は自動作成と同じ lessonsToCreate_ で、既にある日を除く
  const none = []
  const STATES = ['recorded', 'unrecorded', 'cancelled']
  const run = (tt, today, terms, existing = none, over = {}) => {
    const range = backfillRange_(terms, today)
    if (!range) return null
    const columns = existing.map((date, i) => ({ classId: 'c1', date, period: i % 2 === 0 ? null : 1, state: STATES[i % 3] }))
    return lessonsNotYetOnSheet_(lessonsToCreate_(tt, 1, range.from, range.to, sched({ terms, ...over })), columns, 'c1')
  }
  const all = run('月1,水3', '2026-12-03', [T1])
  eq(all.length, 27, '9/1〜12/3 の月1（13回）と水3（14回）が全部出る')
  eq([all[0], all[1], all.at(-1)], [L('2026-09-02', 3), L('2026-09-07', 1), L('2026-12-02', 3)], '日付順で、今日（12/3）までで終わる')
  eq(run('月1,水3', '2026-12-03', [T1], ['2026-10-05']).length, 26, '時限未設定の列がある日（月曜 10/5）は出ない')
  eq(run('月1,水3', '2026-12-03', [T1], ['2026-10-07']).some(l => l.date === '2026-10-07'), false, '休講の列がある日は出ない')
  {
    const l = run('月1,月2', '2026-12-03', [T1], ['2026-10-12'])
    eq(l.some(x => x.date === '2026-10-12'), false, '1限の列だけある日は2限も作らない')
    eq(l.some(x => x.date === '2026-10-05' && x.period === 2), true, '列の無い日は両方出る')
  }
  eq(run('月1,水3', '2026-12-03', [T1], none, { holidays: [{ date: '2026-09-21', name: '祝' }], closures: [{ name: '休', start: '2026-10-05', end: '2026-10-09' }],
    exams: [{ name: '中間', start: '2026-11-02', end: '2026-11-06', grades: [1] }] }).length, 22, '祝日（9/21月）・休業期間（10/5月・10/7水）・試験期間（11/2月・11/4水）の5つを除く')
  // 休講・未記録・時限未設定のどの列がある日も除く。他のクラスの列は数えない
  {
    const cols = [
      { classId: 'c1', date: '2026-10-05', period: null, state: 'recorded' },
      { classId: 'c1', date: '2026-10-07', period: 3, state: 'cancelled' },
      { classId: 'c1', date: '2026-10-12', period: 1, state: 'unrecorded' },
      { classId: 'c2', date: '2026-10-14', period: 3, state: 'recorded' },
    ]
    const cand = ['2026-10-05', '2026-10-07', '2026-10-12', '2026-10-14'].map(date => L(date, 1))
    eq(lessonsNotYetOnSheet_(cand, cols, 'c1'), [L('2026-10-14', 1)], '既にある日（時限未設定・休講・未記録）を除き、他のクラスの列は数えない')
  }
  eq(backfillRange_([T1], '2026-12-28'), { term: T1, from: '2026-09-01', to: '2026-12-24' }, '今日が学期の外なら直前の学期の全体')
  eq(backfillRange_([T1, { name: '3学期', start: '2027-01-08', end: '2027-03-24' }], '2026-12-28').term.name, '2学期', '複数の学期: 今日より前で最後に終わった学期')
  eq(backfillRange_([T1], '2026-08-01'), null, '最初の学期より前は範囲なし')
  eq(backfillRange_([], '2026-12-03'), null, '学期が1つも無い')
  eq(run('', '2026-12-03', [T1]), [], '時間割が空なら0コマ')
}

// --- 今日の出欠と SHR（T42）。2026-12-07 は月曜 ---
{
  const shr = values => ({ date: D, period: 0, classId: 'SHR', state: 'unrecorded', values })
  const lesson = (period, values, state = 'recorded') => ({ date: D, period, classId: 'c1', state, values })
  // 引き継ぎで決まる各生徒の初期値（行 0〜5 = 出席番号 1〜6）。引き継ぎが無ければ出席
  const students = [0, 1, 2, 3, 4, 5].map(index => ({ number: index + 1, name: `生徒${index + 1}`, index }))
  const initial = (columns, period) => students.map(s => inheritedSymbolOf_(inheritedRows_(columns, D, period), s.index))
  const row5 = symbol => ['', '', '', '', symbol, '']
  eq(initial([shr(row5(A))], 1), [P, P, P, P, A, P], 'SHR で5番が欠席 → 1限の5番は欠席、ほかは出席')
  eq(initial([shr(['', '', '忌', '', '', ''])], 1), [P, P, '忌', P, P, P], 'SHR で3番が忌引 → 3番は忌引')
  eq(initial([shr(['', '', '', '遅', '', ''])], 1), [P, P, P, P, P, P], 'SHR で4番が遅刻 → 4番は出席（遅刻は引き継がない）')
  eq(initial([shr(row5(A)), lesson(1, row5('遅'))], 2), [P, P, P, P, P, P], 'SHR 欠席 → 1限で遅刻に上書き → 2限は出席')
  eq(inheritedByNumber_(inheritedRows_([shr(['', '公', '', '', A, ''])], D, 1), students), { 2: 'official', 5: 'absent' }, 'クライアントへは 出席番号 → 状態')
  eq(inheritedRows_([shr(row5(A))], D, 0), [], 'SHR（時限0）より前の列は無い')

  // 同じ時限に複数列あるとき: 引き継ぐ値 > 遅刻・早退 > 出席。列の並び順に関係しない
  {
    const one = [{ number: 1, name: 'あ', index: 0 }]
    const both = (a, b) => [[lesson(1, [a]), lesson(1, [b])], [lesson(1, [b]), lesson(1, [a])]]
    eq(both(A, P).map(c => summarizeToday_(c, one).absent), [1, 1], '欠席 > 出席')
    eq(both(A, '遅').map(c => summarizeToday_(c, one).absent), [1, 1], '欠席 > 遅刻')
    eq(both('遅', P).map(c => summarizeToday_(c, one).late), [1, 1], '遅刻 > 出席')
    eq(both('早', P).map(c => summarizeToday_(c, one).earlyLeave), [1, 1], '早退 > 出席')
    eq(both('公', '早').map(c => inheritedRows_(c, D, 2)), [[{ row: 0, symbol: '公' }], [{ row: 0, symbol: '公' }]], '公欠 > 早退（引き継ぐ値が優先）')
  }

  const sum = (columns, ss = students) => summarizeToday_(columns, ss)
  const who = ss => ss.map(s => s.number)
  {
    const r = sum([shr(row5(A)), lesson(1, row5('遅'))])
    eq([r.enrolled, r.absent, r.late, r.earlyLeave, who(r.absentees)], [6, 0, 1, 0, []], '今日の状態: SHR 欠席、1限 遅刻 → 遅刻')
  }
  {
    const r = sum([shr(row5('')), lesson(1, row5(P)), lesson(2, row5('早')), lesson(3, row5(A), 'cancelled')])
    eq([r.absent, r.late, r.earlyLeave], [0, 0, 1], '今日の状態: SHR 空、1限 出席、2限 早退、3限 休講で欠席 → 早退（休講は除く）')
  }
  {
    const r = sum([shr(row5('')), lesson(1, row5(''))])
    eq([r.enrolled, r.confirmed, r.absent, r.late, r.earlyLeave, r.absentees], [6, 0, null, null, null, []], '今日の状態: どの列にも値なし → 数えない（在籍には数える。欠席・遅刻・早退は値なしの印 null）')
  }
  {
    const r = sum([shr(['', '', '公', '忌', '停', A]), lesson(1, ['', '', '', '', '', ''])])
    eq([r.absent, who(r.absentees)], [1, [6]], '欠席に公欠・忌引・出停を含めない')
  }
  eq(sum([shr(row5(A))], [{ number: 5, name: '五', index: 4 }]).absentees, [{ number: 5, name: '五' }], '欠席者は番号と氏名')

  // 確認済み・未記録（T50）
  {
    const twelve = Array.from({ length: 12 }, (_, index) => ({ number: index + 1, name: `生徒${index + 1}`, index }))
    const blank = Array(12).fill('')
    const col12 = (period, state, values, subject = '数学', classId = 'c1') => ({ date: D, period, subject, classId, state, values })
    const T = { c1: '田中' }
    const view = columns => ({ ...summarizeToday_(columns, twelve), unrecorded: unrecordedLessons_(columns, T) })
    let r = view([col12(0, 'unrecorded', blank, 'SHR', 'SHR')])
    eq([r.confirmed, r.absent, r.late, r.earlyLeave, r.unrecorded], [0, null, null, null, ['SHR']], 'SHR が未記録で値なし → 確認済み 0、値なしの印、未記録に SHR')
    r = view([col12(0, 'recorded', blank.map((_, i) => (i === 4 ? A : P)), 'SHR', 'SHR'), col12(2, 'unrecorded', blank, '英語')])
    eq([r.confirmed, r.absent, r.unrecorded], [12, 1, ['2限 英語（田中）']], 'SHR 記録済みで5番欠席、2限が未記録で値なし → 確認済み 12/12、欠席1、未記録に 2限 英語（担当）')
    eq(unrecordedLessons_([col12(2, 'unrecorded', blank, '英語', 'c9')], T), ['2限 英語'], '担当教員が無ければ科目だけ')
    r = view([col12(1, 'unrecorded', blank.map((_, i) => (i === 11 ? '遅' : '')))])
    eq([r.confirmed, r.late, r.unrecorded], [1, 1, ['1限 数学（田中）']], '未記録の列でも値の入った12番は確認済み、遅刻1')
    r = view([col12(1, 'cancelled', blank.map(() => A))])
    eq([r.confirmed, r.absent, r.unrecorded], [0, null, []], '休講だけ → 未記録に出ない、確認済み 0')
    eq(unrecordedLessons_([col12(null, 'unrecorded', blank, '国語'), col12(3, 'unrecorded', blank, '理科'), col12(0, 'unrecorded', blank, 'SHR', 'SHR')], T), ['SHR', '3限 理科（田中）', '時限？ 国語（田中）'], '未記録は時限順（SHR が先、時限未設定は最後）')
  }

  // 今日の列だけ読む。離れた位置の列も、隣り合う列も読む
  eq(todayRuns_(['d1', D, D, 'd2', 'd3', D], D), [[4, 5], [8]], '今日の列を隣り合うものごとに')
  eq(todayRuns_([], D), [], '列が無い')
  {
    // 3列目(SHR)・4列目(1限)・9列目(5限) が今日。ほかは別の日
    const header = ['日付', '', D, D, '2026-12-04', '2026-12-04', '2026-12-04', '2026-12-04', D]
    const g = [
      header,
      ['時限', '', 'SHR', '1', '1', '2', '3', '4', '5'],
      ['科目', '', 'SHR', '数学', '数学', '数学', '数学', '数学', '理科'],
      ['クラスID', '', 'SHR', 'c1', 'c1', 'c1', 'c1', 'c1', 'c2'],
      ['状態', '', '未記録', '', '', '', '', '', '未記録'],
      [1, 'あ', A, P, P, P, P, P, ''],
      [2, 'い', '', '', P, P, P, P, '遅'],
    ]
    const asked = []
    const fake = {
      getLastColumn: () => 9,
      getLastRow: () => g.length,
      getRange: (r, c, nr, nc) => {
        asked.push([r, c, nr, nc])
        const cut = grid => grid.slice(r - 1, r - 1 + nr).map(row => row.slice(c - 1, c - 1 + nc))
        return { getValues: () => cut(g), getNotes: () => cut(g).map(row => row.map(() => '')) }
      },
    }
    const read = readTodaySheet_(fake, D)
    eq(read.columns.map(c => [c.col, c.period, c.classId, c.state, c.values]), [[3, 0, 'SHR', 'unrecorded', ['／', '']], [4, 1, 'c1', 'recorded', ['○', '']], [9, 5, 'c2', 'unrecorded', ['', '遅']]], '離れた位置の今日の列を2か所とも読む')
    eq(read.students, [{ number: 1, name: 'あ', index: 0 }, { number: 2, name: 'い', index: 1 }], '生徒は A・B 列から')
    eq(asked.some(([r, c, nr, nc]) => r === 1 && c === 1 && nc >= 9 && nr > 1), false, '出席簿をまるごとは読まない')
    eq(asked.some(([, c, nr, nc]) => nr > 1 && c > 2 && c <= 8 && 5 <= c + nc - 1), false, '別の日の列（5〜8列目）の中身は読まない（見出しの日付の行だけ全列を見る）')
  }
  eq(boardGroups_([{ id: 'g2:a', gradeClass: 12, teacher: 'x' }, { id: 'g1:a', gradeClass: '1-2', teacher: 'y' }, { id: 'g1:b', gradeClass: '1-2', teacher: '' }]), [
    { groupSsId: 'g1', gradeClass: '1-2', teachers: { 'g1:a': 'y', 'g1:b': '' } },
    { groupSsId: 'g2', gradeClass: 12, teachers: { 'g2:a': 'x' } },
  ], '学年組を1行ずつ（数値の学年組でも落ちない）、担当教員をクラスIDで引く')

  // SHR の列を作るか。TERMS の中の月曜（12/7）は作る。既にあれば作らない（1本だけ）。学期の外・祝日・休業期間・日曜は作らない。試験期間は作る
  const create = (columns, today, over = {}) => shrToCreate_(columns, today, { closures: [], holidays: [], terms: TERMS, ...over })
  eq(create([], D), true, 'SHR が無い日は作る')
  eq(create([shr(row5(''))], D), false, '同じ日に SHR が既にあれば作らない（2回呼んでも1本）')
  eq(create([{ ...shr([]), date: '2026-12-04' }], D), true, '別の日の SHR は数えない')
  eq(create([lesson(1, [])], D), true, '教科の列は SHR ではない')
  eq(create([], '2027-01-05'), false, '学期の外は作らない')
  eq(create([], D, { terms: [] }), false, '学期が未登録なら作らない')
  eq(create([], D, { holidays: [{ date: D, name: '祝' }] }), false, '祝日は作らない')
  eq(create([], D, { closures: [{ name: '休', start: D, end: D }] }), false, '休業期間は作らない')
  eq(create([], '2026-12-06'), false, '日曜は作らない')
  eq(create([], '2026-12-12'), true, '土曜は作る')

  // 出席簿の見出しの時限 `SHR` を 0 として読む。クラスの列と並んでも、classId で SHR とクラスを見分けられる
  const grid = [
    ['日付', '', D, D, D], ['時限', '', 'SHR', '1', ''], ['科目', '', 'SHR', '数学', '数学'], ['クラスID', '', 'SHR', 'c1', 'c1'], ['状態', '', '未記録', '', ''],
    [1, 'あ', A, P, ''],
  ]
  const sheet = {
    getLastColumn: () => 5,
    getLastRow: () => grid.length,
    getRange: (r, c, nr, nc) => ({ getValues: () => grid.slice(r - 1, r - 1 + nr).map(row => row.slice(c - 1, c - 1 + nc)) }),
  }
  const read = readGroupSheet_(sheet, false)
  eq(read.columns.map(c => [c.period, c.classId, c.state]), [[0, 'SHR', 'unrecorded'], [1, 'c1', 'recorded'], [null, 'c1', 'recorded']], 'SHR は時限 0 で読む')
}

// --- 教員の登録・照合（T57） ---
{
  eq(lookupTeacher_([], 'a@x.jp'), '', '行なし、a@x.jp で照合 → 名前は空')
  eq(lookupTeacher_([[' A@X.jp ', '田中']], 'a@x.jp'), '田中', 'メールの大文字小文字と前後空白を無視して照合')
  eq(planTeacherWrite_([], 'a@x.jp', '田中'), { action: 'append', email: 'a@x.jp', teacher: '田中' }, '行なし、a@x.jp・田中で登録 → 1行足す')
  eq(planTeacherWrite_([['A@x.jp', '田中']], 'a@x.jp', '佐藤'), { action: 'update', rowOffset: 0, teacher: '佐藤' }, '既存行があれば佐藤に書き換え、行は足さない')
  {
    const dupRows = [['a@x.jp', '田中'], ['a@x.jp', '鈴木']]
    eq(lookupTeacher_(dupRows, 'a@x.jp'), '田中', '同じメールが複数行あれば上の行を使う')
    eq(planTeacherWrite_(dupRows, 'a@x.jp', '佐藤'), { action: 'update', rowOffset: 0, teacher: '佐藤' }, '同じメールが複数行あれば1行目を書き換える')
  }
  eq(planTeacherWrite_([['b@x.jp', '田中']], 'a@x.jp', '田中'), { action: 'append', email: 'a@x.jp', teacher: '田中' }, '同じ担当教員名の行があっても止めずに1行足す')
  eq(planTeacherWrite_([], 'a@x.jp', '  田中 '), { action: 'append', email: 'a@x.jp', teacher: '田中' }, '前後の空白を除いて保存')
  let threw = false
  try { planTeacherWrite_([], 'a@x.jp', '   ') } catch { threw = true }
  eq(threw, true, '空の名前は保存せずエラーにする')
}

console.log('groupSheet: OK')
