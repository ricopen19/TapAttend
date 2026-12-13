import React, { useState, useEffect, useCallback, useRef } from 'react'
import { api, type BackfillPreview } from '../gas/api'
import type { AttendanceData, AttendanceEdit, AttendanceStatus, Lesson, LessonInfo, SchoolClass } from '../types'
import { RemainingLessons } from './RemainingLessons'
import { STATUS_CONFIG, STATUS_CYCLE, LESSON_NOT_FOUND, LESSON_STATE_CHANGED, lessonKey, periodLabel, compareLessons } from '../types'
import { autoPeriod, periodsOn, weekdayOf } from '../utils/lessonPeriod'
import { formatLesson } from '../utils/remainingLessons'
import { collectNotes, hasNote } from '../utils/noteList'
import { useSchedule } from '../hooks/useSchedule'
import { copyText } from '../utils/copyText'
import { absenceHours, csvFileName, csvLine, inPeriod, lessonsIn, outsideTermCount, periodFor, periodOptions, statsOf, ymdTokyo } from '../utils/termStats'

interface Props {
  classId: string
  classNameLabel: string
  cls: SchoolClass
  isDark: boolean
  initialPeriod?: number
}

const FLUSH_DELAY_MS = 800
const RETRY_DELAY_MS = 3000
// border-collapse の td では box-shadow（ring）が描かれないため outline で枠を付ける
const SEL_CELL: React.CSSProperties = { outline: '4px solid #2563eb', outlineOffset: -4 }
const PERIODS = [1, 2, 3, 4, 5, 6, 7]
// 選択中の行・列に重ねる色（列見出しと行の番号・氏名のみ。出欠セルには重ねない）
const SEL_BG: React.CSSProperties = { backgroundImage: 'linear-gradient(rgba(59,130,246,0.22), rgba(59,130,246,0.22))' }

// ponytail: タブを開いている間だけのメモリキャッシュ（リロードで消える）。
// 前回表示を即座に出しつつ裏で再取得するSWR的な動きにして、クラスを開き直すたびの
// 待ち時間をなくす。localStorage等への永続化はしない（他教員・他端末との不整合を避けるため）。
const attendanceCache = new Map<string, AttendanceData>()

// 授業日が消された・直された・状態が変わった（他の端末の操作）。再送しても直らないので、画面を読み直す
const isStaleLesson = (e: unknown) => e instanceof Error && (e.message.includes(LESSON_NOT_FOUND) || e.message.includes(LESSON_STATE_CHANGED))

const editKey = (e: AttendanceEdit) => `${e.number}-${lessonKey(e)}`

// 出席簿の右の集計列。画面の表示・コピー・CSV に使う
type Stats = ReturnType<typeof statsOf>
interface SummaryCol { label: string; bg: string; value: (s: Stats) => number; unit?: string } // unit は画面と CSV だけに付け、コピーには付けない
const SUMMARY_COLS: SummaryCol[] = [
  { label: '出席', bg: 'bg-green-50 dark:bg-green-900/30', value: s => s.present },
  { label: '欠席', bg: 'bg-red-50 dark:bg-red-900/30', value: s => s.absent },
  { label: '欠課時数', bg: 'bg-red-50 dark:bg-red-900/30', value: absenceHours },
  { label: '遅刻', bg: 'bg-yellow-50 dark:bg-yellow-900/30', value: s => s.late },
  { label: '早退', bg: 'bg-yellow-50 dark:bg-yellow-900/30', value: s => s.earlyLeave },
  { label: '公欠', bg: 'bg-purple-50 dark:bg-purple-900/30', value: s => s.official },
  { label: '出停忌引時数', bg: 'bg-indigo-50 dark:bg-indigo-900/30', value: s => s.suspensionMourning },
  { label: '出席率', bg: 'bg-blue-50 dark:bg-blue-900/30', value: s => s.rate, unit: '%' },
]

export function AttendanceSheet({ classId, classNameLabel, cls, isDark, initialPeriod }: Props) {
  const { schedule } = useSchedule()
  const [pickedPeriod, setPickedPeriod] = useState<string | null>(null) // 選んだ期間の key（学期は開始日、年度は「年度」）。覚えない（開くたびに今の学期）
  const [data, setDataRaw] = useState<AttendanceData | null>(() => attendanceCache.get(classId) ?? null)
  const setData = (value: AttendanceData | null | ((prev: AttendanceData | null) => AttendanceData | null)) => {
    setDataRaw(prev => {
      const next = typeof value === 'function' ? (value as (p: AttendanceData | null) => AttendanceData | null)(prev) : value
      if (next) attendanceCache.set(classId, next)
      return next
    })
  }
  const [loadError, setLoadError] = useState<string | null>(null)
  const [noteTarget, setNoteTarget] = useState<{ number: number; lesson: Lesson } | null>(null)
  const [noteText, setNoteText] = useState('')
  const [noteListOpen, setNoteListOpen] = useState(false)
  // 「日付・時限を修正」で直している授業日と、入力欄の値
  const [editingLesson, setEditingLesson] = useState<Lesson | null>(null)
  const [editDate, setEditDate] = useState('')
  const [editPeriod, setEditPeriod] = useState<number | null>(null)
  // 「授業日追加」のダイアログ。null=閉じている
  const [adder, setAdder] = useState<{ date: string; period: number | null } | null>(null)
  const [isLocked, setIsLocked] = useState(true)
  const [busy, setBusy] = useState(false)
  // 「これまでの授業日を補う」の確認画面。null=閉じている、'loading'=一覧を取得中
  const [backfill, setBackfill] = useState<BackfillPreview | 'loading' | null>(null)
  const [adding, setAdding] = useState(false) // 「授業日追加」の処理中だけ。ボタンの文言用
  // 入力バー用の選択。列は lessonKey（日付＋時限）1つで持つ
  const [selCol, setSelCol] = useState<string | null>(null)
  const [copiedCol, setCopiedCol] = useState<string | null>(null) // コピーした集計列の見出し（少しの間「コピー済」と出す）
  const [selRow, setSelRow] = useState<number | null>(null)
  const [urlNotice, setUrlNotice] = useState<string | null>(null)
  const autoColRef = useRef<string | null>(null)
  const autoAppliedRef = useRef(false)
  useEffect(() => {
    autoColRef.current = null
    autoAppliedRef.current = false
    setSelCol(null)
    setSelRow(null)
    setUrlNotice(null)
  }, [classId, initialPeriod])

  // ponytail: タップのたびに同期通信すると点呼が遅くなるため、ローカルへ即時反映しつつ
  // 編集をため込んでデバウンスでまとめて送信する。number+授業日（日付＋時限）をキーに最新値だけ残す。
  const pendingEdits = useRef<Map<string, AttendanceEdit>>(new Map())
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const load = useCallback(async () => {
    setLoadError(null)
    try {
      const fetched = await api.getAttendanceData(classId)
      setData(fetched)
      if (initialPeriod != null && !autoAppliedRef.current) {
        autoAppliedRef.current = true
        const targetKey = lessonKey({ date: ymdTokyo(new Date()), period: initialPeriod })
        const targetLesson = fetched.lessons.find(l => lessonKey(l) === targetKey)
        if (!targetLesson) {
          autoColRef.current = null
          setUrlNotice(`今日の${initialPeriod}限の授業日はありません`)
        } else if (targetLesson.state === 'cancelled') {
          autoColRef.current = null
          setUrlNotice(`今日の${initialPeriod}限は休講です`)
        } else {
          autoColRef.current = targetKey
          setSelCol(targetKey)
          setIsLocked(false)
          setUrlNotice(null)
        }
      }
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e))
    }
  }, [classId, initialPeriod])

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
      } catch (e) {
        // 授業日が消えていると再送しても直らない。未保存の編集を捨て、サーバーの状態を読み直す
        if (isStaleLesson(e)) {
          alert('授業日が他の端末で変更・削除されたため、未保存の入力を破棄しました。画面を読み直します。')
          void load()
          return true
        }
        // 送信中に入力された新しい値を、失敗した古い値で上書きしない
        edits.forEach(edit => {
          const key = editKey(edit)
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
  }, [classId, load])

  useEffect(() => () => { void flushEdits() }, [flushEdits])

  const queueEdit = (edit: AttendanceEdit) => {
    pendingEdits.current.set(editKey(edit), edit)
    if (flushTimer.current) clearTimeout(flushTimer.current)
    flushTimer.current = setTimeout(flushEdits, FLUSH_DELAY_MS)
  }

  // 授業日の操作中・日付の編集中は出欠セルの入力を受け付けない
  const inputBlocked = busy || editingLesson !== null || adder !== null

  // busy 中は入力を受け付けないので、開いている入力欄も閉じる
  const startBusy = () => {
    autoColRef.current = null
    setBusy(true)
    setSelCol(null)
    setSelRow(null)
    setNoteTarget(null)
    if (longPressTimer.current) { clearTimeout(longPressTimer.current); longPressTimer.current = null }
  }

  const flushOrThrow = async () => {
    if (!(await flushEdits())) throw new Error('未保存の出欠があるため中止しました（編集は保持され、自動で再送されます）')
  }

  const todayYmd = () => ymdTokyo(new Date())
  // 日付の授業日が既にある時限
  const periodsTaken = (date: string) => (data?.lessons ?? []).filter(l => l.date === date).map(l => l.period)
  // 追加ダイアログの日付を決める。その曜日のコマが1つで未作成なら、その時限を選んだ状態にする
  const openAdder = (date: string) => setAdder({ date, period: autoPeriod(cls.timetable, weekdayOf(date), periodsTaken(date)) })

  // 未記録で作る（記録は「この授業を記録」で確定）。全体は読み直さず、手元のデータに足す
  const addLesson = async (lesson: Lesson) => {
    if (busy) return
    setAdder(null)
    startBusy()
    setAdding(true)
    try {
      await flushOrThrow()
      const added = await api.addLesson(classId, lesson)
      setData(prev => {
        if (!prev || prev.lessons.some(l => lessonKey(l) === lessonKey(added))) return prev
        const info: LessonInfo = { date: added.date, period: added.period, state: 'unrecorded' }
        return { ...prev, lessons: [...prev.lessons, info], records: { ...prev.records, [lessonKey(info)]: {} }, inherited: { ...prev.inherited, [lessonKey(info)]: added.inherited } }
      })
      showPeriodOf(added.date)
    } catch (e) {
      alert('授業日の追加に失敗しました: ' + (e instanceof Error ? e.message : String(e)))
    } finally {
      setAdding(false)
      setBusy(false)
    }
  }

  // 授業日の操作の失敗。他の端末で授業日が変わっていたなら、アラートを1回出して読み直す
  const alertOrReload = async (failure: string, e: unknown) => {
    if (isStaleLesson(e)) {
      alert('この授業日は他の端末で変更されました。画面を読み直します。')
      await load()
    } else {
      alert(failure + (e instanceof Error ? e.message : String(e)))
    }
  }

  // 未記録の授業日を記録済みにする。サーバがその時点の引き継ぎで空のセルを埋める（引き継ぎの生徒は欠席、ほかは出席）。
  // 結果は読み直して、サーバの内容どおりに表示する（薄い引き継ぎ表示が古いまま残らない）
  const recordLesson = async (lesson: Lesson) => {
    if (busy) return
    startBusy()
    try {
      await flushOrThrow()
      await api.recordLesson(classId, lesson)
      await load()
    } catch (e) {
      await alertOrReload('授業日の記録に失敗しました: ', e)
    } finally {
      setBusy(false)
    }
  }

  const openBackfill = async () => {
    if (busy) return
    setBackfill('loading')
    try {
      setBackfill(await api.previewBackfill(classId))
    } catch (e) {
      setBackfill(null)
      alert('授業日の一覧の取得に失敗しました: ' + (e instanceof Error ? e.message : String(e)))
    }
  }

  const runBackfill = async () => {
    if (busy) return
    const expected = backfill !== null && backfill !== 'loading' && backfill.kind === 'ok' ? backfill.lessons.length : null
    setBackfill(null)
    startBusy()
    try {
      await flushOrThrow()
      const created = await api.backfillLessons(classId)
      await load()
      if (expected !== null && created !== expected) alert(`${created}コマ作りました（確認画面の後に出席簿が変わったため）`)
    } catch (e) {
      alert('授業日を補うのに失敗しました: ' + (e instanceof Error ? e.message : String(e)))
    } finally {
      setBusy(false)
    }
  }

  // 休講にする／戻す。戻したときの状態（未記録か記録済みか）はサーバが決めるので読み直す
  const toggleCancelled = async (lesson: LessonInfo) => {
    if (busy) return
    startBusy()
    try {
      await flushOrThrow()
      await api.setLessonCancelled(classId, lesson, lesson.state !== 'cancelled')
      await load()
    } catch (e) {
      await alertOrReload('休講の切り替えに失敗しました: ', e)
    } finally {
      setBusy(false)
    }
  }

  const deleteLesson = async (lesson: Lesson) => {
    if (busy) return
    if (!confirm('この授業日を削除しますか？')) return
    startBusy()
    try {
      await flushOrThrow()
      await api.deleteLesson(classId, lesson)
      setData(prev => {
        if (!prev) return prev
        const records = { ...prev.records }
        delete records[lessonKey(lesson)]
        const inherited = { ...prev.inherited }
        delete inherited[lessonKey(lesson)]
        return { ...prev, lessons: prev.lessons.filter(l => lessonKey(l) !== lessonKey(lesson)), records, inherited }
      })
    } catch (e) {
      alert('授業日の削除に失敗しました: ' + (e instanceof Error ? e.message : String(e)))
    } finally {
      setBusy(false)
    }
  }

  const isCancelled = (lesson: Lesson) => data?.lessons.find(l => lessonKey(l) === lessonKey(lesson))?.state === 'cancelled'

  const setStatus = (lesson: Lesson, number: number, status: AttendanceStatus) => {
    if (!data || inputBlocked || isCancelled(lesson)) return
    const key = lessonKey(lesson)
    const existingNote = data.records[key]?.[number]?.note || ''
    setData(prev => {
      if (!prev) return prev
      const next = { ...prev, records: { ...prev.records } }
      next.records[key] = { ...next.records[key], [number]: { status, note: existingNote } }
      return next
    })
    queueEdit({ number, ...lesson, status, note: existingNote })
    setSelRow(null)
  }

  const openNote = (number: number, lesson: Lesson) => {
    if (inputBlocked || isCancelled(lesson)) return
    setNoteText(data?.records[lessonKey(lesson)]?.[number]?.note || '')
    setNoteTarget({ number, lesson })
  }

  const saveNote = () => {
    if (!noteTarget || !data || inputBlocked) return
    const { number, lesson } = noteTarget
    const key = lessonKey(lesson)
    const existingStatus = data.records[key]?.[number]?.status ?? null // 未記録のセルに備考だけ書いても、出欠は未記録のまま
    setData(prev => {
      if (!prev) return prev
      const next = { ...prev, records: { ...prev.records } }
      next.records[key] = { ...next.records[key], [number]: { status: existingStatus, note: noteText } }
      return next
    })
    queueEdit({ number, ...lesson, status: existingStatus, note: noteText })
    setNoteTarget(null)
  }

  // 集計・表・CSV は選んだ期間（学期または年度）の授業日だけ。未記録の数・残り授業回数・授業日の追加は期間に関係しない
  const periods = periodOptions(schedule?.terms ?? [])
  const period = periods.find(p => p.key === pickedPeriod) ?? periodFor(periods, todayYmd())
  // 期間が変わったら（手で切り替えたときも、予定が届いて自動で切り替わったときも）選択を外す。見えていない授業日に入力できないように。
  // ただし URL 起動時の自動選択は今日の授業日なので、予定取得後の自動切り替えでは外さない。
  useEffect(() => {
    setSelCol(prev => (prev && prev === autoColRef.current ? prev : null))
    setSelRow(null)
  }, [period.key])
  // 授業日を作った・変えた日付が今の期間の外なら、その日付の学期（無ければ年度）に切り替えて、作った列が見えるようにする
  const showPeriodOf = (date: string) => { if (!inPeriod(date, period)) setPickedPeriod(periodFor(periods, date).key) }
  const shownLessons = data ? lessonsIn(data.lessons, period) : []
  const outsideCount = data && period.start !== null ? outsideTermCount(data.lessons, periods) : 0
  const getStudentStats = (number: number) => statsOf(shownLessons, data?.records ?? {}, number)

  const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土']

  const formatDate = (dateStr: string) => {
    const d = new Date(dateStr + 'T00:00:00')
    return `${d.getMonth() + 1}/${d.getDate()}`
  }

  const formatWeekday = (dateStr: string) => {
    const d = new Date(dateStr + 'T00:00:00')
    return WEEKDAYS[d.getDay()]
  }

  const startEditLesson = (lesson: Lesson) => {
    setEditDate(lesson.date)
    setEditPeriod(lesson.period)
    setEditingLesson(lesson)
  }

  const updateLesson = async () => {
    if (!editingLesson || busy) return
    const from = editingLesson
    if (!editDate || editPeriod === null) return
    const to: Lesson = { date: editDate, period: editPeriod }
    if (lessonKey(to) === lessonKey(from)) { setEditingLesson(null); return }
    startBusy()
    try {
      await flushOrThrow()
      await api.updateLesson(classId, from, to)
      // 未記録の授業日は移動先の引き継ぎ（薄い表示）をサーバが決めるので読み直す
      if (data?.lessons.find(l => lessonKey(l) === lessonKey(from))?.state === 'unrecorded') await load()
      else setData(prev => {
        if (!prev) return prev
        const { [lessonKey(from)]: moved, ...records } = prev.records
        return { ...prev, lessons: prev.lessons.map(l => lessonKey(l) === lessonKey(from) ? { ...l, ...to } : l), records: { ...records, [lessonKey(to)]: moved } }
      })
      showPeriodOf(to.date)
      setEditingLesson(null)
    } catch (e) {
      alert('授業日の変更に失敗しました: ' + (e instanceof Error ? e.message : String(e)))
    } finally {
      setBusy(false)
    }
  }

  const selLesson = shownLessons.find(l => lessonKey(l) === selCol) ?? null
  const sortedLessons = [...shownLessons].sort(compareLessons)
  // 「12/2（水）3限」「12/2（水）時限？」
  // 今日より前で未記録の授業日（今日の未記録は数えない）
  const overdueLessons = (data?.lessons ?? []).filter(l => l.state === 'unrecorded' && l.date < todayYmd())
  const overdueCount = overdueLessons.length
  const overdueOutside = overdueCount - lessonsIn(overdueLessons, period).length // 未記録は全期間を数えるので、表示中の期間の外にある分を添える
  const lessonLabel = (l: Lesson) => `${formatDate(l.date)}（${formatWeekday(l.date)}）${periodLabel(l.period)}`

  const notes = data ? collectNotes(data) : []

  // 集計列。見出しを押すと、その列の値を出席番号順に1行1人でコピーする（見出しなし・出席率は % なし。成績表などに縦に貼る用）
  const copySummaryCol = (c: SummaryCol) => {
    if (!data) return
    const text = data.students.map(s => c.value(getStudentStats(s.number))).join('\n')
    copyText(text).then(() => {
      setCopiedCol(c.label)
      setTimeout(() => setCopiedCol(prev => (prev === c.label ? null : prev)), 1500)
    }, () => alert('コピーできませんでした'))
  }

  const exportCsv = () => {
    if (!data) return
    const BOM = '﻿'
    const header = ['出席番号', '氏名', ...sortedLessons.map(l => lessonLabel(l) + (l.state === 'cancelled' ? '（休講）' : '')), ...SUMMARY_COLS.map(c => c.label)]
    const rows = data.students.map(s => {
      const stats = getStudentStats(s.number)
      const statuses = sortedLessons.map(l => {
        const rec = data.records[lessonKey(l)]?.[s.number]
        return l.state !== 'cancelled' && rec?.status ? STATUS_CONFIG[rec.status].symbol : ''
      })
      return [s.number, s.name, ...statuses, ...SUMMARY_COLS.map(c => `${c.value(stats)}${c.unit ?? ''}`)]
    })
    const csv = [header, ...rows].map(csvLine).join('\n')
    const blob = new Blob([BOM + csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = csvFileName(classNameLabel, period.name, new Date())
    a.click()
    URL.revokeObjectURL(url)
  }

  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const handlePointerDown = (number: number, lesson: LessonInfo) => {
    if (isLocked || inputBlocked || lesson.state === 'cancelled') return
    longPressTimer.current = setTimeout(() => {
      openNote(number, lesson)
      longPressTimer.current = null
    }, 500)
  }

  const selectCol = (lesson: LessonInfo) => { if (!isLocked && !inputBlocked) setSelCol(lessonKey(lesson)) } // 休講の列も選べる（「休講を戻す」を出すため）
  const selectRow = (number: number) => { if (!isLocked && !inputBlocked) setSelRow(number) }

  const handlePointerUp = (number: number, lesson: LessonInfo) => {
    const key = lessonKey(lesson)
    const wasShortPress = longPressTimer.current !== null
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current)
      longPressTimer.current = null
    }
    if (isLocked || inputBlocked || !wasShortPress || lesson.state === 'cancelled') return
    setSelCol(key)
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
    <div className={`p-2 ${isLocked ? '' : 'pb-72'}`}>
      {urlNotice && (
        <div role="status" className="mb-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/30 px-3 py-2 text-sm text-amber-800 dark:text-amber-200 flex items-center justify-between gap-2">
          <span>{urlNotice}</span>
          <button
            type="button"
            onClick={() => setUrlNotice(null)}
            aria-label="閉じる"
            className="shrink-0 min-w-[44px] min-h-[44px] text-xl leading-none hover:opacity-70"
          >
            ×
          </button>
        </div>
      )}
      <RemainingLessons timetable={cls.timetable} gradeClass={cls.gradeClass} className="block mb-1" />
      {/* 期間の切り替え（学期・年度）。選んだ期間の授業日の列と集計だけを出す */}
      <div className="flex gap-2 mb-2 flex-wrap items-center">
        {periods.map(p => (
          <button
            key={p.key}
            onClick={() => { autoColRef.current = null; setPickedPeriod(p.key) }}
            className={`px-4 py-2 rounded text-lg font-medium border ${p.key === period.key ? 'bg-blue-600 text-white border-blue-600' : 'border-gray-300 dark:border-gray-600 dark:text-gray-300'}`}
          >
            {p.name}
          </button>
        ))}
        {outsideCount > 0 && <span className="text-lg text-amber-700 dark:text-amber-300">学期の外 {outsideCount}コマ（年度で集計）</span>}
      </div>
      {overdueCount > 0 && <p className="text-lg font-bold text-red-600 dark:text-red-400 mb-1">未記録 {overdueCount}コマ{overdueOutside > 0 && `（うち表示中の期間の外 ${overdueOutside}）`}</p>}
      {/* ツールバー */}
      <div className="flex gap-2 mb-2 flex-wrap items-center">
        <button
          onClick={() => data && openAdder(todayYmd())}
          disabled={isLocked || busy}
          className="bg-blue-600 text-white px-3 py-1.5 rounded text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {adding ? '追加中...' : '＋ 授業日追加'}
        </button>
        {!isLocked && (
          <button
            onClick={openBackfill}
            disabled={busy}
            className="border border-gray-300 dark:border-gray-600 dark:text-gray-300 px-3 py-1.5 rounded text-sm disabled:opacity-40"
          >
            これまでの授業日を補う
          </button>
        )}
        {notes.length > 0 && (
          <button onClick={() => setNoteListOpen(true)} className="border border-fuchsia-600 text-fuchsia-800 dark:border-fuchsia-400 dark:text-fuchsia-300 px-3 py-1.5 rounded text-sm font-medium">
            備考 {notes.length}件
          </button>
        )}
        <button onClick={exportCsv} className="border border-gray-300 dark:border-gray-600 dark:text-gray-300 px-3 py-1.5 rounded text-sm">
          CSV出力
        </button>
        <span className="text-sm text-gray-500 dark:text-gray-400">右端の集計の列名を押すと、その列をコピー</span>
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
                {sortedLessons.map(lesson => {
                  const key = lessonKey(lesson)
                  const weekday = formatWeekday(lesson.date)
                  const isWeekend = weekday === '土' || weekday === '日'
                  const overdue = lesson.state === 'unrecorded' && lesson.date < todayYmd()
                  return (
                    <th key={key} className="border-b border-r border-gray-400 dark:border-gray-700 px-1 py-1 text-center min-w-[44px]" style={selCol === key ? SEL_BG : undefined}>
                      <div
                        className={`text-xs ${isLocked ? '' : 'cursor-pointer'} ${overdue ? 'bg-red-600 text-white rounded' : ''}`}
                        onClick={() => selectCol(lesson)}
                      >
                        <div>{formatDate(lesson.date)}</div>
                        <div className={overdue ? '' : isWeekend ? 'text-red-500' : 'text-gray-500 dark:text-gray-400'}>
                          {weekday}
                        </div>
                        <div className={overdue ? '' : lesson.period === null ? 'text-amber-600 dark:text-amber-400' : 'text-gray-500 dark:text-gray-400'}>
                          {periodLabel(lesson.period)}
                        </div>
                        {lesson.state === 'cancelled' && <div className="text-sm font-bold text-gray-700 dark:text-gray-200">休講</div>}
                      </div>
                    </th>
                  )
                })}
                {SUMMARY_COLS.map((c, i) => (
                  <th
                    key={c.label}
                    onClick={() => copySummaryCol(c)}
                    title="押すとこの列をコピー"
                    className={`border-b ${i < SUMMARY_COLS.length - 1 ? 'border-r' : ''} border-gray-400 dark:border-gray-600 px-1 py-2 text-center text-xs cursor-pointer active:opacity-60 ${c.bg}`}
                  >
                    {copiedCol === c.label ? 'コピー済' : c.label}
                  </th>
                ))}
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
                    {sortedLessons.map(lesson => {
                      const key = lessonKey(lesson)
                      const rec = data.records[key]?.[s.number]
                      const cancelled = lesson.state === 'cancelled'
                      // 未記録の授業日で先生がまだ値を入れていないセルは、出席（引き継ぎの生徒は欠席）を薄く表示する。集計には入れない
                      const faint = lesson.state === 'unrecorded' && !rec?.status
                      const shown = cancelled ? null : rec?.status ?? (faint ? (data.inherited[key]?.[s.number] ?? 'present') : null)
                      const config = shown ? STATUS_CONFIG[shown] : null
                      return (
                        <td
                          key={key}
                          className={`relative border-b border-r ${zoneBBorder} text-center select-none ${isLocked || cancelled ? '' : 'cursor-pointer'} ${cancelled ? 'bg-gray-200 dark:bg-gray-600' : config?.color || ''} ${faint ? 'opacity-40' : ''} `}
                          style={{ minWidth: 44, minHeight: 36, ...zoneBSep, ...(selCol === key && selRow === s.number ? SEL_CELL : null) }}
                          onPointerDown={() => handlePointerDown(s.number, lesson)}
                          onPointerUp={() => handlePointerUp(s.number, lesson)}
                          onPointerCancel={() => { if (longPressTimer.current) { clearTimeout(longPressTimer.current); longPressTimer.current = null } }}
                        >
                          <span className="text-base font-medium">{config?.symbol || ''}</span>
                          {hasNote(rec?.note) && <span role="img" aria-label="備考あり" className="absolute top-0 right-0 border-t-[14px] border-l-[14px] border-t-fuchsia-700 dark:border-t-fuchsia-400 border-l-transparent" />}
                        </td>
                      )
                    })}
                    {SUMMARY_COLS.map((c, i) => (
                      <td key={c.label} className={`border-b ${i < SUMMARY_COLS.length - 1 ? 'border-r' : ''} border-gray-400 dark:border-gray-600 px-1 py-1 text-center text-xs font-medium ${c.bg}`} style={zoneCSep}>
                        {c.value(stats)}{c.unit}
                      </td>
                    ))}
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
            {selLesson && selRow !== null
              ? `${lessonLabel(selLesson)} ${selRow}番 ${data.students.find(s => s.number === selRow)?.name ?? ''}`
              : '生徒と授業日を選んでください'}
          </div>
          {selLesson && (
            <div className="flex gap-2 mb-2">
              {selLesson.state === 'unrecorded' && (
                <button
                  onClick={() => recordLesson(selLesson)}
                  disabled={inputBlocked}
                  className="flex-1 min-h-[64px] rounded-lg bg-blue-600 text-white text-xl font-bold disabled:opacity-40 active:opacity-70"
                >
                  この授業を記録（残りを出席に）
                </button>
              )}
              <button
                onClick={() => startEditLesson(selLesson)}
                disabled={inputBlocked}
                className="min-h-[48px] px-4 rounded-lg border border-gray-300 dark:border-gray-600 bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 text-base disabled:opacity-40 active:opacity-70 self-end">
                日付・時限を修正
              </button>
              <button
                onClick={() => toggleCancelled(selLesson)}
                disabled={inputBlocked}
                className="min-h-[48px] px-4 rounded-lg border border-gray-300 dark:border-gray-600 bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 text-base disabled:opacity-40 active:opacity-70 ml-auto self-end"
              >
                {selLesson.state === 'cancelled' ? '休講を戻す' : '休講にする'}
              </button>
              <button
                onClick={() => deleteLesson(selLesson)}
                disabled={inputBlocked}
                className="min-h-[48px] px-4 rounded-lg border border-gray-300 dark:border-gray-600 bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 text-base disabled:opacity-40 active:opacity-70 self-end">
                削除
              </button>
            </div>
          )}
          <div className="grid grid-cols-7 gap-2">
            {STATUS_CYCLE.map(status => (
              <button
                key={status}
                disabled={!selLesson || selRow === null || inputBlocked}
                onClick={() => selLesson && selRow !== null && setStatus(selLesson, selRow, status)}
                className={`flex flex-col items-center justify-center min-h-[64px] rounded-lg font-medium disabled:opacity-30 active:opacity-70 ${STATUS_CONFIG[status].color}`}
              >
                <span className="text-2xl leading-tight">{STATUS_CONFIG[status].symbol}</span>
                <span className="text-sm leading-tight">{STATUS_CONFIG[status].label}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* これまでの授業日を補う（確認） */}
      {backfill && (
        <div className="fixed inset-0 bg-black/30 flex items-center justify-center z-50" onClick={() => backfill !== 'loading' && setBackfill(null)}>
          <div role="dialog" aria-modal="true" className="bg-white dark:bg-gray-800 dark:text-gray-100 rounded-lg p-4 w-[32rem] max-w-[92vw] max-h-[85vh] flex flex-col shadow-lg text-base" onClick={e => e.stopPropagation()}>
            {backfill === 'loading' && <p className="py-6 text-center">授業日を調べています…</p>}
            {backfill !== 'loading' && (backfill.kind === 'noTerms' || backfill.kind === 'noTimetable') && (
              <>
                <p className="py-4 text-lg font-bold">{backfill.kind === 'noTerms' ? '学期が未登録です' : '時間割が未設定です'}</p>
                <div className="flex justify-end"><button onClick={() => setBackfill(null)} className="border border-gray-300 dark:border-gray-600 rounded px-5 py-3">閉じる</button></div>
              </>
            )}
            {backfill !== 'loading' && backfill.kind === 'ok' && (
              <>
                {backfill.lessons.length === 0 ? (
                  <p className="py-4 text-lg font-bold">補う授業日はありません</p>
                ) : (
                  <>
                    <p className="mb-2">
                      {backfill.termName}（{+backfill.termStart.slice(5, 7)}/{+backfill.termStart.slice(8, 10)}〜）の時間割から、まだ無い授業日を <b>{backfill.lessons.length}コマ</b> 作ります。作った授業日は「未記録」になります。すでに出席簿にある日は変えません。
                      <br />行事などで授業がなかった日も含まれます。作ったあと「休講」にしてください（削除すると、次に補うときにまた作られます）。
                    </p>
                    <ul className="overflow-y-auto border border-gray-300 dark:border-gray-600 rounded p-2 mb-3 min-h-[6rem]">
                      {backfill.lessons.map(l => <li key={`${l.date}-${l.period}`} className="py-0.5">{formatLesson(l)}</li>)}
                    </ul>
                  </>
                )}
                <div className="flex justify-end gap-3">
                  <button onClick={() => setBackfill(null)} className="border border-gray-300 dark:border-gray-600 rounded px-5 py-3">{backfill.lessons.length === 0 ? '閉じる' : 'やめる'}</button>
                  {backfill.lessons.length > 0 && <button onClick={runBackfill} className="bg-blue-600 text-white rounded px-5 py-3 font-bold">作る</button>}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* 授業日の追加（日付と時限を選ぶ） */}
      {adder && (
        <div className="fixed inset-0 bg-black/30 flex items-center justify-center z-50" onClick={() => setAdder(null)}>
          <div role="dialog" aria-modal="true" className="bg-white dark:bg-gray-800 rounded-lg p-4 w-80 shadow-lg" onClick={e => e.stopPropagation()}>
            <h3 className="font-bold mb-2 dark:text-gray-100">授業日を追加</h3>
            <input
              type="date"
              value={adder.date}
              onChange={e => e.target.value && openAdder(e.target.value)}
              className="border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded px-2 py-1 text-sm mb-3"
            />
            <div className="grid grid-cols-4 gap-2">
              {PERIODS.map(p => {
                const planned = periodsOn(cls.timetable, weekdayOf(adder.date)).includes(p)
                return (
                  <button
                    key={p}
                    disabled={periodsTaken(adder.date).includes(p)}
                    onClick={() => setAdder({ ...adder, period: p })}
                    className={`py-3 rounded text-lg font-medium disabled:opacity-30 ${adder.period === p ? 'bg-blue-600 text-white ring-2 ring-offset-2 ring-blue-600' : planned ? 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200' : 'border border-gray-300 dark:border-gray-600 dark:text-gray-200'}`}
                  >
                    {p}限
                  </button>
                )
              })}
            </div>
            <div className="flex justify-end gap-2 mt-3">
              <button onClick={() => setAdder(null)} className="text-gray-500 dark:text-gray-400 text-sm px-3 py-1">取消</button>
              <button
                onClick={() => adder.period !== null && addLesson({ date: adder.date, period: adder.period })}
                disabled={!adder.date || adder.period === null}
                className="bg-blue-600 text-white text-sm px-3 py-1 rounded disabled:opacity-40"
              >
                追加
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 授業日の日付・時限の修正 */}
      {editingLesson && (
        <div className="fixed inset-0 bg-black/30 flex items-center justify-center z-50" onClick={() => !busy && setEditingLesson(null)}>
          <div className="bg-white dark:bg-gray-800 rounded-lg p-4 w-80 shadow-lg" onClick={e => e.stopPropagation()}>
            <h3 className="font-bold mb-2 dark:text-gray-100">授業日を修正</h3>
            <div className="flex gap-2 items-center">
              <input
                type="date"
                value={editDate}
                onChange={e => setEditDate(e.target.value)}
                className="border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded px-2 py-1 text-sm"
              />
              <select
                value={editPeriod ?? ''}
                onChange={e => setEditPeriod(e.target.value === '' ? null : Number(e.target.value))}
                className="border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded px-2 py-1 text-sm"
              >
                {editingLesson.period === null && <option value="">時限？</option>}
                {PERIODS.map(p => <option key={p} value={p}>{p}限</option>)}
              </select>
            </div>
            {editPeriod === null && <p className="text-xs text-amber-600 mt-1">時限を選んでください</p>}
            <div className="flex justify-end gap-2 mt-3">
              <button onClick={() => setEditingLesson(null)} disabled={busy} className="text-gray-500 dark:text-gray-400 text-sm px-3 py-1">取消</button>
              <button onClick={updateLesson} disabled={busy || !editDate || editPeriod === null} className="bg-blue-600 text-white text-sm px-3 py-1 rounded disabled:opacity-40">保存</button>
            </div>
          </div>
        </div>
      )}

      {/* 備考の一覧 */}
      {noteListOpen && (
        <div className="fixed inset-0 bg-black/30 flex items-center justify-center z-50" onClick={() => setNoteListOpen(false)}>
          <div role="dialog" aria-modal="true" className="bg-white dark:bg-gray-800 dark:text-gray-100 rounded-lg p-4 w-[40rem] max-w-[92vw] max-h-[85vh] flex flex-col shadow-lg text-base" onClick={e => e.stopPropagation()}>
            <h3 className="font-bold text-lg mb-2">備考 {notes.length}件</h3>
            {notes.length === 0 ? (
              <p className="py-4">備考はありません</p>
            ) : (
              <ul className="overflow-y-auto border border-gray-300 dark:border-gray-600 rounded divide-y divide-gray-200 dark:divide-gray-700 mb-3">
                {notes.map(n => {
                  const cancelled = isCancelled(n)
                  const disabled = isLocked || inputBlocked || cancelled
                  return (
                    <li key={`${lessonKey(n)}-${n.number}`}>
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => openNote(n.number, n)}
                        className={`w-full text-left px-3 py-2 ${disabled ? '' : 'active:bg-gray-100 dark:active:bg-gray-700'}`}
                      >
                        <span className="font-medium mr-3">{lessonLabel(n)} {cancelled && '（休講）'}{n.number}番 {n.name}</span>{n.note}
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
            <div className="flex justify-end">
              <button onClick={() => setNoteListOpen(false)} className="border border-gray-300 dark:border-gray-600 rounded px-5 py-3">閉じる</button>
            </div>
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
