import { useEffect, useState } from 'react'
import { STATUS_CONFIG, periodLabel } from '../types'
import type { HomeroomColumn, Student } from '../types'
import type { SchoolDayOff } from '../utils/remainingLessons'
import { copyText } from '../utils/copyText'
import {
  MONTHLY_SUMMARY_COLUMNS,
  buildMonthView,
  formatMonthlyCopyColumn,
  formatShortMd,
  type MonthDay,
  type MonthlySummaryKey,
} from '../utils/homeroomAttendance'

interface Props {
  days: MonthDay[]
  students: Student[]
  columns: HomeroomColumn[]
  dayOffs: Record<string, SchoolDayOff>
}

interface DetailTarget {
  student: Student
  date: string
  dayColumns: HomeroomColumn[]
}

const cellBase = 'border border-gray-300 dark:border-gray-600 px-1 py-1 text-xs'

// 月間ビュー（1日1マス＋右端月計7列＋下端日別合計2行＋セルタップで時限内訳モーダル）
export function HomeroomMonthView({ days, students, columns, dayOffs }: Props) {
  const [copiedCol, setCopiedCol] = useState<MonthlySummaryKey | null>(null)
  const [copyError, setCopyError] = useState<string | null>(null)
  const [detail, setDetail] = useState<DetailTarget | null>(null)

  const view = buildMonthView(days, students, columns, dayOffs)

  useEffect(() => {
    if (!detail) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDetail(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [detail])

  useEffect(() => {
    if (!copiedCol) return
    const t = setTimeout(() => setCopiedCol(null), 2000)
    return () => clearTimeout(t)
  }, [copiedCol])

  const handleCopy = async (key: MonthlySummaryKey) => {
    setCopyError(null)
    try {
      const text = formatMonthlyCopyColumn(students, view.summaryByStudent, key)
      await copyText(text)
      setCopiedCol(key)
    } catch {
      setCopyError('コピーに失敗しました。')
    }
  }

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-600 dark:text-gray-300">
        {view.hasNoTerms && (
          <span className="text-amber-700 dark:text-amber-300 font-medium">学期が未登録です</span>
        )}
        <span>※出席は遅刻・早退を含む</span>
        <span>右端の見出しを押すと列をコピーできます</span>
        {copiedCol && (
          <span role="status" className="text-green-700 dark:text-green-300 font-medium">
            「{MONTHLY_SUMMARY_COLUMNS.find(c => c.key === copiedCol)?.label}」列をコピーしました
          </span>
        )}
        {copyError && <span role="alert" className="text-red-600 dark:text-red-400">{copyError}</span>}
      </div>

      <div className="overflow-x-auto border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-800">
        <table className="border-collapse text-xs w-max min-w-full">
          <thead>
            <tr className="bg-gray-100 dark:bg-gray-700">
              <th
                rowSpan={2}
                className={`${cellBase} sticky left-0 z-20 bg-gray-100 dark:bg-gray-700 text-right w-10 min-w-[40px]`}
              >
                番
              </th>
              <th
                rowSpan={2}
                className={`${cellBase} sticky left-[40px] z-20 bg-gray-100 dark:bg-gray-700 text-left min-w-[96px] whitespace-nowrap border-r-2 border-r-gray-400 dark:border-r-gray-500`}
              >
                氏名
              </th>
              {view.days.map(d => {
                const band = view.dayOffBand[d.date]
                return (
                  <th
                    key={d.date}
                    title={band ? band.label : undefined}
                    className={`${cellBase} w-8 min-w-[30px] text-center font-medium tabular-nums ${
                      band ? 'bg-gray-200 dark:bg-gray-600 text-gray-500 dark:text-gray-300' : ''
                    }`}
                  >
                    {d.day}
                  </th>
                )
              })}
              {MONTHLY_SUMMARY_COLUMNS.map((col, idx) => (
                <th
                  key={col.key}
                  rowSpan={2}
                  className={`${cellBase} min-w-[44px] text-center p-0 ${
                    idx === 0 ? 'border-l-2 border-l-gray-400 dark:border-l-gray-500' : ''
                  } bg-blue-50/70 dark:bg-blue-900/20`}
                >
                  <button
                    type="button"
                    onClick={() => handleCopy(col.key)}
                    title={`「${col.label}」列をコピー`}
                    className="w-full h-full px-1 py-2 font-bold text-blue-800 dark:text-blue-200 hover:bg-blue-100 dark:hover:bg-blue-900/40 active:opacity-70 whitespace-nowrap"
                  >
                    {copiedCol === col.key ? '済' : col.label}
                  </button>
                </th>
              ))}
            </tr>
            <tr className="bg-gray-50 dark:bg-gray-700/80">
              {view.days.map(d => {
                const band = view.dayOffBand[d.date]
                return (
                  <th
                    key={d.date}
                    title={band ? band.label : undefined}
                    className={`${cellBase} text-center font-normal ${
                      band
                        ? 'bg-gray-200 dark:bg-gray-600 text-gray-500 dark:text-gray-300'
                        : d.weekday === '土'
                          ? 'text-blue-600 dark:text-blue-300'
                          : d.weekday === '日'
                            ? 'text-red-600 dark:text-red-300'
                            : 'text-gray-600 dark:text-gray-300'
                    }`}
                  >
                    {d.weekday}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {students.length === 0 ? (
              <tr>
                <td
                  colSpan={2 + view.days.length + MONTHLY_SUMMARY_COLUMNS.length}
                  className={`${cellBase} text-center text-gray-400 py-8 text-sm`}
                >
                  生徒がいません。
                </td>
              </tr>
            ) : (
              students.map(s => {
                const rowCells = view.cellsByStudent[s.number]
                const summary = view.summaryByStudent[s.number]
                return (
                  <tr key={s.number} className="hover:bg-blue-50/40 dark:hover:bg-blue-900/10">
                    <td className={`${cellBase} sticky left-0 z-10 bg-white dark:bg-gray-800 text-right text-gray-500 dark:text-gray-400 tabular-nums`}>
                      {s.number}
                    </td>
                    <td className={`${cellBase} sticky left-[40px] z-10 bg-white dark:bg-gray-800 whitespace-nowrap border-r-2 border-r-gray-400 dark:border-r-gray-500`}>
                      {s.name}
                    </td>
                    {view.days.map(d => {
                      const cell = rowCells[d.date]
                      const band = view.dayOffBand[d.date]
                      const content = (
                        <>
                          {cell.status === 'present' ? (
                            <span className="text-gray-400 dark:text-gray-500">{STATUS_CONFIG.present.symbol}</span>
                          ) : cell.status ? (
                            <span className={`inline-block min-w-[20px] px-0.5 py-0.5 rounded font-bold leading-none ${STATUS_CONFIG[cell.status].color}`}>
                              {STATUS_CONFIG[cell.status].symbol}
                            </span>
                          ) : null}
                          {cell.hasNote && (
                            <span
                              aria-label="備考あり"
                              className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-blue-500"
                            />
                          )}
                        </>
                      )
                      return (
                        <td
                          key={d.date}
                          className={`${cellBase} relative p-0 text-center h-8 ${
                            band ? 'bg-gray-200 dark:bg-gray-700/80' : ''
                          }`}
                        >
                          {cell.interactive ? (
                            <button
                              type="button"
                              onClick={() => setDetail({ student: s, date: d.date, dayColumns: view.columnsByDate[d.date] })}
                              aria-label={`${s.name} ${formatShortMd(d.date)} の内訳を見る`}
                              className="relative w-full h-full flex items-center justify-center hover:bg-blue-100/60 dark:hover:bg-blue-900/40 active:opacity-70"
                            >
                              {content}
                            </button>
                          ) : (
                            <div className="relative w-full h-full flex items-center justify-center">
                              {content}
                            </div>
                          )}
                        </td>
                      )
                    })}
                    {MONTHLY_SUMMARY_COLUMNS.map((col, idx) => (
                      <td
                        key={col.key}
                        className={`${cellBase} text-right tabular-nums px-2 ${
                          idx === 0 ? 'border-l-2 border-l-gray-400 dark:border-l-gray-500 font-medium' : ''
                        } bg-blue-50/30 dark:bg-blue-900/10`}
                      >
                        {summary[col.key]}
                      </td>
                    ))}
                  </tr>
                )
              })
            )}
          </tbody>
          <tfoot>
            <tr className="bg-gray-50 dark:bg-gray-700 font-bold border-t-2 border-t-gray-400 dark:border-t-gray-500">
              <td
                colSpan={2}
                className={`${cellBase} sticky left-0 z-10 bg-gray-50 dark:bg-gray-700 text-left whitespace-nowrap border-r-2 border-r-gray-400 dark:border-r-gray-500 px-2`}
              >
                出席人数
              </td>
              {view.days.map(d => {
                const band = view.dayOffBand[d.date]
                const total = view.dailyTotals[d.date]
                return (
                  <td
                    key={d.date}
                    className={`${cellBase} text-center tabular-nums ${
                      band ? 'bg-gray-200 dark:bg-gray-600' : ''
                    }`}
                  >
                    {total.presentCount ?? ''}
                  </td>
                )
              })}
              {MONTHLY_SUMMARY_COLUMNS.map((col, idx) => (
                <td
                  key={col.key}
                  rowSpan={2}
                  className={`${cellBase} text-right tabular-nums px-2 align-middle bg-blue-50/70 dark:bg-blue-900/20 ${
                    idx === 0 ? 'border-l-2 border-l-gray-400 dark:border-l-gray-500' : ''
                  }`}
                >
                  {view.classTotals[col.key]}
                </td>
              ))}
            </tr>
            <tr className="bg-gray-50 dark:bg-gray-700 font-bold">
              <td
                colSpan={2}
                className={`${cellBase} sticky left-0 z-10 bg-gray-50 dark:bg-gray-700 text-left whitespace-nowrap border-r-2 border-r-gray-400 dark:border-r-gray-500 px-2`}
              >
                欠席人数
              </td>
              {view.days.map(d => {
                const band = view.dayOffBand[d.date]
                const total = view.dailyTotals[d.date]
                return (
                  <td
                    key={d.date}
                    className={`${cellBase} text-center tabular-nums text-red-700 dark:text-red-300 ${
                      band ? 'bg-gray-200 dark:bg-gray-600' : ''
                    }`}
                  >
                    {total.absentCount ?? ''}
                  </td>
                )
              })}
            </tr>
          </tfoot>
        </table>
      </div>

      {/* 時限内訳モーダル */}
      {detail && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          onClick={() => setDetail(null)}
          role="dialog"
          aria-modal="true"
          aria-label={`${detail.student.name} ${formatShortMd(detail.date)} の時限内訳`}
        >
          <div
            className="bg-white dark:bg-gray-800 rounded-lg shadow-xl max-w-md w-full border border-gray-300 dark:border-gray-600 p-4 max-h-[85vh] overflow-y-auto"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="font-bold text-base">
                {detail.student.number}番 {detail.student.name} — {formatShortMd(detail.date)}
              </h2>
              <button
                type="button"
                onClick={() => setDetail(null)}
                className="text-sm px-2.5 py-1 rounded border border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-300"
              >
                閉じる
              </button>
            </div>
            {view.dayOffBand[detail.date] && (
              <p className="text-xs text-gray-600 dark:text-gray-300 mb-2 bg-gray-100 dark:bg-gray-700 rounded px-2 py-1">
                非登校日: {view.dayOffBand[detail.date]!.label}
              </p>
            )}
            <ul className="divide-y divide-gray-200 dark:divide-gray-700 border border-gray-200 dark:border-gray-700 rounded">
              {detail.dayColumns.map(c => {
                const cell = c.cells[detail.student.number]
                const status = cell?.status ?? null
                const note = cell?.note ?? ''
                return (
                  <li key={c.col} className="px-3 py-2 text-sm flex items-start gap-3">
                    <div className="w-24 shrink-0">
                      <div className="font-medium">
                        {periodLabel(c.period)}
                        {c.state === 'cancelled' && (
                          <span className="ml-1 text-xs text-gray-500 dark:text-gray-400">（休講）</span>
                        )}
                      </div>
                      {!c.shr && <div className="text-xs text-gray-500 dark:text-gray-400">{c.subject}</div>}
                      {c.teacher && <div className="text-[11px] text-gray-400">{c.teacher}</div>}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        {status ? (
                          <span className={`inline-block px-2 py-0.5 rounded text-xs font-bold ${STATUS_CONFIG[status].color}`}>
                            {STATUS_CONFIG[status].symbol} {STATUS_CONFIG[status].label}
                          </span>
                        ) : (
                          <span className="text-xs text-gray-400">未記録</span>
                        )}
                        {c.state === 'unrecorded' && (
                          <span className="text-[11px] text-red-600 dark:text-red-400">未記録列</span>
                        )}
                      </div>
                      {note.trim() !== '' && (
                        <div className="mt-1 text-xs text-gray-700 dark:text-gray-200 whitespace-pre-wrap">
                          備考: {note}
                        </div>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          </div>
        </div>
      )}
    </div>
  )
}
