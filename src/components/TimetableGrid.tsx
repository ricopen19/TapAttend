import { DAYS, PERIODS, parseTimetable } from '../utils/remainingLessons'

// 曜日（月〜土）× 時限（1〜7）。授業のあるマスをタップして付け外しする。値は `月1,水3` 形式。
export function TimetableGrid({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const on = new Set(parseTimetable(value))
  const toggle = (key: string) => {
    const next = new Set(on)
    if (!next.delete(key)) next.add(key)
    onChange(DAYS.flatMap(d => PERIODS.map(p => `${d}${p}`)).filter(k => next.has(k)).join(','))
  }
  return (
    <table className="basis-full text-sm text-center">
      <thead>
        <tr>
          <th />
          {PERIODS.map(p => <th key={p} className="font-normal text-gray-500 dark:text-gray-400 w-9">{p}</th>)}
        </tr>
      </thead>
      <tbody>
        {DAYS.map(d => (
          <tr key={d}>
            <th className="font-normal text-gray-500 dark:text-gray-400">{d}</th>
            {PERIODS.map(p => {
              const k = `${d}${p}`
              return (
                <td key={k} className="p-0.5">
                  <button
                    type="button"
                    onClick={() => toggle(k)}
                    aria-pressed={on.has(k)}
                    className={`w-9 h-9 rounded border ${
                      on.has(k)
                        ? 'bg-blue-600 border-blue-600 text-white'
                        : 'border-gray-300 dark:border-gray-600 text-transparent'
                    }`}
                  >
                    ●
                  </button>
                </td>
              )
            })}
          </tr>
        ))}
      </tbody>
    </table>
  )
}
