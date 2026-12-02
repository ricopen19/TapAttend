import React, { useState, useEffect, useCallback, useRef } from 'react'
import { api } from '../gas/api'
import type { AttendanceData, AttendanceEdit, AttendanceStatus, SchoolClass } from '../types'
import { RemainingLessons } from './RemainingLessons'
import { STATUS_CONFIG, STATUS_CYCLE, EXCLUDED_FROM_TOTAL } from '../types'

interface Props {
  classId: string
  classNameLabel: string
  cls: SchoolClass
  isDark: boolean
}

const FLUSH_DELAY_MS = 800
const RETRY_DELAY_MS = 3000
// border-collapse の td では box-shadow（ring）が描かれないため outline で枠を付ける
const SEL_CELL: React.CSSProperties = { outline: '4px solid #2563eb', outlineOffset: -4 }
const NOTE_CELL: React.CSSProperties = { outline: '1px solid #60a5fa', outlineOffset: -1 }
// 選択中の行・列に重ねる色（列見出しと行の番号・氏名のみ。出欠セルには重ねない）
const SEL_BG: React.CSSProperties = { backgroundImage: 'linear-gradient(rgba(59,130,246,0.22), rgba(59,130,246,0.22))' }

// ponytail: タブを開いている間だけのメモリキャッシュ（リロードで消える）。
// 前回表示を即座に出しつつ裏で再取得するSWR的な動きにして、クラスを開き直すたびの
// 待ち時間をなくす。localStorage等への永続化はしない（他教員・他端末との不整合を避けるため）。
const attendanceCache = new Map<string, AttendanceData>()

export function AttendanceSheet({ classId, classNameLabel, cls, isDark }: Props) {
  const [data, setDataRaw] = useState<AttendanceData | null>(() => attendanceCache.get(classId) ?? null)
  const setData = (value: AttendanceData | null | ((prev: AttendanceData | null) => AttendanceData | null)) => {
    setDataRaw(prev => {
      const next = typeof value === 'function' ? (value as (p: AttendanceData | null) => AttendanceData | null)(prev) : value
      if (next) attendanceCache.set(classId, next)
      return next
    })
  }
  const [loadError, setLoadError] = useState<string | null>(null)
  const [noteTarget, setNoteTarget] = useState<{ number: number; date: string } | null>(null)
  const [noteText, setNoteText] = useState('')
  const [editingDate, setEditingDate] = useState<string | null>(null)
  const [isLocked, setIsLocked] = useState(true)
  const [busy, setBusy] = useState(false)
  // 入力バー用の選択。列は「列のキー」1つで持つ（今は日付文字列。T41 で変わってもキーの中身に依存しない）
  const [selCol, setSelCol] = useState<string | null>(null)
  const [selRow, setSelRow] = useState<number | null>(null)
  useEffect(() => { setSelCol(null); setSelRow(null) }, [classId])

  // ponytail: タップのたびに同期通信すると点呼が遅くなるため、ローカルへ即時反映しつつ
  // 編集をため込んでデバウンスでまとめて送信する。number+date をキーに最新値だけ残す。
  const pendingEdits = useRef<Map<string, AttendanceEdit>>(new Map())
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const load = useCallback(async () => {
    setLoadError(null)
    try {
      setData(await api.getAttendanceData(classId))
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e))
    }
  }, [classId])

  useEffect(() => { load() }, [load])

  // google.script.run は呼び出し順を保証しないため、保存は前の保存の完了を待って直列に送る。
  // 授業日の操作は flushEdits の完了（全件サーバ到達 = true）を待ってから送る。
  const saveChain = useRef<Promise<boolean>>(Promise.resolve(true))
  const failureAlerted = useRef(false)

  const flushEdits = useCallback(function flush(): Promise<boolean> {
    const run = async (): Promise<boolean> => {
      if (pendingEdits.current.size === 0) return true
      const edits = Array.from(pendingEdits.current.values())
      pendingEdits.current.clear()
      try {
        await api.saveAttendanceEdits(classId, edits)
        failureAlerted.current = false
        return true
      } catch {
        // 送信中に入力された新しい値を、失敗した古い値で上書きしない
        edits.forEach(edit => {
          const key = `${edit.number}-${edit.date}`
          if (!pendingEdits.current.has(key)) pendingEdits.current.set(key, edit)
        })
        if (flushTimer.current) clearTimeout(flushTimer.current)
        flushTimer.current = setTimeout(flush, RETRY_DELAY_MS)
        if (!failureAlerted.current) {
          failureAlerted.current = true
          alert('出欠の保存に失敗しました。自動で再送します。')
        }
        return false
      }
    }
    saveChain.current = saveChain.current.then(run)
    return saveChain.current
  }, [classId])

  useEffect(() => () => { void flushEdits() }, [flushEdits])

  const queueEdit = (edit: AttendanceEdit) => {
    pendingEdits.current.set(`${edit.number}-${edit.date}`, edit)
    if (flushTimer.current) clearTimeout(flushTimer.current)
    flushTimer.current = setTimeout(flushEdits, FLUSH_DELAY_MS)
  }

  // 授業日の操作中・日付の編集中は出欠セルの入力を受け付けない
  const inputBlocked = busy || editingDate !== null

  // busy 中は入力を受け付けないので、開いている入力欄も閉じる
  const startBusy = () => {
    setBusy(true)
    setSelCol(null)
    setSelRow(null)
    setNoteTarget(null)
    if (longPressTimer.current) { clearTimeout(longPressTimer.current); longPressTimer.current = null }
  }

  const flushOrThrow = async () => {
    if (!(await flushEdits())) throw new Error('未保存の出欠があるため中止しました（編集は保持され、自動で再送されます）')
  }

  const addLesson = async () => {
    if (busy) return
    startBusy()
    try {
      await flushOrThrow()
      const today = await api.addLesson(classId)
      setData(prev => {
        if (!prev || prev.dates.includes(today)) return prev
        const column = Object.fromEntries(prev.students.map(s => [s.number, { status: 'present' as AttendanceStatus, note: '' }]))
        return { ...prev, dates: [...prev.dates, today], records: { ...prev.records, [today]: column } }
      })
    } catch (e) {
      alert('授業日の追加に失敗しました: ' + (e instanceof Error ? e.message : String(e)))
    } finally {
      setBusy(false)
    }
  }

  const deleteLesson = async (date: string) => {
    if (busy) return
    if (!confirm('この授業日を削除しますか？')) return
    startBusy()
    try {
      await flushOrThrow()
      await api.deleteLesson(classId, date)
      setData(prev => {
        if (!prev) return prev
        const records = { ...prev.records }
        delete records[date]
        return { ...prev, dates: prev.dates.filter(d => d !== date), records }
      })
    } catch (e) {
      alert('授業日の削除に失敗しました: ' + (e instanceof Error ? e.message : String(e)))
    } finally {
      setBusy(false)
    }
  }

  const setStatus = (date: string, number: number, status: AttendanceStatus) => {
    if (!data || inputBlocked) return
    const existingNote = data.records[date]?.[number]?.note || ''
    setData(prev => {
      if (!prev) return prev
      const next = { ...prev, records: { ...prev.records } }
      next.records[date] = { ...next.records[date], [number]: { status, note: existingNote } }
      return next
    })
    queueEdit({ number, date, status, note: existingNote })
    setSelRow(null)
  }

  const openNote = (number: number, date: string) => {
    if (inputBlocked) return
    setNoteText(data?.records[date]?.[number]?.note || '')
    setNoteTarget({ number, date })
  }

  const saveNote = () => {
    if (!noteTarget || !data || inputBlocked) return
    const { number, date } = noteTarget
    const existingStatus = data.records[date]?.[number]?.status || 'present'
    setData(prev => {
      if (!prev) return prev
      const next = { ...prev, records: { ...prev.records } }
      next.records[date] = { ...next.records[date], [number]: { status: existingStatus, note: noteText } }
      return next
    })
    queueEdit({ number, date, status: existingStatus, note: noteText })
    setNoteTarget(null)
  }

  const getStudentStats = (number: number) => {
    if (!data) return { total: 0, present: 0, absent: 0, late: 0, earlyLeave: 0, official: 0, suspensionMourning: 0, rate: 0 }
    let total = 0, present = 0, absent = 0, late = 0, earlyLeave = 0, official = 0, suspensionMourning = 0
    for (const date of data.dates) {
      const rec = data.records[date]?.[number]
      if (!rec) continue
      if (EXCLUDED_FROM_TOTAL.includes(rec.status)) {
        if (rec.status === 'official') official++
        if (rec.status === 'mourning' || rec.status === 'suspension') suspensionMourning++
        continue
      }
      total++
      if (rec.status === 'present') present++
      if (rec.status === 'absent') absent++
      if (rec.status === 'late') late++
      if (rec.status === 'earlyLeave') earlyLeave++
    }
    const rate = total > 0 ? Math.round((present / total) * 1000) / 10 : 0
    return { total, present, absent, late, earlyLeave, official, suspensionMourning, rate }
  }

  const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土']

  const formatDate = (dateStr: string) => {
    const d = new Date(dateStr + 'T00:00:00')
    return `${d.getMonth() + 1}/${d.getDate()}`
  }

  const formatWeekday = (dateStr: string) => {
    const d = new Date(dateStr + 'T00:00:00')
    return WEEKDAYS[d.getDay()]
  }

  // input[type=date] の onBlur と Enter が両方発火するため、確定を1回に絞るガード。
  // エディタを開くたび false に戻す。
  const dateSubmitted = useRef(false)

  const updateLessonDate = async (oldDate: string, newDate: string) => {
    if (!newDate || newDate === oldDate) { setEditingDate(null); return }
    if (busy || dateSubmitted.current) return
    dateSubmitted.current = true
    startBusy()
    try {
      await flushOrThrow()
      await api.updateLessonDate(classId, oldDate, newDate)
      setData(prev => {
        if (!prev) return prev
        const { [oldDate]: moved, ...records } = prev.records
        return { ...prev, dates: prev.dates.map(d => d === oldDate ? newDate : d), records: { ...records, [newDate]: moved } }
      })
    } catch (e) {
      alert('日付の変更に失敗しました: ' + (e instanceof Error ? e.message : String(e)))
    } finally {
      setBusy(false)
      setEditingDate(null)
    }
  }

  const sortedDates = data ? [...data.dates].sort((a, b) => a.localeCompare(b)) : []

  const exportCsv = () => {
    if (!data) return
    const BOM = '﻿'
    const header = ['出席番号', '氏名', ...sortedDates.map(formatDate), '出席', '欠課時数', '遅刻', '早退', '公欠', '出停忌引時数', '出席率']
    const rows = data.students.map(s => {
      const stats = getStudentStats(s.number)
      const statuses = sortedDates.map(date => {
        const rec = data.records[date]?.[s.number]
        return rec ? STATUS_CONFIG[rec.status].symbol : ''
      })
      // 欠課時数 = 実欠席 + (遅刻+早退)を3回で1回換算した分
      const kaKaJisuu = stats.absent + Math.floor((stats.late + stats.earlyLeave) / 3)
      return [s.number, s.name, ...statuses, stats.present, kaKaJisuu, stats.late, stats.earlyLeave, stats.official, stats.suspensionMourning, `${stats.rate}%`]
    })
    const csv = [header, ...rows].map(row => row.join(',')).join('\n')
    const blob = new Blob([BOM + csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    const safeClassName = classNameLabel.replace(/[/\\:*?"<>|]/g, '_')
    a.download = `attendance_${safeClassName}_${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const handlePointerDown = (number: number, date: string) => {
    if (isLocked || inputBlocked) return
    longPressTimer.current = setTimeout(() => {
      openNote(number, date)
      longPressTimer.current = null
    }, 500)
  }

  const selectCol = (date: string) => { if (!isLocked && !inputBlocked) setSelCol(date) }
  const selectRow = (number: number) => { if (!isLocked && !inputBlocked) setSelRow(number) }

  const handlePointerUp = (number: number, date: string) => {
    const wasShortPress = longPressTimer.current !== null
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current)
      longPressTimer.current = null
    }
    if (isLocked || inputBlocked || !wasShortPress) return
    setSelCol(date)
    setSelRow(number)
  }

  if (loadError) {
    return (
      <div className="p-4 text-center">
        <p className="text-red-500 mb-2">読み込みに失敗しました: {loadError}</p>
        <button onClick={load} className="text-sm border border-gray-300 dark:border-gray-600 dark:text-gray-300 px-3 py-1.5 rounded">
          再読み込み
        </button>
      </div>
    )
  }

  if (!data) return <div className="p-4 text-gray-400 text-center">読み込み中...</div>

  return (
    <div className={`p-2 ${isLocked ? '' : 'pb-48'}`}>
      <RemainingLessons timetable={cls.timetable} gradeClass={cls.gradeClass} className="block mb-1" />
      {/* ツールバー */}
      <div className="flex gap-2 mb-2 flex-wrap items-center">
        <button
          onClick={addLesson}
          disabled={isLocked || busy}
          className="bg-blue-600 text-white px-3 py-1.5 rounded text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {busy ? '追加中...' : '＋ 授業日追加'}
        </button>
        <button onClick={exportCsv} className="border border-gray-300 dark:border-gray-600 dark:text-gray-300 px-3 py-1.5 rounded text-sm">
          CSV出力
        </button>
        <button
          onClick={() => {
            if (!isLocked) { setSelCol(null); setSelRow(null) }
            setIsLocked(!isLocked)
          }}
          className={`px-3 py-1.5 rounded text-sm font-medium border transition-colors ${
            isLocked
              ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300 border-amber-300 dark:border-amber-600'
              : 'border-gray-300 dark:border-gray-600 dark:text-gray-300'
          }`}
        >
          {isLocked ? '閲覧専用' : '編集可'}
        </button>
      </div>

      {data.students.length === 0 && (
        <p className="text-gray-400 text-center py-8">
          生徒がいません。「生徒」画面の「名簿を再取り込み」を押してください。
        </p>
      )}

      {data.students.length > 0 && (
        <div className="overflow-x-auto border border-gray-400 dark:border-gray-700 rounded-lg bg-white dark:bg-gray-800">
          <table className="text-sm border-collapse w-max min-w-full">
            <thead>
              <tr className="bg-gray-50 dark:bg-gray-700">
                <th className="sticky left-0 bg-gray-50 dark:bg-gray-700 z-10 border-b border-r border-gray-500 dark:border-gray-500 px-2 py-2 text-left w-10">
                  No
                </th>
                <th className="sticky left-10 bg-gray-50 dark:bg-gray-700 z-10 border-b border-r border-gray-500 dark:border-gray-500 px-2 py-2 text-left min-w-[80px]">
                  氏名
                </th>
                {sortedDates.map(date => {
                  const weekday = formatWeekday(date)
                  const isWeekend = weekday === '土' || weekday === '日'
                  return (
                    <th key={date} className="border-b border-r border-gray-400 dark:border-gray-700 px-1 py-1 text-center min-w-[44px]" style={selCol === date ? SEL_BG : undefined}>
                      {editingDate === date ? (
                        <input
                          type="date"
                          defaultValue={date}
                          onChange={e => { if (e.target.value) updateLessonDate(date, e.target.value) }}
                          onBlur={e => updateLessonDate(date, e.target.value)}
                          onKeyDown={e => { if (e.key === 'Enter') updateLessonDate(date, (e.target as HTMLInputElement).value) }}
                          className="text-xs w-28 border border-gray-300 dark:border-gray-600 dark:bg-gray-600 dark:text-gray-100 rounded px-1"
                          autoFocus
                        />
                      ) : (
                        <div
                          className={`text-xs ${isLocked ? '' : 'cursor-pointer'}`}
                          onClick={() => selectCol(date)}
                        >
                          <div>{formatDate(date)}</div>
                          <div className={isWeekend ? 'text-red-500' : 'text-gray-500 dark:text-gray-400'}>
                            {weekday}
                          </div>
                        </div>
                      )}
                      {!isLocked && editingDate !== date && (
                        <div className="flex justify-center gap-2">
                          <button
                            onClick={() => { dateSubmitted.current = false; setEditingDate(date) }}
                            className="text-xs text-gray-500 dark:text-gray-400 px-1"
                            title="日付を修正"
                          >
                            ✎
                          </button>
                          <button
                            onClick={() => deleteLesson(date)}
                            className="text-[10px] text-red-400 hover:text-red-600 px-1"
                          >
                            ×
                          </button>
                        </div>
                      )}
                    </th>
                  )
                })}
                <th className="border-b border-r border-gray-400 dark:border-gray-600 px-1 py-2 text-center text-xs bg-green-50 dark:bg-green-900/30">出席</th>
                <th className="border-b border-r border-gray-400 dark:border-gray-600 px-1 py-2 text-center text-xs bg-red-50 dark:bg-red-900/30">欠席</th>
                <th className="border-b border-r border-gray-400 dark:border-gray-600 px-1 py-2 text-center text-xs bg-purple-50 dark:bg-purple-900/30">公欠</th>
                <th className="border-b border-r border-gray-400 dark:border-gray-600 px-1 py-2 text-center text-xs bg-indigo-50 dark:bg-indigo-900/30">出停忌引時数</th>
                <th className="border-b border-gray-400 dark:border-gray-600 px-1 py-2 text-center text-xs bg-blue-50 dark:bg-blue-900/30">出席率</th>
              </tr>
            </thead>
            <tbody>
              {data.students.map(s => {
                const stats = getStudentStats(s.number)
                const isGroupEnd = s.number % 5 === 0
                // Zone A: No/氏名（sticky列）
                const zoneABorder = 'border-gray-500 dark:border-gray-500'
                const zoneASep: React.CSSProperties = isGroupEnd
                  ? { borderBottomWidth: '2px', borderBottomStyle: 'solid', borderBottomColor: isDark ? '#6b7280' : '#6b7280' }
                  : {}
                // Zone B: 出席入力列
                const zoneBBorder = 'border-gray-400 dark:border-gray-700'
                const zoneBSep: React.CSSProperties = isGroupEnd
                  ? { borderBottomWidth: '2px', borderBottomStyle: 'solid', borderBottomColor: isDark ? '#374151' : '#9ca3af' }
                  : {}
                // Zone C: 統計列
                const zoneCSep: React.CSSProperties = isGroupEnd
                  ? { borderBottomWidth: '2px', borderBottomStyle: 'solid', borderBottomColor: isDark ? '#4b5563' : '#9ca3af' }
                  : {}
                return (
                  <tr key={s.number} className="hover:bg-gray-50 dark:hover:bg-gray-700/50">
                    <td className={`sticky left-0 bg-white dark:bg-gray-800 z-10 border-b border-r ${zoneABorder} px-2 py-1 text-gray-400 text-center`} style={{ ...zoneASep, ...(selRow === s.number ? SEL_BG : null) }} onClick={() => selectRow(s.number)}>
                      {s.number}
                    </td>
                    <td className={`sticky left-10 bg-white dark:bg-gray-800 z-10 border-b border-r ${zoneABorder} px-2 py-1 whitespace-nowrap`} style={{ ...zoneASep, ...(selRow === s.number ? SEL_BG : null) }} onClick={() => selectRow(s.number)}>
                      {s.name || <span className="text-gray-300 dark:text-gray-600 italic">未入力</span>}
                    </td>
                    {sortedDates.map(date => {
                      const rec = data.records[date]?.[s.number]
                      const config = rec ? STATUS_CONFIG[rec.status] : null
                      return (
                        <td
                          key={date}
                          className={`border-b border-r ${zoneBBorder} text-center select-none ${isLocked ? '' : 'cursor-pointer'} ${config?.color || ''} `}
                          style={{ minWidth: 44, minHeight: 36, ...zoneBSep, ...(selCol === date && selRow === s.number ? SEL_CELL : rec?.note ? NOTE_CELL : null) }}
                          onPointerDown={() => handlePointerDown(s.number, date)}
                          onPointerUp={() => handlePointerUp(s.number, date)}
                          onPointerCancel={() => { if (longPressTimer.current) { clearTimeout(longPressTimer.current); longPressTimer.current = null } }}
                        >
                          <span className="text-base font-medium">{config?.symbol || ''}</span>
                        </td>
                      )
                    })}
                    <td className="border-b border-r border-gray-400 dark:border-gray-600 px-1 py-1 text-center text-xs bg-green-50 dark:bg-green-900/30 font-medium" style={zoneCSep}>
                      {stats.present}
                    </td>
                    <td className="border-b border-r border-gray-400 dark:border-gray-600 px-1 py-1 text-center text-xs bg-red-50 dark:bg-red-900/30 font-medium" style={zoneCSep}>
                      {stats.absent}
                    </td>
                    <td className="border-b border-r border-gray-400 dark:border-gray-600 px-1 py-1 text-center text-xs bg-purple-50 dark:bg-purple-900/30 font-medium" style={zoneCSep}>
                      {stats.official}
                    </td>
                    <td className="border-b border-r border-gray-400 dark:border-gray-600 px-1 py-1 text-center text-xs bg-indigo-50 dark:bg-indigo-900/30 font-medium" style={zoneCSep}>
                      {stats.suspensionMourning}
                    </td>
                    <td className="border-b border-gray-400 dark:border-gray-600 px-1 py-1 text-center text-xs bg-blue-50 dark:bg-blue-900/30 font-medium" style={zoneCSep}>
                      {stats.rate}%
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* 入力バー */}
      {!isLocked && (
        <div className="fixed bottom-0 inset-x-0 z-40 bg-white dark:bg-gray-800 border-t-2 border-blue-500 shadow-2xl p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div className="text-xl font-bold mb-2 text-center dark:text-gray-100">
            {selCol && selRow !== null
              ? `${formatDate(selCol)}（${formatWeekday(selCol)}） ${selRow}番 ${data.students.find(s => s.number === selRow)?.name ?? ''}`
              : '生徒と授業日を選んでください'}
          </div>
          <div className="grid grid-cols-7 gap-2">
            {STATUS_CYCLE.map(status => (
              <button
                key={status}
                disabled={!selCol || selRow === null || inputBlocked}
                onClick={() => selCol && selRow !== null && setStatus(selCol, selRow, status)}
                className={`flex flex-col items-center justify-center min-h-[64px] rounded-lg font-medium disabled:opacity-30 active:opacity-70 ${STATUS_CONFIG[status].color}`}
              >
                <span className="text-2xl leading-tight">{STATUS_CONFIG[status].symbol}</span>
                <span className="text-sm leading-tight">{STATUS_CONFIG[status].label}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 備考入力モーダル */}
      {noteTarget && (
        <div className="fixed inset-0 bg-black/30 flex items-center justify-center z-50" onClick={() => setNoteTarget(null)}>
          <div className="bg-white dark:bg-gray-800 rounded-lg p-4 w-80 shadow-lg" onClick={e => e.stopPropagation()}>
            <h3 className="font-bold mb-2">備考</h3>
            <textarea
              value={noteText}
              onChange={e => setNoteText(e.target.value)}
              className="w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded p-2 text-sm h-24"
              autoFocus
            />
            <div className="flex justify-end gap-2 mt-2">
              <button onClick={() => setNoteTarget(null)} className="text-gray-500 dark:text-gray-400 text-sm px-3 py-1">取消</button>
              <button onClick={saveNote} className="bg-blue-600 text-white text-sm px-3 py-1 rounded">保存</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
