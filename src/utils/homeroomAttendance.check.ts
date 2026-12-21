// node src/utils/homeroomAttendance.check.ts
import {
  buildMonthView,
  buildWeekView,
  countMonthlySummary,
  dailyRepresentativeStatus,
  formatMonthLabel,
  formatMonthlyCopyColumn,
  formatWeekLabel,
  homeroomGroupOptions,
  monthRange,
  resolveInitialGroupSsId,
  shiftMonth,
  shiftWeek,
  weekDaysToShow,
  weekFetchRange,
  weekMonday,
} from './homeroomAttendance.ts'
import type { AttendanceStatus, HomeroomColumn, SchoolClass, Student } from '../types/index.ts'
import type { SchoolDayOff } from './remainingLessons.ts'

const eq = (actual: unknown, expected: unknown, label: string) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  }
}

const makeCol = (
  over: Partial<HomeroomColumn> & { date: string; period: number | null },
): HomeroomColumn => ({
  col: over.col ?? 3,
  subject: over.subject ?? (over.period === 0 ? 'SHR' : '数学'),
  teacher: over.teacher ?? '',
  state: over.state ?? 'recorded',
  shr: over.shr ?? over.period === 0,
  cells: over.cells ?? {},
  ...over,
})

function cell(status: AttendanceStatus | null, note = '') {
  return { status, note }
}

// --- 学年組オプションの重複排除・ソート・初期選択 ---
{
  const cls = (id: string, gradeClass: string, teacher = '田中'): SchoolClass => ({
    id,
    gradeClass,
    subject: '数学',
    teacher,
    sortOrder: 0,
    createdAt: '',
    timetable: '',
  })
  const opts = homeroomGroupOptions([
    cls('g2:math', '2-1', '佐藤'),
    cls('g10:math', '10-1', '鈴木'),
    cls('g1:math', '1-1', '田中'),
    cls('g1:eng', '1-1', '高橋'),
  ])
  eq(opts, [
    { groupSsId: 'g1', gradeClass: '1-1' },
    { groupSsId: 'g2', gradeClass: '2-1' },
    { groupSsId: 'g10', gradeClass: '10-1' },
  ], '全 classes から重複排除して学年組順')
  eq(resolveInitialGroupSsId(opts, 'g2'), 'g2', '保存済みの groupSsId が一覧にあればそれを返す')
  eq(resolveInitialGroupSsId(opts, 'missing'), 'g1', '保存済みが一覧に無ければ先頭を返す')
  eq(resolveInitialGroupSsId(opts, null), 'g1', '未保存なら先頭を返す')
  eq(resolveInitialGroupSsId([], 'g1'), null, '一覧が空なら null')
}

// --- 週の範囲計算（月・水・土・日曜起点、前週・翌週） ---
{
  // 2026-12-21 は月曜、2026-12-23 は水曜、2026-12-26 は土曜、2026-12-27 は日曜
  for (const d of ['2026-12-21', '2026-12-23', '2026-12-26', '2026-12-27']) {
    eq(weekMonday(d), '2026-12-21', `週の月曜 (${d})`)
    eq(weekFetchRange(d), { startDate: '2026-12-21', endDate: '2026-12-27' }, `週の取得範囲 (${d})`)
  }
  eq(shiftWeek('2026-12-27', -1), '2026-12-14', '日曜起点から前週で7日前（月曜）')
  eq(shiftWeek('2026-12-21', 1), '2026-12-28', '翌週で7日後（月曜）')
  eq(formatWeekLabel(['2026-12-21', '2026-12-26']), '2026年12月21日〜12月26日', '同年週ラベル')
  eq(formatWeekLabel(['2026-12-28', '2027-01-02']), '2026年12月28日〜2027年1月2日', '年またぎ週ラベル')

  // 日曜の条件付き表示
  const sunOff: Record<string, SchoolDayOff> = { '2026-12-27': { reason: 'sunday', label: '日曜日' } }
  eq(
    weekDaysToShow('2026-12-21', [], sunOff),
    ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26'],
    '日曜が非登校で列も無い → 月〜土の6日間',
  )
  eq(
    weekDaysToShow('2026-12-21', [makeCol({ date: '2026-12-27', period: 1 })], sunOff).length,
    7,
    '日曜にシート上の列がある → 7日目として日曜を含む',
  )
  eq(
    weekDaysToShow('2026-12-21', [], {}),
    ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27'],
    '日曜が登校日（!dayOffs[sunday]） → 7日目として日曜を含む',
  )
  eq(
    weekDaysToShow('2026-12-21', [], { '2026-12-27': { reason: 'noTerms', label: '学期が未登録' } }).length,
    6,
    'noTerms のときは日曜を登校日扱いにしない（6日間）',
  )
}

// --- 月の範囲計算（2月・閏年・4月・12月・年またぎ） ---
{
  const feb26 = monthRange({ year: 2026, month: 2 })
  eq([feb26.startDate, feb26.endDate, feb26.days.length, feb26.days[0].weekday], ['2026-02-01', '2026-02-28', 28, '日'], '平年2月')
  const feb24 = monthRange({ year: 2024, month: 2 })
  eq([feb24.startDate, feb24.endDate, feb24.days.length, feb24.days[28].weekday], ['2024-02-01', '2024-02-29', 29, '木'], '閏年2月')
  const apr26 = monthRange({ year: 2026, month: 4 })
  eq([apr26.startDate, apr26.endDate, apr26.days.length, apr26.days[0].weekday], ['2026-04-01', '2026-04-30', 30, '水'], '4月（30日）')
  const dec26 = monthRange({ year: 2026, month: 12 })
  eq([dec26.startDate, dec26.endDate, dec26.days.length, dec26.days[30].weekday], ['2026-12-01', '2026-12-31', 31, '木'], '12月（31日）')
  eq(shiftMonth({ year: 2026, month: 12 }, 1), { year: 2027, month: 1 }, '12月→翌月で年またぎ')
  eq(shiftMonth({ year: 2026, month: 1 }, -1), { year: 2025, month: 12 }, '1月→前月で年またぎ')
  eq(formatMonthLabel({ year: 2026, month: 12 }), '2026年12月', '月ラベル')
}

// --- 1日代表記号（SHR 欠席→2限遅刻、1限出席→3限早退、同時限重複、休講列、時限未設定のみ） ---
{
  const D = '2026-12-21'
  eq(
    dailyRepresentativeStatus([
      makeCol({ date: D, period: 0, col: 3, cells: { 1: cell('absent') } }),
      makeCol({ date: D, period: 2, col: 4, cells: { 1: cell('late') } }),
    ], 1),
    'late',
    'SHR 欠席 → 2限 遅刻 = 遅刻',
  )
  eq(
    dailyRepresentativeStatus([
      makeCol({ date: D, period: 1, col: 3, cells: { 1: cell('present') } }),
      makeCol({ date: D, period: 3, col: 4, cells: { 1: cell('earlyLeave') } }),
      makeCol({ date: D, period: 4, col: 5, state: 'cancelled', cells: { 1: cell('absent') } }),
    ], 1),
    'earlyLeave',
    '1限出席 → 3限早退 → 4限休講欠席 = 早退',
  )
  eq(
    dailyRepresentativeStatus([
      makeCol({ date: D, period: 2, col: 3, cells: { 1: cell('present') } }),
      makeCol({ date: D, period: 2, col: 4, cells: { 1: cell('absent') } }),
    ], 1),
    'absent',
    '同時限重複: 欠席 > 出席',
  )
  eq(
    dailyRepresentativeStatus([
      makeCol({ date: D, period: null, col: 3, cells: { 1: cell('absent') } }),
    ], 1),
    null,
    '時限未設定（period === null）のみの列は代表記号なし',
  )
}

// --- 月計（出席に遅刻・早退を含む） ---
{
  const statuses: (AttendanceStatus | null)[] = [
    ...Array(10).fill('present'),
    ...Array(2).fill('late'),
    'earlyLeave',
    'absent',
    'absent',
    'official',
    'mourning',
    'suspension',
    null,
  ]
  eq(
    countMonthlySummary(statuses),
    { present: 13, absent: 2, late: 2, earlyLeave: 1, official: 1, mourning: 1, suspension: 1 },
    '出席=10+2+1=13、遅刻=2、早退=1（内数）',
  )
}

// --- 非登校日の手動記録・休講備考・日別合計・クラス合計・列コピー ---
{
  const students: Student[] = [
    { number: 2, name: 'い' },
    { number: 1, name: 'あ' },
    { number: 3, name: 'う' },
  ]
  const days = monthRange({ year: 2026, month: 12 }).days.slice(0, 4) // 12/1〜12/4
  const dayOffs: Record<string, SchoolDayOff> = {
    '2026-12-03': { reason: 'closure', label: '家庭学習日' },
  }
  const cols: HomeroomColumn[] = [
    // 12/1: 1番=出席、2番=遅刻、3番=欠席
    makeCol({
      date: '2026-12-01',
      period: 1,
      col: 3,
      cells: { 1: cell('present'), 2: cell('late', '電車遅延'), 3: cell('absent') },
    }),
    // 12/2: 休講列にだけ備考がある（1番）
    makeCol({
      date: '2026-12-02',
      period: 1,
      col: 4,
      state: 'cancelled',
      cells: { 1: cell('absent', '休講メモ') },
    }),
    // 12/3: 非登校日に手動記録（1番=早退、2番=公欠）
    makeCol({
      date: '2026-12-03',
      period: 1,
      col: 5,
      cells: { 1: cell('earlyLeave'), 2: cell('official') },
    }),
    // 12/4: 時限未設定にだけ値がある（1番=欠席）
    makeCol({
      date: '2026-12-04',
      period: null,
      col: 6,
      cells: { 1: cell('absent') },
    }),
  ]
  const mv = buildMonthView(days, students, cols, dayOffs)
  eq(mv.hasNoTerms, false, 'noTerms 無し')
  eq(mv.dayOffBand['2026-12-03'], { reason: 'closure', label: '家庭学習日' }, '非登校日はグレー帯')
  // 非登校日の手動記録が代表記号・月計・日別合計に入る
  eq(mv.cellsByStudent[1]['2026-12-03'].status, 'earlyLeave', '非登校日の手動記録（早退）')
  eq(mv.dailyTotals['2026-12-03'], { presentCount: 1, absentCount: 0 }, '非登校日の日別合計（早退は出席人数に含む）')
  // 12/1 の日別合計: 出席+遅刻=2、欠席=1
  eq(mv.dailyTotals['2026-12-01'], { presentCount: 2, absentCount: 1 }, '遅刻も出席人数に数える')
  // 12/2（休講のみ）: 代表記号なし、日別合計は null、備考目印・タップ対象とも false
  eq(mv.dailyTotals['2026-12-02'], { presentCount: null, absentCount: null }, '代表記号が誰にも無い日は null')
  eq(mv.cellsByStudent[1]['2026-12-02'], { status: null, hasNote: false, interactive: false }, '休講列だけの備考は目印もタップ対象も無し')
  // 12/4（時限未設定のみ）: 代表記号は null、ただしタップ対象は true
  eq(mv.cellsByStudent[1]['2026-12-04'], { status: null, hasNote: false, interactive: true }, '時限未設定の列に値がある日は代表記号 null だがタップ可能')
  eq(mv.dailyTotals['2026-12-04'], { presentCount: null, absentCount: null }, '時限未設定のみの日の日別合計は null')
  // 備考あり目印
  eq(mv.cellsByStudent[2]['2026-12-01'].hasNote, true, '通常列の備考あり')
  // クラス合計 = 全生徒の月計の和
  eq(mv.classTotals, { present: 3, absent: 1, late: 1, earlyLeave: 1, official: 1, mourning: 0, suspension: 0 }, 'クラス合計は全生徒月計の和')
  // 列コピー文字列（出席番号順: 1, 2, 3、見出しなし、0 も '0'）
  eq(formatMonthlyCopyColumn(students, mv.summaryByStudent, 'present'), '2\n1\n0', '出席列のコピー文字列（番号順・0も出力）')
  eq(formatMonthlyCopyColumn(students, mv.summaryByStudent, 'absent'), '0\n0\n1', '欠席列のコピー文字列')

  // noTerms が含まれる場合、グレー帯にせず hasNoTerms=true
  const mvNoTerms = buildMonthView(days.slice(0, 1), students, [], { '2026-12-01': { reason: 'noTerms', label: '学期が未登録' } })
  eq([mvNoTerms.hasNoTerms, mvNoTerms.dayOffBand['2026-12-01']], [true, null], 'noTerms はグレー帯にせずフラグだけ立てる')
}

// --- 週間ビューのデータ組み立て ---
{
  const students: Student[] = [{ number: 1, name: 'あ' }]
  const days = ['2026-12-21', '2026-12-22', '2026-12-23']
  const dayOffs: Record<string, SchoolDayOff> = {
    '2026-12-22': { reason: 'holiday', label: '祝日 テスト' },
    '2026-12-23': { reason: 'noTerms', label: '学期が未登録' },
  }
  const cols: HomeroomColumn[] = [
    makeCol({ date: '2026-12-21', period: null, col: 6, cells: { 1: cell('present', '未設定メモ') } }),
    makeCol({ date: '2026-12-21', period: 2, col: 4, cells: { 1: cell('late', '保健室') } }),
    makeCol({ date: '2026-12-21', period: 0, col: 3, cells: { 1: cell('absent', '風邪') } }),
    makeCol({ date: '2026-12-21', period: 3, col: 5, state: 'cancelled', cells: { 1: cell('absent', '休講メモ') } }),
  ]
  const week = buildWeekView(days, students, cols, dayOffs)
  eq(week.length, 3, '列がない日もスロットが維持される')
  eq(week[0].columns.map(c => c.period), [0, 2, 3, null], 'SHR → 1..7限 → 時限未設定 の順')
  eq(week[0].notesByStudent[1], ['SHR: 風邪', '2限: 保健室', '時限？: 未設定メモ'], '備考は時限ラベルつきで集約し、休講列は除く')
  eq(week[1].emptyOff, { reason: 'holiday', label: '祝日 テスト' }, '列がない非登校日は理由が入る')
  eq(week[2].emptyOff, null, 'noTerms の日は emptyOff を出さない')
}

console.log('homeroomAttendance: OK')
