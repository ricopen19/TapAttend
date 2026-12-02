import { useState } from 'react'
import type { SchoolClass } from '../types'
import { DAYS, PERIODS, parseTimetable } from '../utils/remainingLessons'

const shortName = (c: SchoolClass) => c.gradeClass.replace(/\s/g, '') // `1 - 5` → `1-5`
const fullName = (c: SchoolClass) => `${shortName(c)} ${c.subject}`

// 1マスには1クラスだけ。元データで重なっていたら先のクラスを残し、重なりは文で返す（黙って消さない）
function initialCells(classes: SchoolClass[]) {
  const cell: Record<string, string> = {}
  const all: Record<string, SchoolClass[]> = {}
  classes.forEach(c => parseTimetable(c.timetable).forEach(k => {
    cell[k] ??= c.id
    ;(all[k] ??= []).push(c)
  }))
  const overlaps = Object.keys(all)
    .filter(k => all[k].length > 1)
    .map(k => `${all[k].map(fullName).join(' と ')} が ${k} に重なっています。保存すると ${fullName(all[k][0])} だけが残ります`)
  return { cell, overlaps }
}

// 担当クラスの時間割を1つの表（行＝時限、列＝曜日）で入れる（T46）。
// クラスを選んでからマスをタップ: 空→入る / 同じクラス→外れる / 別クラス→置き換わる。
// onSave には変わったクラスの { id, timetable } だけを渡す。
export function TimetableGrid({ classes, onSave, onCancel }: {
  classes: SchoolClass[]
  onSave: (changes: { id: string; timetable: string }[]) => Promise<void>
  onCancel: () => void
}) {
  const [init] = useState(() => initialCells(classes))
  const [cell, setCell] = useState(init.cell)
  const overlaps = init.overlaps
  const [selected, setSelected] = useState<string | null>(classes[0]?.id ?? null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const tap = (key: string) => {
    if (!selected) return
    setCell(prev => {
      const next = { ...prev }
      if (next[key] === selected) delete next[key]
      else next[key] = selected
      return next
    })
  }

  const save = async () => {
    const order = DAYS.flatMap(d => PERIODS.map(p => `${d}${p}`))
    const changes = classes
      .map(c => ({ id: c.id, old: c.timetable, timetable: order.filter(k => cell[k] === c.id).join(',') }))
      .filter(x => x.timetable !== x.old)
      .map(({ id, timetable }) => ({ id, timetable }))
    setSaving(true)
    setError(null)
    try {
      await onSave(changes)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setSaving(false)
    }
  }

  const byId = new Map(classes.map(c => [c.id, c]))
  return (
    <div className="p-4 max-w-lg mx-auto">
      <h2 className="text-lg font-bold mb-3">時間割を登録</h2>

      {classes.length === 0 ? (
        <p className="text-gray-500 dark:text-gray-400 mb-4">担当クラスがありません。</p>
      ) : (
        <div className="flex flex-wrap gap-2 mb-3">
          {classes.map(c => (
            <button
              key={c.id}
              type="button"
              onClick={() => setSelected(c.id)}
              aria-pressed={selected === c.id}
              className={`px-3 py-2 rounded border text-base ${
                selected === c.id
                  ? 'bg-blue-600 border-blue-600 text-white'
                  : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200'
              }`}
            >
              {fullName(c)}
            </button>
          ))}
        </div>
      )}

      {overlaps.length > 0 && (
        <ul className="mb-3 text-sm text-amber-700 dark:text-amber-400 list-disc pl-5">
          {overlaps.map(o => <li key={o}>{o}</li>)}
        </ul>
      )}

      <table className="w-full text-center table-fixed">
        <thead>
          <tr>
            <th className="w-8" />
            {DAYS.map(d => <th key={d} className="font-medium text-base py-1">{d}</th>)}
          </tr>
        </thead>
        <tbody>
          {PERIODS.map(p => (
            <tr key={p}>
              <th className="font-medium text-base">{p}</th>
              {DAYS.map(d => {
                const k = `${d}${p}`
                const c = byId.get(cell[k])
                return (
                  <td key={k} className="p-0.5">
                    <button
                      type="button"
                      onClick={() => tap(k)}
                      className={`w-full h-14 rounded border text-base font-medium ${
                        c
                          ? c.id === selected
                            ? 'bg-blue-600 border-blue-600 text-white'
                            : 'bg-blue-100 dark:bg-blue-900 border-blue-300 dark:border-blue-700 text-blue-900 dark:text-blue-100'
                          : 'border-gray-300 dark:border-gray-600'
                      }`}
                    >
                      {c && (
                        <>
                          <span className="block leading-tight">{shortName(c)}</span>
                          <span className="block text-xs font-normal leading-tight truncate px-0.5">{c.subject}</span>
                        </>
                      )}
                    </button>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>

      {error && <p className="text-red-500 text-sm mt-3">保存に失敗しました: {error}</p>}

      <div className="mt-4 flex gap-3">
        <button
          onClick={save}
          disabled={saving || classes.length === 0}
          className="bg-blue-600 text-white px-6 py-3 rounded text-base font-medium disabled:opacity-40"
        >
          {saving ? '保存中…' : '保存'}
        </button>
        <button
          onClick={onCancel}
          disabled={saving}
          className="border border-gray-300 dark:border-gray-600 dark:text-gray-300 px-6 py-3 rounded text-base disabled:opacity-40"
        >
          キャンセル
        </button>
      </div>

      <p className="mt-6 text-sm text-gray-500 dark:text-gray-400">
        残り授業回数は、管理者が司令塔スプレッドシートの『試験』『休業期間』タブに書いた日程から数えます
      </p>
    </div>
  )
}
