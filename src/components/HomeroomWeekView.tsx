import { Fragment } from 'react'
import { STATUS_CONFIG, periodLabel } from '../types'
import type { HomeroomColumn, Student } from '../types'
import type { SchoolDayOff } from '../utils/remainingLessons'
import { buildWeekView } from '../utils/homeroomAttendance'

interface Props {
  days: string[]
  students: Student[]
  columns: HomeroomColumn[]
  dayOffs: Record<string, SchoolDayOff>
}

const cellBase = 'border border-gray-300 dark:border-gray-600 px-2 py-1.5 text-sm'

// 週間ビュー（紙の出席簿レイアウト）。月〜土（＋条件付き日曜）に各日の時限列と備考列を横に並べる。
export function HomeroomWeekView({ days, students, columns, dayOffs }: Props) {
  const blocks = buildWeekView(days, students, columns, dayOffs)

  return (
    <div className="overflow-x-auto border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-800">
      <table className="border-collapse text-sm w-max min-w-full">
        <thead>
          <tr className="bg-gray-100 dark:bg-gray-700">
            <th
              rowSpan={2}
              className={`${cellBase} sticky left-0 z-20 bg-gray-100 dark:bg-gray-700 text-right w-12 min-w-[48px]`}
            >
              番
            </th>
            <th
              rowSpan={2}
              className={`${cellBase} sticky left-[48px] z-20 bg-gray-100 dark:bg-gray-700 text-left min-w-[104px] whitespace-nowrap border-r-2 border-r-gray-400 dark:border-r-gray-500`}
            >
              氏名
            </th>
            {blocks.map(block => {
              const span = Math.max(block.columns.length, 1) + 1 // 時限列（最低1列）+ 備考列
              return (
                <th
                  key={block.date}
                  colSpan={span}
                  className={`${cellBase} text-center font-bold whitespace-nowrap border-l-2 border-l-gray-400 dark:border-l-gray-500 ${
                    block.emptyOff ? 'bg-gray-200 dark:bg-gray-600 text-gray-600 dark:text-gray-200' : ''
                  }`}
                >
                  {block.dayLabel}
                </th>
              )
            })}
          </tr>
          <tr className="bg-gray-50 dark:bg-gray-700/80">
            {blocks.map(block => (
              <Fragment key={block.date}>
                {block.columns.length === 0 ? (
                  <th
                    className={`${cellBase} min-w-[68px] text-center font-normal border-l-2 border-l-gray-400 dark:border-l-gray-500 ${
                      block.emptyOff ? 'bg-gray-200 dark:bg-gray-600 text-gray-600 dark:text-gray-200' : 'text-gray-400'
                    }`}
                  >
                    {block.emptyOff ? block.emptyOff.label : ''}
                  </th>
                ) : (
                  block.columns.map((c, idx) => {
                    const isUnrecorded = c.state === 'unrecorded'
                    const isCancelled = c.state === 'cancelled'
                    return (
                      <th
                        key={c.col}
                        className={`${cellBase} min-w-[68px] max-w-[110px] text-center font-medium align-top leading-tight ${
                          idx === 0 ? 'border-l-2 border-l-gray-400 dark:border-l-gray-500' : ''
                        } ${
                          isUnrecorded
                            ? 'bg-red-600 text-white'
                            : isCancelled
                              ? 'bg-gray-200 dark:bg-gray-600 text-gray-500 dark:text-gray-300'
                              : ''
                        }`}
                      >
                        <div>{periodLabel(c.period)}</div>
                        {!c.shr && <div className="text-xs font-normal truncate" title={c.subject}>{c.subject}</div>}
                        {c.teacher && <div className="text-[11px] font-normal opacity-80 truncate" title={c.teacher}>{c.teacher}</div>}
                        {isCancelled && <div className="text-[11px] font-bold">休講</div>}
                      </th>
                    )
                  })
                )}
                <th className={`${cellBase} min-w-[96px] text-center font-normal text-gray-600 dark:text-gray-300`}>
                  備考
                </th>
              </Fragment>
            ))}
          </tr>
        </thead>
        <tbody>
          {students.length === 0 ? (
            <tr>
              <td
                colSpan={2 + blocks.reduce((n, b) => n + Math.max(b.columns.length, 1) + 1, 0)}
                className={`${cellBase} text-center text-gray-400 py-8`}
              >
                生徒がいません。
              </td>
            </tr>
          ) : (
            students.map(s => (
              <tr key={s.number} className="hover:bg-blue-50/40 dark:hover:bg-blue-900/10">
                <td className={`${cellBase} sticky left-0 z-10 bg-white dark:bg-gray-800 text-right text-gray-500 dark:text-gray-400 tabular-nums`}>
                  {s.number}
                </td>
                <td className={`${cellBase} sticky left-[48px] z-10 bg-white dark:bg-gray-800 whitespace-nowrap border-r-2 border-r-gray-400 dark:border-r-gray-500`}>
                  {s.name}
                </td>
                {blocks.map(block => {
                  const notes = block.notesByStudent[s.number] ?? []
                  return (
                    <Fragment key={block.date}>
                      {block.columns.length === 0 ? (
                        <td
                          className={`${cellBase} text-center border-l-2 border-l-gray-400 dark:border-l-gray-500 ${
                            block.emptyOff ? 'bg-gray-100 dark:bg-gray-700/60' : ''
                          }`}
                        />
                      ) : (
                        block.columns.map((c, idx) => {
                          const borderL = idx === 0 ? 'border-l-2 border-l-gray-400 dark:border-l-gray-500' : ''
                          if (c.state === 'cancelled') {
                            return (
                              <td
                                key={c.col}
                                className={`${cellBase} ${borderL} text-center text-gray-400 dark:text-gray-500 bg-gray-100 dark:bg-gray-700/50`}
                              >
                                —
                              </td>
                            )
                          }
                          const status = c.cells[s.number]?.status ?? null
                          return (
                            <td key={c.col} className={`${cellBase} ${borderL} text-center`}>
                              {status === 'present' ? (
                                <span className="text-gray-400 dark:text-gray-500">{STATUS_CONFIG.present.symbol}</span>
                              ) : status ? (
                                <span className={`inline-block px-1.5 py-0.5 rounded font-bold text-xs ${STATUS_CONFIG[status].color}`}>
                                  {STATUS_CONFIG[status].symbol}
                                </span>
                              ) : null}
                            </td>
                          )
                        })
                      )}
                      <td className={`${cellBase} text-xs text-gray-700 dark:text-gray-200 max-w-[180px]`}>
                        {notes.length > 0 && (
                          <div className="space-y-0.5">
                            {notes.map((n, i) => (
                              <div key={i} className="leading-snug">{n}</div>
                            ))}
                          </div>
                        )}
                      </td>
                    </Fragment>
                  )
                })}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  )
}
