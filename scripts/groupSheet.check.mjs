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
const { inheritedRows_, lessonsToCreate_, backfillRange_, lessonsNotYetOnSheet_, lessonKey_, cellStatus_, lessonState_, shrToCreate_, schoolDayOff_, boardDayStatus_, gradeNumber_, summarizeToday_, readGroupSheet_, inheritedByNumber_, inheritedSymbolOf_, unrecordedLessons_, todayRuns_, dateRangeRuns_, readRangeSheet_, readTodaySheet_, boardGroups_, lookupTeacher_, planTeacherWrite_, buildAllowedIds_, isAllowedId_, latestSymbols_ } = vm.runInNewContext(
  src + '\n;({ inheritedRows_, lessonsToCreate_, backfillRange_, lessonsNotYetOnSheet_, lessonKey_, cellStatus_, lessonState_, shrToCreate_, schoolDayOff_, boardDayStatus_, gradeNumber_, summarizeToday_, readGroupSheet_, inheritedByNumber_, inheritedSymbolOf_, unrecordedLessons_, todayRuns_, dateRangeRuns_, readRangeSheet_, readTodaySheet_, boardGroups_, lookupTeacher_, planTeacherWrite_, buildAllowedIds_, isAllowedId_, latestSymbols_ })',
)
const { lessonsToCreate, schoolDayOff } = await import('../src/utils/remainingLessons.ts')
const { dailyRepresentativeStatus } = await import('../src/utils/homeroomAttendance.ts')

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

// GAS 側とクライアント側（remainingLessons.ts）で、同じ入力から同じ日付・時限の一覧および登校日判定になる
{
  const s = {
    exams: [{ name: '期末', start: '2026-12-14', end: '2026-12-16', grades: [1, 2] }, { name: '小', start: '2026-12-02', end: '2026-12-02', grades: [3] }],
    closures: [
      { name: '休', start: '2026-12-19', end: '2026-12-19' },
      { name: '家庭学習', start: '2026-12-11', end: '2026-12-11', grades: [3] },
      { name: '冬', start: '2026-12-24', end: '2027-01-07', grades: [] },
    ],
    events: [
      { name: '全校行事', start: '2026-12-08', end: '2026-12-08', grades: [] },
      { name: '2年行事', start: '2026-12-10', end: '2026-12-10', grades: [2] },
      { name: '日曜参観', start: '2026-12-13', end: '2026-12-13', grades: [2] },
      { name: '臨休と重複', start: '2026-12-19', end: '2026-12-19', grades: [] },
    ],
    holidays: [{ date: '2026-12-10', name: '祝' }, { date: '2026-12-23', name: '祝2' }],
    terms: [{ name: 'a', start: '2026-10-01', end: '2026-12-22' }, { name: 'b', start: '2026-12-23', end: '2027-03-20' }],
  }
  for (const tt of ['月1,水3', '月1,月2,火2,木4,金7,土1', '土1,日3', '', '水3,水3'])
    for (const grade of [1, 2, 3])
      for (const [from, to] of [['2026-11-30', '2027-01-10'], ['2026-12-07', '2026-12-07'], ['2026-12-12', '2026-12-26'], ['2026-12-08', '2026-12-07']])
        eq(make(tt, grade, from, to, s), lessonsToCreate(tt, grade, from, to, s), `GAS とクライアントの一致 (lessonsToCreate) ${tt} ${grade}年 ${from}〜${to}`)

  // schoolDayOff と schoolDayOff_ の一致
  for (const sc of [s, { ...s, terms: [] }])
    for (const grade of [1, 2, 3, null])
      for (const ymd of ['2026-09-30', '2026-12-07', '2026-12-08', '2026-12-10', '2026-12-11', '2026-12-13', '2026-12-14', '2026-12-19', '2026-12-23', '2026-12-24'])
        eq(schoolDayOff_(ymd, grade, sc), schoolDayOff(ymd, grade, sc), `GAS とクライアントの一致 (schoolDayOff) ${ymd} ${grade}年`)

  // boardDayStatus_ と gradeNumber_（T61）
  eq([gradeNumber_('1-1'), gradeNumber_('10-2'), gradeNumber_('A組'), gradeNumber_('')], [1, 10, null, null], 'gradeNumber_')
  eq(
    boardDayStatus_('2026-12-10', [{ gradeClass: '1-1' }, { gradeClass: '2-1' }], s),
    { allOff: null, byGrade: { '1年': { reason: 'holiday', label: '祝日 祝' }, '2年': null } },
    'boardDayStatus_: 祝日に2年のみ行事',
  )
  eq(
    boardDayStatus_('2026-12-11', [{ gradeClass: '1-1' }, { gradeClass: '2-1' }], {
      ...s,
      closures: [{ name: '休みA', start: '2026-12-11', end: '2026-12-11', grades: [1] }, { name: '休みB', start: '2026-12-11', end: '2026-12-11', grades: [2] }],
    }),
    { allOff: { reason: 'closure', label: '休みA・休みB' }, byGrade: { '1年': { reason: 'closure', label: '休みA' }, '2年': { reason: 'closure', label: '休みB' } } },
    'boardDayStatus_: 全登録学年が別々の休業期間なら全校休業で「・」つなぎ',
  )
  eq(
    boardDayStatus_('2026-12-11', [{ gradeClass: '1-1' }, { gradeClass: '2-1' }], { ...s, terms: [] }),
    { allOff: { reason: 'noTerms', label: '学期が未登録' }, byGrade: { '1年': { reason: 'noTerms', label: '学期が未登録' }, '2年': { reason: 'noTerms', label: '学期が未登録' } } },
    'boardDayStatus_: 学期タブ空',
  )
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

  // SHR の列を作るか。TERMS の中の月曜（12/7）は作る。既にあれば作らない（1本だけ）。学期の外・祝日・休業期間・日曜は作らない。試験期間・学校行事は作る
  const create = (columns, today, over = {}, grade = null) => shrToCreate_(columns, today, { closures: [], events: [], holidays: [], terms: TERMS, ...over }, grade)
  eq(create([], D), true, 'SHR が無い日は作る')
  eq(create([shr(row5(''))], D), false, '同じ日に SHR が既にあれば作らない（2回呼んでも1本）')
  eq(create([{ ...shr([]), date: '2026-12-04' }], D), true, '別の日の SHR は数えない')
  eq(create([lesson(1, [])], D), true, '教科の列は SHR ではない')
  eq(create([], '2027-01-05'), false, '学期の外は作らない')
  eq(create([], D, { terms: [] }), false, '学期が未登録なら作らない')
  eq(create([], D, { holidays: [{ date: D, name: '祝' }] }), false, '祝日は作らない')
  eq(create([], D, { closures: [{ name: '休', start: D, end: D }] }), false, '休業期間は作らない')
  eq(create([], D, { closures: [{ name: '家庭学習', start: D, end: D, grades: [3] }] }, 3), false, '3年のみ休業: 3年は SHR を作らない')
  eq(create([], D, { closures: [{ name: '家庭学習', start: D, end: D, grades: [3] }] }, 1), true, '3年のみ休業: 1年は SHR を作る')
  eq(create([], D, { closures: [{ name: '家庭学習', start: D, end: D, grades: [3] }] }, null), true, '3年のみ休業: その他(null)は SHR を作る')
  eq(create([], D, { events: [{ name: '体育祭', start: D, end: D, grades: [] }] }, 1), true, '全学年行事: 登校日なので SHR を作る')
  eq(create([], D, { holidays: [{ date: D, name: '祝' }], events: [{ name: '文化祭', start: D, end: D, grades: [2] }] }, 2), true, '祝日の2年行事: 2年は SHR を作る')
  eq(create([], D, { holidays: [{ date: D, name: '祝' }], events: [{ name: '文化祭', start: D, end: D, grades: [2] }] }, 1), false, '祝日の2年行事: 1年は SHR を作らない')
  eq(create([], '2026-12-06'), false, '日曜は作らない')
  eq(create([], '2026-12-06', { events: [{ name: '日曜参観', start: '2026-12-06', end: '2026-12-06', grades: [] }] }, 1), true, '日曜の全学年行事: SHR を作る')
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

// --- クライアントから渡された ID の照合（T58）: 純粋関数 ---
{
  const allowed = buildAllowedIds_(['ss1:数学_田中', 'ss1:英語_佐藤', 'ss2:国語'])
  eq([...allowed.classIds], ['ss1:数学_田中', 'ss1:英語_佐藤', 'ss2:国語'], '許可 classId セット')
  eq([...allowed.groupSsIds], ['ss1', 'ss2'], 'classId の : より前から groupSsId セットを導出')
  eq(isAllowedId_(allowed, 'groupSsId', 'ss1'), true, '正当な groupSsId')
  eq(isAllowedId_(allowed, 'classId', 'ss1:数学_田中'), true, '正当な classId')
  eq(isAllowedId_(allowed, 'groupSsId', 'ss1:数学_田中'), false, 'classId を groupSsId として渡すと拒否')
  eq(isAllowedId_(allowed, 'classId', 'ss1'), false, 'groupSsId を classId として渡すと拒否')
  eq(isAllowedId_(allowed, 'groupSsId', ' ss1'), false, '先頭空白付き groupSsId は trim せず拒否')
  eq(isAllowedId_(allowed, 'groupSsId', 'ss1 '), false, '末尾空白付き groupSsId は trim せず拒否')
  eq(isAllowedId_(allowed, 'classId', ' ss1:数学_田中'), false, '先頭空白付き classId は trim せず拒否')
  eq(isAllowedId_(allowed, 'classId', 'ss1:数学_田中 '), false, '末尾空白付き classId は trim せず拒否')
  for (const bad of [null, undefined, '', '   ', 123, {}, ['ss1:数学_田中']]) {
    eq(isAllowedId_(allowed, 'groupSsId', bad), false, `不正な入力 (groupSsId): ${String(bad)}`)
    eq(isAllowedId_(allowed, 'classId', bad), false, `不正な入力 (classId): ${String(bad)}`)
  }
}

// --- クライアントから渡された ID の照合（T58）: モック環境での振る舞い ---
{
  const MASTER_ID = 'master-ss'
  const ROSTER_ID = 'roster-1'
  const GROUP1_ID = 'group-1'
  const CLASS1_ID = `${GROUP1_ID}:数学_田中`
  const CLASS2_ID = `${GROUP1_ID}:英語_佐藤`
  const OTHER_GROUP_ID = 'group-unknown'
  const GROUP_ERR = '学年組が見つかりません。画面を開き直してください。'
  const CLASS_ERR = 'クラスが見つかりません。画面を開き直してください。'

  const makeMockSheet = (name, initialRows = []) => {
    const grid = initialRows.map(r => [...r])
    const notes = initialRows.map(r => r.map(() => ''))
    let maxRows = Math.max(20, grid.length)
    let maxCols = Math.max(10, ...grid.map(r => r.length))
    const ensureCell = (r, c) => {
      while (grid.length <= r) {
        grid.push([])
        notes.push([])
      }
      while (grid[r].length <= c) {
        grid[r].push('')
        notes[r].push('')
      }
      maxRows = Math.max(maxRows, grid.length)
      maxCols = Math.max(maxCols, grid[r].length)
    }
    const sheet = {
      name,
      getName: () => sheet.name,
      setName: n => { sheet.name = n },
      getLastRow: () => grid.length,
      getLastColumn: () => grid.reduce((m, r) => Math.max(m, r.length), 0),
      getMaxRows: () => maxRows,
      getMaxColumns: () => maxCols,
      insertRowsAfter: (_, n) => { maxRows += n },
      insertColumnsAfter: (_, n) => { maxCols += n },
      setFrozenRows: () => {},
      setFrozenColumns: () => {},
      deleteRow: rowIndex => {
        grid.splice(rowIndex - 1, 1)
        notes.splice(rowIndex - 1, 1)
      },
      deleteColumn: colIndex => {
        grid.forEach(r => r.splice(colIndex - 1, 1))
        notes.forEach(r => r.splice(colIndex - 1, 1))
      },
      deleteColumns: (colIndex, numCols) => {
        grid.forEach(r => r.splice(colIndex - 1, numCols))
        notes.forEach(r => r.splice(colIndex - 1, numCols))
      },
      getDataRange: () => sheet.getRange(1, 1, Math.max(sheet.getLastRow(), 1), Math.max(sheet.getLastColumn(), 1)),
      getRange: (r, c, nr = 1, nc = 1) => {
        const range = {
          getValues: () => Array.from({ length: nr }, (_, dr) =>
            Array.from({ length: nc }, (_, dc) => (grid[r - 1 + dr] && grid[r - 1 + dr][c - 1 + dc] !== undefined ? grid[r - 1 + dr][c - 1 + dc] : '')),
          ),
          getValue: () => range.getValues()[0][0],
          getNotes: () => Array.from({ length: nr }, (_, dr) =>
            Array.from({ length: nc }, (_, dc) => (notes[r - 1 + dr] && notes[r - 1 + dr][c - 1 + dc] !== undefined ? notes[r - 1 + dr][c - 1 + dc] : '')),
          ),
          setValues: vals => {
            vals.forEach((rowVals, dr) => {
              rowVals.forEach((v, dc) => {
                ensureCell(r - 1 + dr, c - 1 + dc)
                grid[r - 1 + dr][c - 1 + dc] = v
              })
            })
            return range
          },
          setValue: v => {
            ensureCell(r - 1, c - 1)
            grid[r - 1][c - 1] = v
            return range
          },
          setNote: n => {
            ensureCell(r - 1, c - 1)
            notes[r - 1][c - 1] = n
            return range
          },
          setNumberFormat: () => range,
          setNumberFormats: () => range,
          insertCheckboxes: () => range,
        }
        return range
      },
    }
    return sheet
  }

  const makeMockSpreadsheet = (id, sheets = []) => {
    const ss = {
      id,
      sheets: [...sheets],
      getId: () => id,
      getSheets: () => ss.sheets,
      getSheetByName: name => ss.sheets.find(s => s.name === name) || null,
      insertSheet: name => {
        const s = makeMockSheet(name)
        ss.sheets.push(s)
        return s
      },
    }
    return ss
  }

  const createGasEnv = ({
    classRows = [['1-1', '数学', GROUP1_ID, '数学_田中', 0, '2026-12-01T00:00:00Z', '田中', '', '']],
    groupLessonCols = [],
    extraMasterSheets = [],
    email = 'teacher@school.jp',
    emailError = null,
    cacheError = {},
    initialCache = null,
    holidayError = null,
    holidays = [],
    today = '2026-12-13',
  } = {}) => {
    const masterClassSheet = makeMockSheet('クラス一覧', [
      ['学年組', '教科名', '組スプレッドシートID', 'タブ名', '表示順', '作成日時', '担当教員', '時間割', '授業日作成済み'],
      ...classRows,
    ])
    const masterSettingsSheet = makeMockSheet('設定', [
      ['学年', 'スプレッドシートID'],
      ['1', ROSTER_ID],
    ])
    const masterSs = makeMockSpreadsheet(MASTER_ID, [masterClassSheet, masterSettingsSheet, ...extraMasterSheets])

    const roster11 = makeMockSheet('1-1', [[], [], ['番号', '', '氏名'], [1, '', 'あ'], [2, '', 'い']])
    const roster12 = makeMockSheet('1-2', [[], [], ['番号', '', '氏名'], [1, '', 'う']])
    const rosterSs = makeMockSpreadsheet(ROSTER_ID, [roster11, roster12])

    const group1Header = [
      ['日付', '', ...groupLessonCols.map(c => c.date)],
      ['時限', '', ...groupLessonCols.map(c => c.period)],
      ['科目', '', ...groupLessonCols.map(c => c.subject)],
      ['クラスID', '', ...groupLessonCols.map(c => c.classId)],
      ['状態', '', ...groupLessonCols.map(c => c.stateRaw)],
      [1, 'あ', ...groupLessonCols.map(c => c.values[0] || '')],
      [2, 'い', ...groupLessonCols.map(c => c.values[1] || '')],
    ]
    const group1Ss = makeMockSpreadsheet(GROUP1_ID, [makeMockSheet('出席簿', group1Header)])
    const otherSs = makeMockSpreadsheet(OTHER_GROUP_ID, [makeMockSheet('出席簿', [['日付', ''], ['時限', ''], ['科目', ''], ['クラスID', ''], ['状態', ''], [1, '他']])])

    const spreadsheets = new Map([
      [MASTER_ID, masterSs],
      [ROSTER_ID, rosterSs],
      [GROUP1_ID, group1Ss],
      [OTHER_GROUP_ID, otherSs],
    ])
    let createdSeq = 0
    const props = { ATTENDANCE_SPREADSHEET_ID: MASTER_ID, ATTENDANCE_SS_IN_FOLDER: '1' }
    const cacheStore = initialCache ? { ...initialCache } : {}

    const stats = {
      openByIdCalls: [],
      cacheGetCalls: [],
      cachePutCalls: [],
      cacheRemoveCalls: [],
      events: [],
      warnLogs: [],
      errorLogs: [],
    }
    const resetStats = () => {
      stats.openByIdCalls.length = 0
      stats.cacheGetCalls.length = 0
      stats.cachePutCalls.length = 0
      stats.cacheRemoveCalls.length = 0
      stats.events.length = 0
      stats.warnLogs.length = 0
      stats.errorLogs.length = 0
    }

    const makeGlobals = () => ({
      SpreadsheetApp: {
        openById: id => {
          stats.openByIdCalls.push(id)
          stats.events.push(`openById:${id}`)
          const ss = spreadsheets.get(id)
          if (!ss) throw new Error('Spreadsheet not found: ' + id)
          return ss
        },
        create: name => {
          const id = `created-ss-${++createdSeq}`
          const ss = makeMockSpreadsheet(id, [makeMockSheet('シート1')])
          spreadsheets.set(id, ss)
          return ss
        },
        flush: () => {
          stats.events.push('flush')
        },
      },
      DriveApp: {
        getFileById: id => ({ id }),
        getFolderById: id => ({ addFile: () => {} }),
        getRootFolder: () => ({ removeFile: () => {} }),
        createFolder: () => ({ getId: () => 'folder-1', addFile: () => {} }),
      },
      PropertiesService: {
        getScriptProperties: () => ({
          getProperty: k => (Object.prototype.hasOwnProperty.call(props, k) ? props[k] : null),
          setProperty: (k, v) => { props[k] = String(v) },
        }),
      },
      CacheService: {
        getScriptCache: () => {
          stats.events.push('getScriptCache')
          if (cacheError.getScriptCache) throw new Error('cache service unavailable')
          return {
            get: k => {
              stats.cacheGetCalls.push(k)
              stats.events.push(`cache.get:${k}`)
              if (cacheError.get) throw new Error('cache get failed')
              return Object.prototype.hasOwnProperty.call(cacheStore, k) ? cacheStore[k] : null
            },
            put: (k, v, ttl) => {
              stats.cachePutCalls.push({ key: k, value: v, ttl })
              stats.events.push(`cache.put:${k}`)
              if (cacheError.put) throw new Error('cache put failed')
              cacheStore[k] = String(v)
            },
            remove: k => {
              stats.cacheRemoveCalls.push(k)
              stats.events.push(`cache.remove:${k}`)
              if (cacheError.remove) throw new Error('cache remove failed')
              delete cacheStore[k]
            },
          }
        },
      },
      LockService: {
        getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }),
      },
      Utilities: {
        formatDate: (date, _tz, fmt) => {
          if (fmt === 'M') return '12'
          if (fmt !== 'yyyy-MM-dd') return '2026'
          if (typeof date === 'string') return date
          if (Object.prototype.toString.call(date) === '[object Date]') {
            if (Math.abs(date.getTime() - Date.now()) < 60000) return today
            return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
          }
          return today
        },
      },
      Session: {
        getScriptTimeZone: () => 'Asia/Tokyo',
        getActiveUser: () => ({
          getEmail: () => {
            if (emailError) throw emailError
            return email
          },
        }),
      },
      CalendarApp: {
        getCalendarById: () => {
          if (holidayError) throw holidayError
          return {
            getEvents: () => holidays.map(h => ({
              getDescription: () => '祝日',
              getAllDayStartDate: () => h.date,
              getTitle: () => h.name,
            })),
          }
        },
        subscribeToCalendar: () => ({ getEvents: () => [] }),
      },
      console: {
        warn: (...args) => stats.warnLogs.push(args.map(String).join(' ')),
        error: (...args) => stats.errorLogs.push(args.map(String).join(' ')),
        log: () => {},
      },
    })

    // 1回の呼び出しごとに新しい vm コンテキストを作る（attendanceSs_ や groupSsCache_ を残さない）
    const call = (fnName, ...args) => {
      const ctx = makeGlobals()
      ctx.__args = args
      return vm.runInNewContext(`${src}\n;${fnName}(...__args)`, ctx)
    }

    const expectThrow = (fnName, args, expectedMsg, label) => {
      let err = null
      try {
        call(fnName, ...args)
      } catch (e) {
        err = e
      }
      if (!err) throw new Error(`${label}: expected error, got success`)
      if (err.message !== expectedMsg) throw new Error(`${label}: expected "${expectedMsg}", got "${err.message}"`)
    }

    return { call, expectThrow, stats, resetStats, cacheStore, masterClassSheet, masterSs }
  }

  // 1. クラス一覧に無い groupSsId で openGroupSs_ / getBoardRow / getBoardGroup / saveBoardEdits / recordShr を呼ぶ
  for (const fn of [
    ['openGroupSs_', [OTHER_GROUP_ID]],
    ['getBoardRow', [OTHER_GROUP_ID, {}]],
    ['getBoardGroup', [OTHER_GROUP_ID]],
    ['saveBoardEdits', [OTHER_GROUP_ID, []]],
    ['recordShr', [OTHER_GROUP_ID, '2026-12-13']],
  ]) {
    const env = createGasEnv()
    env.expectThrow(fn[0], fn[1], GROUP_ERR, `未登録 groupSsId: ${fn[0]}`)
    eq(env.stats.openByIdCalls.includes(OTHER_GROUP_ID), false, `${fn[0]}: 渡された ID で openById されない`)
    eq(env.stats.warnLogs.length, 1, `${fn[0]}: console.warn が1件出る`)
    eq(
      env.stats.warnLogs[0].includes('teacher@school.jp') &&
      env.stats.warnLogs[0].includes('groupSsId') &&
      env.stats.warnLogs[0].includes(OTHER_GROUP_ID),
      true,
      `${fn[0]}: console.warn にメール・種別・ID が含まれる`,
    )
  }

  // 2. 正当な groupSsId だがクラス一覧に無い classId で各関数を呼ぶ
  {
    const badClassId = `${GROUP1_ID}:未登録クラス`
    for (const fn of [
      ['getClassSheet_', [badClassId]],
      ['getAttendanceData', [badClassId]],
      ['getStudents', [badClassId]],
      ['saveAttendanceEdits', [badClassId, []]],
      ['recordLesson', [badClassId, '2026-12-13', 1]],
      ['setLessonCancelled', [badClassId, '2026-12-13', 1, true]],
      ['deleteLesson', [badClassId, '2026-12-13', 1]],
      ['updateLesson', [badClassId, '2026-12-13', 1, '2026-12-13', 2]],
    ]) {
      const env = createGasEnv()
      env.expectThrow(fn[0], fn[1], CLASS_ERR, `未登録 classId: ${fn[0]}`)
      eq(env.stats.openByIdCalls.includes(GROUP1_ID), false, `${fn[0]}: 渡された ID の組 SS で openById されない`)
      eq(env.stats.warnLogs.length, 1, `${fn[0]}: console.warn が1件出る`)
      eq(
        env.stats.warnLogs[0].includes('teacher@school.jp') &&
        env.stats.warnLogs[0].includes('classId') &&
        env.stats.warnLogs[0].includes(badClassId),
        true,
        `${fn[0]}: console.warn にメール・種別・ID が含まれる`,
      )
    }
  }

  // 3. null / "" / "   " / 123 / {} / ['a:b'] / 前後空白付き正当 ID
  {
    for (const bad of [null, '', '   ', 123, {}, ['a:b']]) {
      for (const [fn, expected] of [
        ['openGroupSs_', GROUP_ERR],
        ['getBoardRow', GROUP_ERR],
        ['getClassSheet_', CLASS_ERR],
        ['getAttendanceData', CLASS_ERR],
      ]) {
        const env = createGasEnv()
        env.expectThrow(fn, [bad], expected, `不正型・空文字 (${fn}): ${JSON.stringify(bad)}`)
        eq(env.stats.openByIdCalls, [], `${fn} (${JSON.stringify(bad)}): 司令塔も組 SS も開かない`)
        eq(env.stats.cacheGetCalls, [], `${fn} (${JSON.stringify(bad)}): キャッシュも読まない`)
      }
    }
    for (const [fn, arg, expected] of [
      ['openGroupSs_', ` ${GROUP1_ID}`, GROUP_ERR],
      ['openGroupSs_', `${GROUP1_ID} `, GROUP_ERR],
      ['getClassSheet_', ` ${CLASS1_ID}`, CLASS_ERR],
      ['getClassSheet_', `${CLASS1_ID} `, CLASS_ERR],
    ]) {
      const env = createGasEnv()
      env.expectThrow(fn, [arg], expected, `前後空白付き正当 ID (${fn})`)
      eq(env.stats.openByIdCalls.includes(GROUP1_ID), false, `前後空白付き (${fn}): 組 SS を開かない`)
    }
  }

  // 4. listClasses() の後に getBoardRow を呼ぶ（キャッシュヒット時、および 1実行内で cache.put は1回まで）
  {
    const env = createGasEnv({
      groupLessonCols: [{ date: '2026-12-13', period: 1, subject: '数学', classId: CLASS1_ID, stateRaw: '', values: ['○', '／'] }],
    })
    const classes = env.call('listClasses')
    eq(classes.length, 1, 'listClasses がクラスを返す')
    eq(env.stats.cachePutCalls.length, 1, 'listClasses でキャッシュが1回更新される')
    eq(env.stats.cachePutCalls[0].ttl, 600, 'TTL は 600 秒')
    // 同じ実行内で listClasses() を2回呼んでも cache.put は1回まで
    env.resetStats()
    env.call('(function(){ listClasses(); listClasses(); })')
    eq(env.stats.cachePutCalls.length, 1, '同一実行内の複数回 listClasses でも cache.put は1回まで')

    // 次の実行で getBoardRow を呼ぶ → 司令塔を読まずに組 SS を開ける
    env.resetStats()
    const row = env.call('getBoardRow', GROUP1_ID, { [CLASS1_ID]: '田中' })
    eq(env.stats.openByIdCalls, [GROUP1_ID], 'キャッシュヒット時は司令塔を開かず組 SS だけ開く')
    eq([row.enrolled, row.confirmed, row.absent], [2, 2, 1], 'getBoardRow が正常に集計を返す')
  }

  // 5. クラス一覧にあるがキャッシュに無い ID で getBoardRow を呼ぶ（新規作成直後など）
  {
    const env = createGasEnv({
      initialCache: { allowedClassIds1: JSON.stringify(['other:tab']) },
      groupLessonCols: [{ date: '2026-12-13', period: 1, subject: '数学', classId: CLASS1_ID, stateRaw: '', values: ['○', '○'] }],
    })
    const row = env.call('getBoardRow', GROUP1_ID, {})
    eq(env.stats.openByIdCalls, [MASTER_ID, GROUP1_ID], 'キャッシュミス時は司令塔を1回読み直してから組 SS を開く')
    eq(env.stats.cachePutCalls.length, 1, 'キャッシュが更新される')
    eq(JSON.parse(env.cacheStore.allowedClassIds1), [CLASS1_ID], '新しい classId 一覧がキャッシュに入る')
    eq(row.confirmed, 2, 'getBoardRow が正常に返る')
  }

  // 6. createClass（新規学年組 isNew: true と既存学年組 isNew: false の両方）
  {
    const env = createGasEnv()
    // 既存学年組（1-1、isNew: false）
    const added = env.call('createClass', '1-1', '英語', '佐藤')
    eq(added.id, `${GROUP1_ID}:英語_佐藤`, '既存学年組 (isNew: false) でクラス作成できる')
    const dataExisting = env.call('getAttendanceData', added.id)
    eq(dataExisting.classId, added.id, '既存学年組で作成した直後にキャッシュミス再読込で開ける')

    // 新規学年組（1-2、isNew: true）
    const created = env.call('createClass', '1-2', '国語', '鈴木')
    const newGroupSsId = created.id.slice(0, created.id.indexOf(':'))
    eq(created.gradeClass, '1-2', '新規学年組 (isNew: true) でクラス作成できる')
    const dataNew = env.call('getAttendanceData', created.id)
    eq(dataNew.students.length, 1, '新規学年組で作成した直後に getAttendanceData が通る')
    const boardNew = env.call('getBoardRow', newGroupSsId, {})
    eq(boardNew.enrolled, 1, '新規学年組で作成した直後に getBoardRow が通る')
  }

  // 7. deleteClass でクラスを削除した直後に、その classId（および他にクラスが無い場合は groupSsId）でアクセスする
  {
    // 単一クラスのみ削除 → classId も groupSsId も拒否
    const env = createGasEnv()
    env.call('listClasses')
    env.resetStats()
    env.call('deleteClass', CLASS1_ID)
    eq(env.stats.cacheRemoveCalls, ['allowedClassIds1'], 'deleteClass でキャッシュが破棄される')
    eq(env.stats.events.indexOf('flush') < env.stats.events.indexOf('cache.remove:allowedClassIds1'), true, 'withLock_ の flush の後にキャッシュ破棄される')

    env.resetStats()
    env.expectThrow('getAttendanceData', [CLASS1_ID], CLASS_ERR, '削除した classId は拒否')
    eq(env.stats.openByIdCalls.includes(GROUP1_ID), false, '削除した classId で組 SS を開かない')
    env.resetStats()
    env.expectThrow('getBoardRow', [GROUP1_ID, {}], GROUP_ERR, '他にクラスが無い groupSsId も拒否')
    eq(env.stats.openByIdCalls.includes(GROUP1_ID), false, '削除した groupSsId で組 SS を開かない')
  }
  {
    // 同じ学年組に別クラスが残っている場合は、削除した classId だけ拒否され、別クラスと groupSsId は通る
    const env = createGasEnv({
      classRows: [
        ['1-1', '数学', GROUP1_ID, '数学_田中', 0, '2026-12-01T00:00:00Z', '田中', '', ''],
        ['1-1', '英語', GROUP1_ID, '英語_佐藤', 1, '2026-12-01T00:00:00Z', '佐藤', '', ''],
      ],
    })
    env.call('listClasses')
    env.call('deleteClass', CLASS1_ID)
    env.expectThrow('getAttendanceData', [CLASS1_ID], CLASS_ERR, '削除した classId だけ拒否')
    eq(env.call('getAttendanceData', CLASS2_ID).classId, CLASS2_ID, '残っている classId は通る')
    eq(env.call('getBoardRow', GROUP1_ID, {}).enrolled, 2, '残っているクラスがある groupSsId は通る')
  }

  // 8. CacheService.getScriptCache() / get / put / remove のいずれかが例外を投げる状態
  for (const mode of ['getScriptCache', 'get', 'put', 'remove']) {
    const env = createGasEnv({ cacheError: { [mode]: true } })
    eq(env.call('listClasses').length, 1, `CacheService.${mode} 例外時も listClasses は動く`)
    eq(env.call('getBoardRow', GROUP1_ID, {}).enrolled, 2, `CacheService.${mode} 例外時も正当な groupSsId は通る`)
    eq(env.call('getAttendanceData', CLASS1_ID).classId, CLASS1_ID, `CacheService.${mode} 例外時も正当な classId は通る`)
    env.resetStats()
    env.expectThrow('getBoardRow', [OTHER_GROUP_ID, {}], GROUP_ERR, `CacheService.${mode} 例外時も未登録 groupSsId は拒否`)
    eq(env.stats.openByIdCalls.includes(OTHER_GROUP_ID), false, `CacheService.${mode} 例外時も未登録 groupSsId で openById しない`)
    env.expectThrow('getAttendanceData', [`${GROUP1_ID}:x`], CLASS_ERR, `CacheService.${mode} 例外時も未登録 classId は拒否`)
    if (mode === 'remove') {
      env.call('deleteClass', CLASS1_ID)
      env.expectThrow('getAttendanceData', [CLASS1_ID], CLASS_ERR, 'CacheService.remove 例外時も deleteClass 後に削除済み ID は拒否')
    }
  }

  // 9. Session.getActiveUser().getEmail() が例外を投げる状態で未登録 ID を渡す
  {
    const env = createGasEnv({ emailError: new Error('session denied') })
    env.expectThrow('openGroupSs_', [OTHER_GROUP_ID], GROUP_ERR, 'メール取得例外時も拒否エラーになる')
    eq(env.stats.warnLogs.length, 1, 'メール取得例外時も console.warn が落ちずに記録される')
    eq(
      env.stats.warnLogs[0].includes('email=,') &&
      env.stats.warnLogs[0].includes('groupSsId') &&
      env.stats.warnLogs[0].includes(OTHER_GROUP_ID),
      true,
      'メール部分は空として種別と渡された ID が記録される',
    )
  }

  // 10. 正当な ID での通常操作（Board・出席簿の読み書き）が引き続き通る
  {
    const env = createGasEnv({
      groupLessonCols: [
        { date: '2026-12-13', period: 'SHR', subject: 'SHR', classId: 'SHR', stateRaw: '未記録', values: ['', ''] },
        { date: '2026-12-13', period: 1, subject: '数学', classId: CLASS1_ID, stateRaw: '未記録', values: ['', ''] },
      ],
    })
    eq(env.call('getBoardGroup', GROUP1_ID).students.length, 2, 'getBoardGroup が通る')
    env.call('saveBoardEdits', GROUP1_ID, [{ number: 1, date: '2026-12-13', period: 0, status: 'absent', note: '連絡' }])
    env.call('recordShr', GROUP1_ID, '2026-12-13')
    eq(env.call('getStudents', CLASS1_ID).length, 2, 'getStudents が通る')
    env.call('saveAttendanceEdits', CLASS1_ID, [{ number: 2, date: '2026-12-13', period: 1, status: 'late', note: '' }])
    env.call('recordLesson', CLASS1_ID, '2026-12-13', 1)
    env.call('setLessonCancelled', CLASS1_ID, '2026-12-13', 1, true)
    env.call('setLessonCancelled', CLASS1_ID, '2026-12-13', 1, false)
    env.call('updateLesson', CLASS1_ID, '2026-12-13', 1, '2026-12-14', 2)
    env.call('deleteLesson', CLASS1_ID, '2026-12-14', 2)
    eq(env.call('getAttendanceData', CLASS1_ID).lessons, [], '授業日の一連の操作が通り削除まで反映される')
  }

  // --- T61: 行事・学年別休業の読み取り、getBoardInit、getBoardGroup の SHR 判定 ---
  {
    // 1. readEvents_: 終了日が空・開始日より前 → 開始日だけの1日、全未チェック → []
    const eventSheet = makeMockSheet('行事', [
      ['名称', '開始日', '終了日', '1年', '2年', '3年'],
      ['体育祭', '2026-12-07', '', false, false, false],
      ['終了前', '2026-12-08', '2026-12-07', true, false, true],
      ['修学旅行', '2026-12-09', '2026-12-11', false, true, false],
    ])
    // 既存互換の「休業期間」タブ（1年/2年/3年列がまだない3列構成）
    const closureSheet = makeMockSheet('休業期間', [
      ['名称', '開始日', '終了日'],
      ['全校休', '2026-12-14', '2026-12-15'],
      ['片方だけ', '2026-12-16', ''],
    ])
    const termSheet = makeMockSheet('学期', [
      ['名称', '開始日', '終了日'],
      ['2学期', '2026-09-01', '2026-12-25'],
    ])
    const env = createGasEnv({ extraMasterSheets: [eventSheet, closureSheet, termSheet], today: '2026-12-07' })
    eq(env.call('readEvents_'), [
      { name: '体育祭', start: '2026-12-07', end: '2026-12-07', grades: [] },
      { name: '終了前', start: '2026-12-08', end: '2026-12-08', grades: [1, 3] },
      { name: '修学旅行', start: '2026-12-09', end: '2026-12-11', grades: [2] },
    ], 'readEvents_: 終了日が空・開始日より前は1日扱い、未チェックは []')
    eq(env.call('readClosures_'), [
      { name: '全校休', start: '2026-12-14', end: '2026-12-15', grades: [] },
    ], 'readClosures_: 既存3列タブは全学年共通扱い、終了日空は読み飛ばし')
    eq(closureSheet.getRange(1, 1, 1, 6).getValues()[0], ['名称', '開始日', '終了日', '1年', '2年', '3年'], 'readClosures_: 既存タブの見出しを補完')
  }

  // 2. readEvents_: 「行事」タブが無い場合に自動作成される
  {
    const env = createGasEnv({ today: '2026-12-07' })
    eq(env.call('readEvents_'), [], 'readEvents_: タブが無くても空配列で返す')
    const created = env.masterSs.getSheetByName('行事')
    eq(created !== null, true, 'readEvents_: 「行事」タブが自動作成される')
    eq(created.getRange(1, 1, 1, 6).getValues()[0], ['名称', '開始日', '終了日', '1年', '2年', '3年'], 'readEvents_: 自動作成した見出し')
  }

  // 3. getBoardInit: 祝日カレンダー失敗時は祝日なし扱い、予定タブ読込失敗時は全学年登校日扱い
  {
    const termSheet = makeMockSheet('学期', [['名称', '開始日', '終了日'], ['2学期', '2026-09-01', '2026-12-25']])
    const closureSheet = makeMockSheet('休業期間', [['名称', '開始日', '終了日', '1年', '2年', '3年'], ['1年休', '2026-12-07', '2026-12-07', true, false, false]])
    const env = createGasEnv({
      extraMasterSheets: [termSheet, closureSheet],
      holidayError: new Error('calendar down'),
      today: '2026-12-07',
    })
    const init = env.call('getBoardInit')
    eq(init.dayStatus, { allOff: { reason: 'closure', label: '1年休' }, byGrade: { '1年': { reason: 'closure', label: '1年休' } } }, 'getBoardInit: 祝日失敗時は祝日なしとして他の予定を適用')
    eq(env.stats.errorLogs.length, 1, 'getBoardInit: 祝日失敗をログ出力')
  }
  {
    const badTermSheet = makeMockSheet('学期', [['名称', '開始日', '終了日'], ['2学期', '2026-09-01', '2026-12-25']])
    badTermSheet.getRange = () => { throw new Error('sheet read error') }
    const env = createGasEnv({ extraMasterSheets: [badTermSheet], today: '2026-12-07' })
    const init = env.call('getBoardInit')
    eq(init.dayStatus, { allOff: null, byGrade: { '1年': null } }, 'getBoardInit: 予定タブ失敗時は全学年登校日扱い')
    eq(env.stats.errorLogs.length, 1, 'getBoardInit: 予定タブ失敗をログ出力')
  }

  // 4. getBoardGroup: 非登校の学年（1年のみ休業）は SHR 列を自動作成しない
  {
    const termSheet = makeMockSheet('学期', [['名称', '開始日', '終了日'], ['2学期', '2026-09-01', '2026-12-25']])
    const closureSheet = makeMockSheet('休業期間', [['名称', '開始日', '終了日', '1年', '2年', '3年'], ['家庭学習', '2026-12-07', '2026-12-07', true, false, false]])
    const env = createGasEnv({ extraMasterSheets: [termSheet, closureSheet], today: '2026-12-07' })
    const bg = env.call('getBoardGroup', GROUP1_ID)
    eq(bg.columns.some(c => c.shr), false, 'getBoardGroup: 非登校学年は SHR 列を作らない')
  }
  // 5. getBoardGroup: 祝日に1年のみ行事がある場合は SHR 列を自動作成する
  {
    const termSheet = makeMockSheet('学期', [['名称', '開始日', '終了日'], ['2学期', '2026-09-01', '2026-12-25']])
    const eventSheet = makeMockSheet('行事', [['名称', '開始日', '終了日', '1年', '2年', '3年'], ['文化祭', '2026-12-07', '', true, false, false]])
    const env = createGasEnv({
      extraMasterSheets: [termSheet, eventSheet],
      holidays: [{ date: '2026-12-07', name: '祝日' }],
      today: '2026-12-07',
    })
    const bg = env.call('getBoardGroup', GROUP1_ID)
    eq(bg.columns.some(c => c.shr), true, 'getBoardGroup: 祝日に自学年行事があれば SHR 列を作る')
  }

  // --- T62: dateRangeRuns_ / readRangeSheet_ / latestSymbols_ 突き合わせ / getHomeroomAttendance ---
  {
    // 1. dateRangeRuns_ と readRangeSheet_ / readTodaySheet_ 回帰
    const D1 = '2026-12-01', D2 = '2026-12-02', D3 = '2026-12-03', D4 = '2026-12-04', D5 = '2026-12-05'
    eq(
      dateRangeRuns_([D1, D2, D5, D3, 'bad', D4, D2], D2, D4),
      [[4], [6], [8, 9]],
      'dateRangeRuns_: 対象期間の離散した列だけを連続区間ごとに切り出す',
    )
    const g = [
      ['日付', '', D1, D2, D3, D5, D2, D4],
      ['時限', '', '1', 'SHR', '2', '1', '3', '1'],
      ['科目', '', '数学', 'SHR', '英語', '理科', '国語', '社会'],
      ['クラスID', '', 'c1', 'SHR', 'c2', 'c3', 'c4', 'c5'],
      ['状態', '', '', '未記録', '', '', '', ''],
      [1, 'あ', '○', '／', '遅', '○', '', '早'],
      [2, 'い', '○', '', '○', '○', '公', ''],
    ]
    const asked = []
    const fake = {
      getLastColumn: () => 8,
      getLastRow: () => g.length,
      getRange: (r, c, nr, nc) => {
        asked.push([r, c, nr, nc])
        const cut = grid => grid.slice(r - 1, r - 1 + nr).map(row => row.slice(c - 1, c - 1 + nc))
        return { getValues: () => cut(g), getNotes: () => cut(g).map(row => row.map(() => '')) }
      },
    }
    eq(readRangeSheet_(fake, D2, D2), readTodaySheet_(fake, D2), 'readRangeSheet_(d, d) が readTodaySheet_(d) と同じ結果')
    asked.length = 0
    const ranged = readRangeSheet_(fake, D2, D4)
    eq(ranged.columns.map(c => [c.col, c.date, c.period]), [[4, D2, 0], [5, D3, 2], [7, D2, 3], [8, D4, 1]], 'readRangeSheet_ が対象期間の列だけを読む')
    eq(asked.some(([r, c, nr, nc]) => r === 1 && c === 1 && nc >= 8 && nr > 1), false, 'シート全体は読まない')
    eq(asked.some(([, c, nr, nc]) => nr > 1 && c <= 3 && 3 <= c + nc - 1), false, '範囲外の3列目(D1)は読まない')
    eq(asked.some(([, c, nr, nc]) => nr > 1 && c <= 6 && 6 <= c + nc - 1), false, '範囲外の6列目(D5)は読まない')

    // 2. latestSymbols_ と TS dailyRepresentativeStatus の完全突き合わせ
    const SYMBOL_TO_STATUS_MAP = { '○': 'present', '／': 'absent', '遅': 'late', '早': 'earlyLeave', '公': 'official', '忌': 'mourning', '停': 'suspension', '': null }
    const STATUS_TO_SYMBOL_MAP = { present: '○', absent: '／', late: '遅', earlyLeave: '早', official: '公', mourning: '忌', suspension: '停' }
    const cases = [
      { label: 'SHR欠席→2限遅刻', cols: [{ period: 0, state: 'recorded', values: ['／'] }, { period: 2, state: 'recorded', values: ['遅'] }] },
      { label: '1限出席→3限早退→4限休講欠席', cols: [{ period: 1, state: 'recorded', values: ['○'] }, { period: 3, state: 'recorded', values: ['早'] }, { period: 4, state: 'cancelled', values: ['／'] }] },
      { label: '同時限重複(出席 vs 欠席)', cols: [{ period: 2, state: 'recorded', values: ['○'] }, { period: 2, state: 'recorded', values: ['／'] }] },
      { label: '同時限重複(遅刻 vs 公欠)', cols: [{ period: 2, state: 'recorded', values: ['遅'] }, { period: 2, state: 'recorded', values: ['公'] }] },
      { label: '同時限重複(早退 vs 出席)', cols: [{ period: 2, state: 'recorded', values: ['早'] }, { period: 2, state: 'recorded', values: ['○'] }] },
      { label: '時限未設定のみの列', cols: [{ period: null, state: 'recorded', values: ['／'] }] },
      { label: '休講のみの列', cols: [{ period: 1, state: 'cancelled', values: ['／'] }] },
      { label: '空セルのみ', cols: [{ period: 1, state: 'unrecorded', values: [''] }] },
    ]
    for (const tc of cases) {
      const gasSym = latestSymbols_(tc.cols, 1)[0]
      const tsCols = tc.cols.map((c, idx) => ({
        date: D1,
        col: 3 + idx,
        period: c.period,
        subject: c.period === 0 ? 'SHR' : '数学',
        teacher: '',
        state: c.state,
        shr: c.period === 0,
        cells: c.values[0] ? { 1: { status: SYMBOL_TO_STATUS_MAP[c.values[0]], note: '' } } : {},
      }))
      const tsStatus = dailyRepresentativeStatus(tsCols, 1)
      eq(tsStatus ? STATUS_TO_SYMBOL_MAP[tsStatus] : '', gasSym, `latestSymbols_ と dailyRepresentativeStatus の一致: ${tc.label}`)
    }

    // 3. getHomeroomAttendance 引数検証・未登録 ID 拒否（openById を呼ばない）
    for (const [label, args] of [
      ['不正日付(2026-02-30)', [GROUP1_ID, '2026-02-01', '2026-02-30']],
      ['不正形式', [GROUP1_ID, '2026/12/01', '2026-12-07']],
      ['start > end', [GROUP1_ID, '2026-12-08', '2026-12-07']],
      ['32日間', [GROUP1_ID, '2026-12-01', '2027-01-01']],
    ]) {
      const env = createGasEnv()
      let threw = false
      try {
        env.call('getHomeroomAttendance', ...args)
      } catch {
        threw = true
      }
      eq(threw, true, `getHomeroomAttendance が拒否する: ${label}`)
      eq(env.stats.openByIdCalls, [], `getHomeroomAttendance(${label}): openById を呼ばない`)
    }
    {
      const env = createGasEnv()
      env.expectThrow('getHomeroomAttendance', [OTHER_GROUP_ID, '2026-12-01', '2026-12-07'], GROUP_ERR, '未登録 groupSsId を拒否')
      eq(env.stats.openByIdCalls.includes(OTHER_GROUP_ID), false, '未登録 groupSsId で組 SS を開かない')
    }

    // 4. ちょうど31日間は通る＋学年別休業・日曜行事・列のソート・teachers 表示
    {
      const termSheet = makeMockSheet('学期', [['名称', '開始日', '終了日'], ['2学期', '2026-09-01', '2026-12-31']])
      const closureSheet = makeMockSheet('休業期間', [
        ['名称', '開始日', '終了日', '1年', '2年', '3年'],
        ['1年家庭学習', '2026-12-07', '2026-12-07', true, false, false],
        ['2年家庭学習', '2026-12-08', '2026-12-08', false, true, false],
      ])
      const eventSheet = makeMockSheet('行事', [
        ['名称', '開始日', '終了日', '1年', '2年', '3年'],
        ['日曜参観', '2026-12-13', '', true, false, false],
      ])
      const env = createGasEnv({
        extraMasterSheets: [termSheet, closureSheet, eventSheet],
        holidays: [{ date: '2026-12-10', name: 'テスト祝' }],
        groupLessonCols: [
          { date: '2026-12-02', period: 1, subject: '数学', classId: CLASS1_ID, stateRaw: '', values: ['○', '／'] },
          { date: '2026-12-01', period: '', subject: '数学', classId: CLASS1_ID, stateRaw: '', values: ['○', ''] },
          { date: '2026-12-01', period: 'SHR', subject: 'SHR', classId: 'SHR', stateRaw: '未記録', values: ['', ''] },
        ],
        today: '2026-12-07',
      })
      const res = env.call('getHomeroomAttendance', GROUP1_ID, '2026-12-01', '2026-12-31')
      eq([res.startDate, res.endDate, res.students.length], ['2026-12-01', '2026-12-31', 2], 'ちょうど31日間が通る')
      eq(res.columns.map(c => [c.date, c.period, c.teacher]), [
        ['2026-12-01', 0, ''],
        ['2026-12-01', null, '田中'],
        ['2026-12-02', 1, '田中'],
      ], 'columns が日付昇順 → byPeriod_ 順で teacher 付き')
      eq(res.dayOffs['2026-12-07'], { reason: 'closure', label: '1年家庭学習' }, '1年の休業日が dayOffs に入る')
      eq(res.dayOffs['2026-12-08'], undefined, '2年の休業日は1年の dayOffs に入らない')
      eq(res.dayOffs['2026-12-10'], { reason: 'holiday', label: '祝日 テスト祝' }, '祝日が dayOffs に入る')
      eq(res.dayOffs['2026-12-13'], undefined, '日曜行事の日は登校日（キー無し）')
      eq(res.dayOffs['2026-12-20'], { reason: 'sunday', label: '日曜日' }, '行事の無い日曜は dayOffs に入る')
    }

    // 5. 祝日取得失敗時は [] としてログ出力のみ（他の予定は生きる）
    {
      const termSheet = makeMockSheet('学期', [['名称', '開始日', '終了日'], ['2学期', '2026-09-01', '2026-12-31']])
      const closureSheet = makeMockSheet('休業期間', [['名称', '開始日', '終了日', '1年', '2年', '3年'], ['1年休', '2026-12-07', '2026-12-07', true, false, false]])
      const env = createGasEnv({
        extraMasterSheets: [termSheet, closureSheet],
        holidayError: new Error('calendar down'),
        today: '2026-12-07',
      })
      const res = env.call('getHomeroomAttendance', GROUP1_ID, '2026-12-07', '2026-12-08')
      eq(res.dayOffs, { '2026-12-07': { reason: 'closure', label: '1年休' } }, '祝日失敗時も他の予定は適用')
      eq(env.stats.errorLogs.length, 1, '祝日失敗をログ出力')
    }

    // 6. 予定タブ取得失敗時は dayOffs: {} としてログ出力のみ
    {
      const badTermSheet = makeMockSheet('学期', [['名称', '開始日', '終了日'], ['2学期', '2026-09-01', '2026-12-31']])
      badTermSheet.getRange = () => { throw new Error('sheet read error') }
      const env = createGasEnv({ extraMasterSheets: [badTermSheet], today: '2026-12-07' })
      const res = env.call('getHomeroomAttendance', GROUP1_ID, '2026-12-07', '2026-12-13')
      eq(res.dayOffs, {}, '予定取得失敗時は dayOffs: {}')
      eq(env.stats.errorLogs.length, 1, '予定取得失敗をログ出力')
    }
  }
}

console.log('groupSheet: OK')
