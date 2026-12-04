import { useEffect, useState } from 'react'
import { api } from '../gas/api'
import type { BoardRow } from '../types'

interface Props {
  onSelectGroup: (groupSsId: string, gradeClass: string) => void
}

// 今日の出欠（T42）。全校の学年組を1行ずつ。行を押すとその学年組の画面（欠席連絡）が開く
export function TodayBoard({ onSelectGroup }: Props) {
  const [rows, setRows] = useState<BoardRow[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [attempt, setAttempt] = useState(0) // 再読み込みのたびに増やす

  useEffect(() => {
    let alive = true
    api.getBoard().then(
      r => alive && setRows(r),
      e => alive && setLoadError(e instanceof Error ? e.message : String(e)),
    )
    return () => { alive = false }
  }, [attempt])

  if (loadError) {
    return (
      <div className="p-4 text-center text-lg">
        <p className="text-red-500 mb-2">読み込みに失敗しました: {loadError}</p>
        <button onClick={() => { setLoadError(null); setAttempt(a => a + 1) }} className="border border-gray-300 dark:border-gray-600 dark:text-gray-300 px-4 py-2 rounded">再読み込み</button>
      </div>
    )
  }
  if (!rows) return <div className="p-4 text-gray-400 text-center text-lg">読み込み中...</div>
  if (rows.length === 0) return <div className="p-4 text-gray-400 text-center text-lg">クラスがありません。</div>

  return (
    <div className="p-2 overflow-x-auto">
      <table className="w-full border-collapse text-lg bg-white dark:bg-gray-800">
        <thead>
          <tr className="bg-gray-50 dark:bg-gray-700 text-left">
            {['学年組', '在籍', '欠席', '遅刻', '早退', '欠席者', '備考'].map(h => (
              <th key={h} className="border border-gray-400 dark:border-gray-600 px-3 py-2 whitespace-nowrap">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.groupSsId} onClick={() => onSelectGroup(r.groupSsId, r.gradeClass)} className="cursor-pointer active:bg-gray-100 dark:active:bg-gray-700">
              <td className="border border-gray-400 dark:border-gray-600 px-3 py-3 font-bold whitespace-nowrap">
                {/* 行全体が押せる。キーボードや読み上げ用にボタンも置く（押下は行の onClick に伝わる） */}
                <button type="button">{r.gradeClass}</button>
              </td>
              {r.failed ? (
                <td colSpan={6} className="border border-gray-400 dark:border-gray-600 px-3 py-3 text-red-600 dark:text-red-400">読めませんでした</td>
              ) : (
                <>
                  <td className="border border-gray-400 dark:border-gray-600 px-3 py-3">{r.enrolled}</td>
                  <td className="border border-gray-400 dark:border-gray-600 px-3 py-3">{r.absent}</td>
                  <td className="border border-gray-400 dark:border-gray-600 px-3 py-3">{r.late}</td>
                  <td className="border border-gray-400 dark:border-gray-600 px-3 py-3">{r.earlyLeave}</td>
                  <td className="border border-gray-400 dark:border-gray-600 px-3 py-3">{r.absentees.map(s => `${s.number} ${s.name}`).join('、')}</td>
                  <td className="border border-gray-400 dark:border-gray-600 px-3 py-3">{r.noteCount > 0 ? r.noteCount : ''}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
