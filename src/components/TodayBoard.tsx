import { Fragment, useEffect, useState } from 'react'
import { api } from '../gas/api'
import type { BoardInit, BoardRowData } from '../types'
import { boardAllOffMessage, gradeOf, gradesOf, planBoardLoad, subtotalOf, unrecordedWithShr } from '../utils/boardRow'

interface Props {
  onSelectGroup: (groupSsId: string, gradeClass: string) => void
}

const MAX_PARALLEL = 6 // GAS が同時に実行できる数には上限があるので、学年組の読み込みは6件ずつ
const ALL_GRADES = '全校'
const cell = 'border border-gray-400 dark:border-gray-600 px-3 py-3'
const dash = (n: number | null | undefined) => n ?? '—' // 今日の値が誰にも無いときは 0 と出さない

// 今日の出欠。全校の学年組を1行ずつ。getBoardInit で一覧と登校日判定を受け取り、登校している学年の組だけ並列で読み込む。行を押すとその学年組の画面（欠席連絡）が開く
export function TodayBoard({ onSelectGroup }: Props) {
  const [boardInit, setBoardInit] = useState<BoardInit | null>(null)
  const [rows, setRows] = useState<Record<string, BoardRowData | null>>({}) // 学年組 → 中身。null は読めなかった行、キーが無いのは読み込み中
  const [selectedGrade, setSelectedGrade] = useState(() => localStorage.getItem('tapattend-board-grade') || ALL_GRADES) // 開き直しても同じ学年を出す
  const [loadError, setLoadError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0) // 再読み込みのたびに増やす

  useEffect(() => {
    let alive = true
    const setRow = (groupSsId: string, row: BoardRowData | null) => alive && setRows(prev => ({ ...prev, [groupSsId]: row }))
    api.getBoardInit().then(
      init => {
        if (!alive) return
        setBoardInit(init)
        const plan = planBoardLoad(init.groups, init.dayStatus)
        if (plan.allOff) return
        const queue = [...plan.groupsToLoad]
        const next = () => { // 1件終わるたびに次を呼ぶ
          const g = queue.shift()
          if (!g || !alive) return
          api.getBoardRow(g.groupSsId, g.teachers).then(row => setRow(g.groupSsId, row), () => setRow(g.groupSsId, null)).finally(next)
        }
        for (let i = 0; i < Math.min(MAX_PARALLEL, plan.groupsToLoad.length); i++) next()
      },
      e => alive && setLoadError(e instanceof Error ? e.message : String(e)),
    )
    return () => { alive = false }
  }, [attempt])

  if (loadError) {
    return (
      <div className="p-4 text-center text-lg">
        <p className="text-red-500 mb-2">読み込みに失敗しました: {loadError}</p>
        <button
          onClick={() => { setLoadError(null); setBoardInit(null); setRows({}); setAttempt(a => a + 1) }}
          className="border border-gray-300 dark:border-gray-600 dark:text-gray-300 px-4 py-2 rounded"
        >
          再読み込み
        </button>
      </div>
    )
  }
  if (!boardInit) return <div className="p-4 text-gray-400 text-center text-lg">読み込み中...</div>
  const { groups, dayStatus } = boardInit
  if (groups.length === 0) return <div className="p-4 text-gray-400 text-center text-lg">クラスがありません。</div>

  const plan = planBoardLoad(groups, dayStatus)
  if (plan.allOff) {
    return (
      <div className="p-6 text-center text-lg text-gray-600 dark:text-gray-300">
        {boardAllOffMessage(plan.allOff)}
      </div>
    )
  }

  const grades = gradesOf(groups.map(g => g.gradeClass))
  const shown = grades.includes(selectedGrade) ? selectedGrade : ALL_GRADES // 覚えていた学年が無くなっていたら全校
  const chooseGrade = (grade: string) => { setSelectedGrade(grade); localStorage.setItem('tapattend-board-grade', grade) }

  return (
    <div className="p-2 overflow-x-auto">
      <div className="flex gap-2 mb-2 flex-wrap">
        {[ALL_GRADES, ...grades].map(grade => (
          <button
            key={grade}
            onClick={() => chooseGrade(grade)}
            className={`px-4 py-2 rounded text-lg font-medium border ${shown === grade ? 'bg-blue-600 text-white border-blue-600' : 'border-gray-300 dark:border-gray-600 dark:text-gray-300'}`}
          >
            {grade}
          </button>
        ))}
      </div>
      <table className="w-full border-collapse text-lg bg-white dark:bg-gray-800">
        <thead>
          <tr className="bg-gray-50 dark:bg-gray-700 text-left">
            {['学年組', '在籍', '確認済み', '欠席', '遅刻', '早退', '欠席者', '未記録', '備考'].map(h => (
              <th key={h} className="border border-gray-400 dark:border-gray-600 px-3 py-2 whitespace-nowrap">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {(shown === ALL_GRADES ? grades : [shown]).map(grade => {
            const members = groups.filter(g => gradeOf(g.gradeClass) === grade)
            const gradeOff = plan.offByGrade[grade]
            if (gradeOff) {
              return (
                <Fragment key={grade}>
                  {members.map(g => (
                    <tr key={g.groupSsId} className="text-gray-500 dark:text-gray-400">
                      <td className={`${cell} font-bold whitespace-nowrap`}>{g.gradeClass}</td>
                      <td colSpan={8} className={cell}>休業日（{gradeOff.label}）</td>
                    </tr>
                  ))}
                </Fragment>
              )
            }
            const shrDay = plan.shrDayByGrade[grade] ?? false
            const sub = subtotalOf(members.map(g => rows[g.groupSsId]))
            return (
              <Fragment key={grade}>
                {members.map(g => {
                  const r = rows[g.groupSsId]
                  return (
                    <tr key={g.groupSsId} onClick={() => onSelectGroup(g.groupSsId, g.gradeClass)} className="cursor-pointer active:bg-gray-100 dark:active:bg-gray-700">
                      <td className={`${cell} font-bold whitespace-nowrap`}>
                        {/* 行全体が押せる。キーボードや読み上げ用にボタンも置く（押下は行の onClick に伝わる） */}
                        <button type="button">{g.gradeClass}</button>
                      </td>
                      {r === undefined ? (
                        <td colSpan={8} className={`${cell} text-gray-400`}>読み込み中…</td>
                      ) : r === null ? (
                        <td colSpan={8} className={`${cell} text-red-600 dark:text-red-400`}>読めませんでした</td>
                      ) : (
                        <>
                          <td className={cell}>{r.enrolled}</td>
                          <td className={`${cell} whitespace-nowrap`}>{r.confirmed}/{r.enrolled}</td>
                          <td className={cell}>{dash(r.absent)}</td>
                          <td className={cell}>{dash(r.late)}</td>
                          <td className={cell}>{dash(r.earlyLeave)}</td>
                          <td className={cell}>{r.absentees.map(s => `${s.number} ${s.name}`).join('、')}</td>
                          <td className={cell}>{unrecordedWithShr(r, shrDay).join('、')}</td>
                          <td className={cell}>{r.noteCount > 0 ? r.noteCount : ''}</td>
                        </>
                      )}
                    </tr>
                  )
                })}
                {/* 学年の小計。読み込み中・読めなかった行があるうちは「…」 */}
                <tr className="bg-gray-50 dark:bg-gray-700 font-bold">
                  <td className={`${cell} whitespace-nowrap`}>{grade} 小計</td>
                  <td className={cell}>{sub ? sub.enrolled : '…'}</td>
                  <td className={`${cell} whitespace-nowrap`}>{sub ? `${sub.confirmed}/${sub.enrolled}` : '…'}</td>
                  <td className={cell}>{sub ? dash(sub.absent) : '…'}</td>
                  <td className={cell}>{sub ? dash(sub.late) : '…'}</td>
                  <td className={cell}>{sub ? dash(sub.earlyLeave) : '…'}</td>
                  <td colSpan={3} className={cell} />
                </tr>
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
