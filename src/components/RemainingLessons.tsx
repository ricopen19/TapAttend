import { useSchedule } from '../hooks/useSchedule'
import { formatRemaining, remainingLessons } from '../utils/remainingLessons'

const todayYmd = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// 「学年末試験まで あと12回」。予定の取得中・失敗中・対象の試験なしのときは何も出さない（失敗はサーバ側で原因が分かる）。
export function RemainingLessons({ timetable, gradeClass, showNoExam = false, className = '' }: {
  timetable: string
  gradeClass: string
  showNoExam?: boolean // 時間割はあるが対象の試験がこの先に無いとき「次の試験が未登録」を出す（クラス一覧用）
  className?: string
}) {
  const { schedule } = useSchedule()
  const grade = parseInt(gradeClass, 10) // 先頭の数字＝学年（サーバの gradeOf_ と同じ規則）
  if (!schedule || Number.isNaN(grade)) return null
  const r = remainingLessons(timetable, grade, todayYmd(), schedule)
  const text = r.kind === 'none' && showNoExam ? '次の試験が未登録' : formatRemaining(r)
  return text ? <span className={`text-xs text-gray-500 dark:text-gray-400 ${className}`}>{text}</span> : null
}
