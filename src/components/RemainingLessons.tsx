import { useState } from 'react'
import { useSchedule } from '../hooks/useSchedule'
import { formatLesson, formatRemaining, formatSkipped, remainingLessons } from '../utils/remainingLessons'

const todayYmd = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// 「学年末試験まで あと12回」。回数があるときはタップで内訳（数えた授業日と、数えなかった祝日・休業期間）を開く。予定の取得中・失敗中・対象の試験なしのときは何も出さない（失敗はサーバ側で原因が分かる）。
export function RemainingLessons({ timetable, gradeClass, showNoExam = false, className = '' }: {
  timetable: string
  gradeClass: string
  showNoExam?: boolean // 時間割はあるが対象の試験がこの先に無いとき「次の試験が未登録」を出す（クラス一覧用）
  className?: string
}) {
  const { schedule } = useSchedule()
  const [open, setOpen] = useState(false)
  const grade = parseInt(gradeClass, 10) // 先頭の数字＝学年（サーバの gradeOf_ と同じ規則）
  if (!schedule || Number.isNaN(grade)) return null
  const r = remainingLessons(timetable, grade, todayYmd(), schedule)
  if (r.kind === 'ok') {
    return (
      <>
        <button
          onClick={() => setOpen(true)}
          className={`text-base text-blue-700 dark:text-blue-300 underline underline-offset-2 text-left py-1 ${className}`}
        >
          {formatRemaining(r)} ›
        </button>
        {open && (
          <div className="fixed inset-0 bg-black/30 flex items-center justify-center z-50" onClick={() => setOpen(false)}>
            <div role="dialog" aria-modal="true" className="bg-white dark:bg-gray-800 dark:text-gray-100 rounded-lg p-4 w-[28rem] max-w-[92vw] max-h-[85vh] flex flex-col shadow-lg" onClick={e => e.stopPropagation()}>
              <div className="flex items-center justify-between mb-2">
                <h3 className="font-bold text-lg">{formatRemaining(r)}</h3>
                <button onClick={() => setOpen(false)} className="border border-gray-300 dark:border-gray-600 rounded px-4 py-2 text-base">閉じる</button>
              </div>
              <div className="overflow-y-auto text-base">
                <h4 className="font-bold mt-1 mb-1">数えた授業日（{r.lessons.length}回）</h4>
                <ul>{r.lessons.map(l => <li key={`${l.date}-${l.period}`} className="py-0.5">{formatLesson(l)}</li>)}</ul>
                {r.skipped.length > 0 && (
                  <>
                    <h4 className="font-bold mt-4 mb-1 text-gray-500 dark:text-gray-400">数えなかった日</h4>
                    <ul className="text-gray-500 dark:text-gray-400">{r.skipped.map(x => <li key={`${x.reason}-${x.start}-${x.name}`} className="py-0.5">{formatSkipped(x)}</li>)}</ul>
                  </>
                )}
              </div>
            </div>
          </div>
        )}
      </>
    )
  }
  const text = r.kind === 'none' && showNoExam ? '次の試験が未登録' : formatRemaining(r)
  return text ? <span className={`text-xs text-gray-500 dark:text-gray-400 ${className}`}>{text}</span> : null
}
