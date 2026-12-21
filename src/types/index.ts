import type { SchoolDayOff } from '../utils/remainingLessons'

export type AttendanceStatus =
  | 'present'    // 出席
  | 'absent'     // 欠席
  | 'late'       // 遅刻
  | 'earlyLeave' // 早退
  | 'official'   // 公欠
  | 'mourning'   // 忌引
  | 'suspension' // 出停

export interface SchoolClass {
  id: string // GAS上のシート名
  gradeClass: string // 学年組（名簿マスタのシート名と一致）
  subject: string // 教科名
  teacher: string // 担当教員名（空文字＝未設定）
  sortOrder: number
  createdAt: string
  timetable: string // `月1,水3` 形式（空文字＝未設定）
}

export interface Student {
  number: number // 出席番号（名簿マスタ由来、キー）
  name: string
}

// 授業日 = 日付＋時限。period が null は「時限未設定」（学年組出席簿への移行でしか生まれない）、0 は SHR（1限より前。学年組の画面だけに出る）
export interface Lesson {
  date: string // yyyy-MM-dd
  period: number | null
}

// 授業日の状態。recorded=記録済み、unrecorded=自動作成されたまま先生が「記録」していない、cancelled=休講
export type LessonState = 'recorded' | 'unrecorded' | 'cancelled'
export interface LessonInfo extends Lesson { state: LessonState }

// records / 編集のキー。Code.gs の lessonKey_ と同じ形にする
export const lessonKey = (l: Lesson) => `${l.date}#${l.period ?? ''}`

// 「12/2（水）3限」「12/2（水）時限？」の日付部分以外
export const periodLabel = (period: number | null) => (period === null ? '時限？' : period === 0 ? 'SHR' : `${period}限`)

// 日付 → 時限の順（時限未設定は同じ日の最後）
export const compareLessons = (a: Lesson, b: Lesson) =>
  a.date === b.date ? (a.period ?? 99) - (b.period ?? 99) : a.date.localeCompare(b.date)

export interface AttendanceCell {
  status: AttendanceStatus | null // null＝未記録（備考だけあるセル）
  note: string
}

// records に無いセルは未記録（空白で表し、集計に入れない）
export interface AttendanceData {
  classId: string
  students: Student[]
  lessons: LessonInfo[]
  inherited: Record<string, Record<number, AttendanceStatus>> // 未記録の授業日の lessonKey -> 引き継ぎで決まる出欠（出席番号 -> 状態。薄い表示用）
  records: Record<string, Record<number, AttendanceCell>> // lessonKey -> 出席番号 -> cell
}

// 今日の出欠。全校の表の学年組の一覧（担当教員はクラスID → 氏名）と、その1行分。
// absent・late・earlyLeave は今日の値が誰にも無いとき null か未設定（「—」と出す）
export interface BoardGroupRef { groupSsId: string; gradeClass: string; teachers: Record<string, string> }
export interface BoardDayStatus {
  allOff: SchoolDayOff | null
  byGrade: Record<string, SchoolDayOff | null>
}
export interface BoardInit {
  groups: BoardGroupRef[]
  dayStatus: BoardDayStatus
}
export interface BoardRowData {
  enrolled: number
  confirmed: number
  absent?: number | null
  late?: number | null
  earlyLeave?: number | null
  absentees: Student[]
  unrecorded: string[]
  hasShr: boolean // 今日の SHR の列があるか
  noteCount: number
}

// 学年組の画面。columns は今日の列を時限順に（SHR を含む）。入力できるのは shr の列だけ。
// notes は今日の全教科・SHR の備考（時限順・番号順。period が null は時限未設定。col は出席簿の列番号で、key に使う）
export interface BoardNote { col: number; period: number | null; subject: string; number: number; name: string; note: string }
export interface BoardColumn {
  col: number
  period: number | null
  subject: string
  teacher: string
  state: LessonState
  shr: boolean
  cells: Record<number, AttendanceCell>
}
export interface BoardGroup {
  date: string
  students: Student[]
  columns: BoardColumn[]
  notes: BoardNote[]
}

// 担任出席簿（T62）。columns は対象期間内の列（日付昇順 → 時限順）、dayOffs は非登校日だけキーを持つ
export interface HomeroomColumn extends BoardColumn {
  date: string // yyyy-MM-dd
}
export interface HomeroomAttendance {
  startDate: string
  endDate: string
  students: Student[]
  columns: HomeroomColumn[]
  dayOffs: Record<string, SchoolDayOff>
}

export interface AttendanceEdit extends Lesson {
  number: number
  status: AttendanceStatus | null
  note: string
}

// 授業日が他の端末で消された・直されたときのサーバーのエラー。Code.gs の LESSON_NOT_FOUND と同じ文字列にする
export const LESSON_NOT_FOUND = '授業日が見つかりません。画面を開き直してください。'

// 記録済み・休講の授業日を記録する、休講の列へ書き込むなど、授業日の状態が他の端末で変わっていたときのエラー。Code.gs の LESSON_STATE_CHANGED と同じ文字列にする
export const LESSON_STATE_CHANGED = '授業日の状態が他の端末で変わりました。画面を開き直してください。'

// ステータスの表示定義
export const STATUS_CONFIG: Record<AttendanceStatus, { label: string; symbol: string; color: string }> = {
  present:    { label: '出席', symbol: '○', color: 'bg-green-100 text-green-800' },
  absent:     { label: '欠席', symbol: '／', color: 'bg-red-100 text-red-800' },
  late:       { label: '遅刻', symbol: '遅', color: 'bg-yellow-100 text-yellow-800' },
  earlyLeave: { label: '早退', symbol: '早', color: 'bg-orange-100 text-orange-800' },
  official:   { label: '公欠', symbol: '公', color: 'bg-blue-100 text-blue-800' },
  mourning:   { label: '忌引', symbol: '忌', color: 'bg-purple-100 text-purple-800' },
  suspension: { label: '出停', symbol: '停', color: 'bg-gray-200 text-gray-800' },
}

// タップでサイクルする順序
export const STATUS_CYCLE: AttendanceStatus[] = [
  'present', 'absent', 'late', 'earlyLeave', 'official', 'mourning', 'suspension',
]

// 出席率計算で分母から除外するステータス
export const EXCLUDED_FROM_TOTAL: AttendanceStatus[] = ['official', 'mourning', 'suspension']
