import { useCallback, useEffect, useState } from 'react'
import { api } from '../gas/api'
import type { HomeroomAttendance as HomeroomAttendanceData } from '../types'
import { ymdTokyo } from '../utils/termStats'
import {
  formatMonthLabel,
  formatWeekLabel,
  monthOf,
  monthRange,
  shiftMonth,
  shiftWeek,
  weekDaysToShow,
  weekFetchRange,
  type HomeroomGroupOption,
  type YearMonth,
} from '../utils/homeroomAttendance'
import { HomeroomWeekView } from './HomeroomWeekView'
import { HomeroomMonthView } from './HomeroomMonthView'

type ViewMode = 'week' | 'month'

interface Props {
  groupSsId: string
  groupOptions?: HomeroomGroupOption[] // ホームから開いたときのみ渡す（学年組画面から開いたときは非表示）
  onChangeGroup?: (groupSsId: string, gradeClass: string) => void
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))

// 担任出席簿（T62）。閲覧専用画面。週間（紙の出席簿レイアウト）と月間（1日1マス＋月計＋日別合計）を切り替える。
export function HomeroomAttendance({ groupSsId, groupOptions, onChangeGroup }: Props) {
  const [today] = useState(() => ymdTokyo(new Date()))
  const [mode, setMode] = useState<ViewMode>('week')
  const [weekBase, setWeekBase] = useState(() => weekFetchRange(today).startDate)
  const [ym, setYm] = useState<YearMonth>(() => monthOf(today))
  const [dataState, setDataState] = useState<{ groupSsId: string; payload: HomeroomAttendanceData } | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  const range = mode === 'week' ? weekFetchRange(weekBase) : monthRange(ym)
  const { startDate, endDate } = range

  useEffect(() => {
    let alive = true
    api.getHomeroomAttendance(groupSsId, startDate, endDate).then(
      payload => {
        if (!alive) return
        setLoadError(null)
        setDataState({ groupSsId, payload })
      },
      e => {
        if (!alive) return
        setLoadError(errorText(e))
      },
    )
    return () => { alive = false }
  }, [groupSsId, startDate, endDate, attempt])

  const data =
    dataState &&
    dataState.groupSsId === groupSsId &&
    dataState.payload.startDate === startDate &&
    dataState.payload.endDate === endDate
      ? dataState.payload
      : null
  const dataMatchesRange = data !== null
  const loading = !loadError && !dataMatchesRange
  const weekDays = mode === 'week'
    ? weekDaysToShow(startDate, dataMatchesRange ? data.columns : [], dataMatchesRange ? data.dayOffs : {})
    : []
  const monthDays = mode === 'month' ? monthRange(ym).days : []

  const reload = useCallback(() => {
    setLoadError(null)
    setDataState(null)
    setAttempt(a => a + 1)
  }, [])

  const movePrev = () => {
    if (mode === 'week') setWeekBase(b => shiftWeek(b, -1))
    else setYm(cur => shiftMonth(cur, -1))
  }
  const moveCurrent = () => {
    if (mode === 'week') setWeekBase(weekFetchRange(today).startDate)
    else setYm(monthOf(today))
  }
  const moveNext = () => {
    if (mode === 'week') setWeekBase(b => shiftWeek(b, 1))
    else setYm(cur => shiftMonth(cur, 1))
  }

  return (
    <div className="p-2 space-y-2">
      {/* 上部バー */}
      <div className="flex flex-wrap items-center gap-2 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-3 py-2">
        {groupOptions && groupOptions.length > 0 && onChangeGroup && (
          <select
            aria-label="学年組を選択"
            value={groupSsId}
            onChange={e => {
              const next = groupOptions.find(o => o.groupSsId === e.target.value)
              if (next) onChangeGroup(next.groupSsId, next.gradeClass)
            }}
            className="border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded px-2 py-1.5 text-sm font-medium"
          >
            {groupOptions.map(o => (
              <option key={o.groupSsId} value={o.groupSsId}>{o.gradeClass}</option>
            ))}
          </select>
        )}

        <div className="flex rounded border border-gray-300 dark:border-gray-600 overflow-hidden text-sm">
          {(['week', 'month'] as const).map(v => (
            <button
              key={v}
              type="button"
              aria-pressed={mode === v}
              onClick={() => setMode(v)}
              className={`px-3 py-1.5 font-medium ${
                mode === v
                  ? 'bg-blue-600 text-white'
                  : 'text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700'
              }`}
            >
              {v === 'week' ? '週間' : '月間'}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5 text-sm">
          <button
            type="button"
            onClick={movePrev}
            className="px-2.5 py-1.5 rounded border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700"
          >
            {mode === 'week' ? '← 前週' : '← 前月'}
          </button>
          <button
            type="button"
            onClick={moveCurrent}
            className="px-2.5 py-1.5 rounded border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700"
          >
            {mode === 'week' ? '今週' : '今月'}
          </button>
          <button
            type="button"
            onClick={moveNext}
            className="px-2.5 py-1.5 rounded border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700"
          >
            {mode === 'week' ? '翌週 →' : '翌月 →'}
          </button>
        </div>

        <span className="text-sm font-bold text-gray-800 dark:text-gray-100 ml-auto">
          {mode === 'week' ? formatWeekLabel(weekDays) : formatMonthLabel(ym)}
        </span>
      </div>

      {loadError ? (
        <div className="p-6 text-center bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg">
          <p className="text-red-500 mb-2">読み込みに失敗しました: {loadError}</p>
          <button
            type="button"
            onClick={reload}
            className="text-sm border border-gray-300 dark:border-gray-600 dark:text-gray-300 px-3 py-1.5 rounded"
          >
            再読み込み
          </button>
        </div>
      ) : loading || !dataMatchesRange ? (
        <div className="p-8 text-center text-gray-400">読み込み中...</div>
      ) : mode === 'week' ? (
        <HomeroomWeekView
          days={weekDays}
          students={data.students}
          columns={data.columns}
          dayOffs={data.dayOffs}
        />
      ) : (
        <HomeroomMonthView
          days={monthDays}
          students={data.students}
          columns={data.columns}
          dayOffs={data.dayOffs}
        />
      )}
    </div>
  )
}
