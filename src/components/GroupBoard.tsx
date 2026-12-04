import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../gas/api'
import { STATUS_CONFIG, STATUS_CYCLE, periodLabel } from '../types'
import type { AttendanceStatus, BoardGroup } from '../types'
import { formatMd } from '../utils/remainingLessons'

interface Props {
  groupSsId: string
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))

// 学年組の画面（T42）。今日の SHR の列に、担任が欠席連絡（欠席・公欠・忌引・出停など）を入れる。
// 入力は出席簿と同じ（生徒を選んで下のバーで状態を押す）。下側に、今日の全教科・SHR の備考を読むだけで出す
export function GroupBoard({ groupSsId }: Props) {
  const [group, setGroup] = useState<BoardGroup | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [isLocked, setIsLocked] = useState(true)
  const [busy, setBusy] = useState(false)
  const [selRow, setSelRow] = useState<number | null>(null)
  // google.script.run は呼び出し順を保証しないので、保存は前の保存が終わってから送る（失敗は読み直して戻す）
  const saveChain = useRef<Promise<void>>(Promise.resolve())

  const load = useCallback(async () => {
    setLoadError(null)
    try {
      setGroup(await api.getBoardGroup(groupSsId))
    } catch (e) {
      setLoadError(errorText(e))
    }
  }, [groupSsId])

  useEffect(() => { load() }, [load])

  const lesson = group?.lesson ?? null
  const editable = !isLocked && !busy && lesson !== null && lesson.state !== 'cancelled'

  const setStatus = (number: number, status: AttendanceStatus) => {
    if (!editable) return
    const note = group?.cells[number]?.note ?? ''
    setGroup(prev => prev && { ...prev, cells: { ...prev.cells, [number]: { status, note } } })
    setSelRow(null)
    saveChain.current = saveChain.current
      .then(() => api.saveBoardEdits(groupSsId, [{ number, date: lesson.date, period: lesson.period, status, note }]))
      .catch(async e => {
        alert('欠席連絡の保存に失敗しました。画面を読み直します: ' + errorText(e))
        await load()
      })
  }

  const record = async () => {
    if (!editable || lesson.state !== 'unrecorded') return
    setBusy(true)
    setSelRow(null)
    try {
      await saveChain.current
      await api.recordShr(groupSsId, lesson.date)
    } catch (e) {
      alert('SHR の記録に失敗しました: ' + errorText(e))
    } finally {
      await load() // 他の端末で記録されていた場合も、サーバの内容どおりに表示する
      setBusy(false)
    }
  }

  if (loadError) {
    return (
      <div className="p-4 text-center text-lg">
        <p className="text-red-500 mb-2">読み込みに失敗しました: {loadError}</p>
        <button onClick={load} className="border border-gray-300 dark:border-gray-600 dark:text-gray-300 px-4 py-2 rounded">再読み込み</button>
      </div>
    )
  }
  if (!group) return <div className="p-4 text-gray-400 text-center text-lg">読み込み中...</div>

  const selStudent = group.students.find(s => s.number === selRow)

  return (
    <div className={`p-2 text-lg ${isLocked ? '' : 'pb-72'}`}>
      <div className="flex gap-3 mb-2 items-center flex-wrap">
        <span className="font-bold">
          {lesson ? `${formatMd(lesson.date)}SHR${lesson.state === 'unrecorded' ? '（未記録）' : ''}` : '今日は SHR の列がありません（学期の外・祝日・休業期間・日曜）'}
        </span>
        <button
          onClick={() => { setSelRow(null); setIsLocked(!isLocked) }}
          className={`ml-auto px-4 py-2 rounded font-medium border ${
            isLocked ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300 border-amber-300 dark:border-amber-600' : 'border-gray-300 dark:border-gray-600 dark:text-gray-300'
          }`}
        >
          {isLocked ? '閲覧専用' : '編集可'}
        </button>
      </div>

      {group.students.length === 0 && <p className="text-gray-400 text-center py-8">生徒がいません。</p>}
      <ul className="border border-gray-400 dark:border-gray-600 rounded bg-white dark:bg-gray-800 divide-y divide-gray-300 dark:divide-gray-700">
        {group.students.map(s => {
          const status = group.cells[s.number]?.status ?? null
          const faint = lesson?.state === 'unrecorded' && !status // 未記録の SHR で値の無い生徒は出席を薄く見せる（記録するまで確定しない）
          const shown = status ?? (faint ? 'present' : null)
          return (
            <li key={s.number}>
              <button
                type="button"
                disabled={!editable}
                onClick={() => setSelRow(s.number)}
                className={`w-full flex items-center gap-3 px-3 py-3 text-left min-h-[56px] ${selRow === s.number ? 'bg-blue-100 dark:bg-blue-900/40' : ''}`}
              >
                <span className="w-10 text-gray-500 dark:text-gray-400">{s.number}</span>
                <span className="flex-1">{s.name}</span>
                {shown && (
                  <span className={`px-3 py-1 rounded font-medium ${STATUS_CONFIG[shown].color} ${faint ? 'opacity-40' : ''}`}>
                    {STATUS_CONFIG[shown].symbol} {STATUS_CONFIG[shown].label}
                  </span>
                )}
              </button>
            </li>
          )
        })}
      </ul>

      <h2 className="font-bold mt-4 mb-1">今日の備考</h2>
      {group.notes.length === 0 ? (
        <p className="text-gray-500 dark:text-gray-400">今日の備考はありません</p>
      ) : (
        <ul className="border border-gray-400 dark:border-gray-600 rounded bg-white dark:bg-gray-800 divide-y divide-gray-300 dark:divide-gray-700">
          {group.notes.map(n => (
            <li key={`${n.period}-${n.subject}-${n.number}`} className="px-3 py-2">
              <span className="font-medium mr-3">{periodLabel(n.period)} {n.subject} {n.number}番 {n.name}</span>{n.note}
            </li>
          ))}
        </ul>
      )}

      {/* 入力バー（出席簿と同じ形） */}
      {!isLocked && (
        <div className="fixed bottom-0 inset-x-0 z-40 bg-white dark:bg-gray-800 border-t-2 border-blue-500 shadow-2xl p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div className="text-xl font-bold mb-2 text-center dark:text-gray-100">
            {selStudent ? `${selStudent.number}番 ${selStudent.name}` : '生徒を選んでください'}
          </div>
          {lesson?.state === 'unrecorded' && (
            <button
              onClick={record}
              disabled={!editable}
              className="w-full min-h-[64px] mb-2 rounded-lg bg-blue-600 text-white text-xl font-bold disabled:opacity-40 active:opacity-70"
            >
              SHR を記録（残りを出席に）
            </button>
          )}
          <div className="grid grid-cols-7 gap-2">
            {STATUS_CYCLE.map(status => (
              <button
                key={status}
                disabled={!editable || selRow === null}
                onClick={() => selRow !== null && setStatus(selRow, status)}
                className={`flex flex-col items-center justify-center min-h-[64px] rounded-lg font-medium disabled:opacity-30 active:opacity-70 ${STATUS_CONFIG[status].color}`}
              >
                <span className="text-2xl leading-tight">{STATUS_CONFIG[status].symbol}</span>
                <span className="text-sm leading-tight">{STATUS_CONFIG[status].label}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
