import { useEffect, useState } from 'react'
import { api } from '../gas/api'
import type { SchoolClass } from '../types'
import { copyText } from '../utils/copyText'
import { ManualLink } from './ManualLink'
import { buildOpenUrl, slotsByPeriodForTeacher, uniqueTeachers } from '../utils/openByUrl'

interface Props {
  initialClasses: SchoolClass[] | null
}

export function UrlSettings({ initialClasses }: Props) {
  const [classes, setClasses] = useState<SchoolClass[] | null>(initialClasses)
  const [webAppUrl, setWebAppUrl] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [selectedTeacher, setSelectedTeacher] = useState('')
  const [copiedPeriod, setCopiedPeriod] = useState<number | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let alive = true
    Promise.all([
      initialClasses ? Promise.resolve(initialClasses) : api.listClasses(),
      api.getWebAppUrl(),
    ]).then(
      ([cls, url]) => {
        if (!alive) return
        setClasses(cls)
        setWebAppUrl(url)
      },
      e => {
        if (!alive) return
        setLoadError(e instanceof Error ? e.message : String(e))
      },
    )
    return () => { alive = false }
  }, [initialClasses, attempt])

  const copy = (period: number, url: string) => {
    copyText(url).then(
      () => {
        setCopiedPeriod(period)
        setTimeout(() => setCopiedPeriod(prev => (prev === period ? null : prev)), 1500)
      },
      () => alert('コピーできませんでした'),
    )
  }

  const teachers = classes ? uniqueTeachers(classes) : []
  const slots = classes && selectedTeacher ? slotsByPeriodForTeacher(classes, selectedTeacher) : []

  return (
    <div className="p-4 max-w-lg mx-auto">
      <p className="mb-4 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-900/30 p-3 text-sm text-gray-700 dark:text-gray-200 leading-relaxed">
        ショートカット App →＋→説明欄に『毎週◯曜の◯時◯分に（URL）を開く』と書く。時限ごとに1件。土曜の開始時刻が平日と違うときは土曜だけ別に1件。画像つきの手順は<ManualLink />へ
      </p>

      {loadError ? (
        <div className="text-center py-8">
          <p className="text-red-500 mb-2">読み込みに失敗しました: {loadError}</p>
          <button
            onClick={() => { setLoadError(null); setWebAppUrl(null); setAttempt(a => a + 1) }}
            className="text-sm border border-gray-300 dark:border-gray-600 dark:text-gray-300 px-3 py-1.5 rounded"
          >
            再読み込み
          </button>
        </div>
      ) : classes === null || webAppUrl === null ? (
        <p className="text-gray-400 text-center py-8">読み込み中...</p>
      ) : teachers.length === 0 ? (
        <p className="text-gray-400 text-center py-8">
          担当教員が登録されているクラスがありません。
        </p>
      ) : (
        <>
          <div className="mb-4 flex items-center gap-2">
            <label htmlFor="url-teacher-select" className="text-sm font-medium shrink-0">
              担当教員:
            </label>
            <select
              id="url-teacher-select"
              value={selectedTeacher}
              onChange={e => { setSelectedTeacher(e.target.value); setCopiedPeriod(null) }}
              className="flex-1 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded px-3 py-2 text-base"
            >
              <option value="">選択してください</option>
              {teachers.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>

          {webAppUrl === '' ? (
            <p className="text-amber-700 dark:text-amber-300 text-sm">
              アプリの公開 URL を取得できませんでした（Web アプリとしてデプロイされているか確認してください）。
            </p>
          ) : selectedTeacher && slots.length === 0 ? (
            <p className="text-gray-400 text-center py-6">時間割が登録されていません。</p>
          ) : selectedTeacher ? (
            <ul className="space-y-3">
              {slots.map(({ period, days }) => {
                const url = buildOpenUrl(webAppUrl, selectedTeacher, period)
                return (
                  <li
                    key={period}
                    className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-3"
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="font-bold text-base">{period}限：{days.join('・')}</span>
                      <button
                        type="button"
                        onClick={() => copy(period, url)}
                        className="shrink-0 bg-blue-600 text-white px-3 py-1.5 rounded text-sm font-medium active:opacity-70"
                      >
                        {copiedPeriod === period ? 'コピー済' : 'コピー'}
                      </button>
                    </div>
                    <p className="text-xs text-gray-500 dark:text-gray-400 break-all select-all">{url}</p>
                  </li>
                )
              })}
            </ul>
          ) : null}
        </>
      )}
    </div>
  )
}
