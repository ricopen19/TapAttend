import { useEffect, useRef, useState } from 'react'
import { api, getUrlParams } from './gas/api'
import { ClassList } from './components/ClassList'
import { AttendanceSheet } from './components/AttendanceSheet'
import { StudentManager } from './components/StudentManager'
import { TodayBoard } from './components/TodayBoard'
import { GroupBoard } from './components/GroupBoard'
import { UrlSettings } from './components/UrlSettings'
import { ManualLink } from './components/ManualLink'
import { useDarkMode } from './hooks/useDarkMode'
import { weekdayOf } from './utils/lessonPeriod'
import { findClassForSlot, parseOpenParams } from './utils/openByUrl'
import { ymdTokyo } from './utils/termStats'
import type { SchoolClass } from './types'

type Screen =
  | { type: 'booting' }
  | { type: 'bootError'; error: string }
  | { type: 'home' }
  | { type: 'attendance'; classId: string; className: string; cls: SchoolClass; initialPeriod?: number }
  | { type: 'students'; classId: string; className: string }
  | { type: 'board' }
  | { type: 'group'; groupSsId: string; gradeClass: string }
  | { type: 'urlSettings'; initialClasses: SchoolClass[] | null }

function App() {
  const [screen, setScreen] = useState<Screen>({ type: 'home' })
  const [urlNotice, setUrlNotice] = useState<string | null>(null)
  const [bootAttempt, setBootAttempt] = useState(0)
  // URL のパラメータを読み終える前に、先生がホームから別の画面を開いたら、URL での起動はやめる
  const navigatedRef = useRef(false)
  const { isDark, toggle: toggleDark } = useDarkMode()
  // どのアカウントで担当教員名が決まったかを示す（メールが取れなければ「（取得できませんでした）」となり端末保存のみで動く）
  const [myEmail, setMyEmail] = useState<string | null>(null)
  // 担当フィルタ（T34, T57）: 端末の localStorage で先に表示し、起動時に1回だけ教員タブと同期する
  const [teacherName, setTeacherName] = useState(() => localStorage.getItem('tapattend-teacher') || '')
  const [teacherSaveError, setTeacherSaveError] = useState<string | null>(null)
  const userChangedTeacherRef = useRef(false)
  const myTeacherPromiseRef = useRef<Promise<string> | null>(null)
  const saveChainRef = useRef<Promise<void>>(Promise.resolve())

  useEffect(() => {
    if (teacherName) localStorage.setItem('tapattend-teacher', teacherName)
    else localStorage.removeItem('tapattend-teacher')
  }, [teacherName])

  useEffect(() => {
    let alive = true
    const p = api.getMyTeacher().then(
      res => {
        const email = (res?.email ?? '').trim()
        const serverTeacher = (res?.teacher ?? '').trim()
        if (!alive) return email
        setMyEmail(email)
        if (!email || userChangedTeacherRef.current) return email
        if (serverTeacher) {
          setTeacherName(serverTeacher)
        } else {
          const local = (localStorage.getItem('tapattend-teacher') || '').trim()
          if (local) {
            // 移行後に初めて開いたとき: 何も聞かずに教員タブへ足す（失敗は表示しない）
            saveChainRef.current = saveChainRef.current.then(() =>
              api.setMyTeacher(local).catch(() => {}),
            )
          }
        }
        return email
      },
      () => {
        if (!alive) return ''
        setMyEmail('')
        return ''
      },
    )
    myTeacherPromiseRef.current = p
    return () => { alive = false }
  }, [])

  const selectTeacher = (name: string) => {
    const trimmed = name.trim()
    if (!trimmed) return
    userChangedTeacherRef.current = true
    setTeacherName(trimmed)
    setTeacherSaveError(null)
    const run = saveChainRef.current.then(async () => {
      const email = await (myTeacherPromiseRef.current ?? Promise.resolve(''))
      if (!email) return
      try {
        await api.setMyTeacher(trimmed)
      } catch {
        if (saveChainRef.current === run) {
          setTeacherSaveError('名前をサーバに保存できませんでした。')
        }
      }
    })
    saveChainRef.current = run
  }

  useEffect(() => {
    let alive = true
    ;(async () => {
      const params = await getUrlParams()
      if (!alive) return
      const parsed = parseOpenParams(params)
      if (!parsed) {
        setScreen(s => (s.type === 'booting' ? { type: 'home' } : s)) // 再読み込みでパラメータが取れなかったとき、読み込み中のまま止めない
        return
      }
      if (navigatedRef.current) return
      setScreen({ type: 'booting' })
      try {
        const classes = await api.listClasses()
        if (!alive || navigatedRef.current) return
        const day = weekdayOf(ymdTokyo(new Date()))
        const matched = findClassForSlot(classes, day, parsed.period, parsed.teacher)
        if (matched) {
          setScreen({
            type: 'attendance',
            classId: matched.id,
            className: `${matched.gradeClass} ${matched.subject}`,
            cls: matched,
            initialPeriod: parsed.period,
          })
        } else {
          setUrlNotice(`今日（${day}）の${parsed.period}限に${parsed.teacher}さんの授業はありません`)
          setScreen({ type: 'home' })
        }
      } catch (e) {
        if (!alive) return
        setScreen({ type: 'bootError', error: e instanceof Error ? e.message : String(e) })
      }
    })()
    return () => { alive = false }
  }, [bootAttempt])

  const openFromHome = (next: Screen) => {
    navigatedRef.current = true
    setUrlNotice(null)
    setScreen(next)
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 dark:text-gray-100">
      <header className="bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 px-4 py-3 flex items-center gap-3">
        {screen.type !== 'home' && screen.type !== 'booting' && screen.type !== 'bootError' && (
          <button
            onClick={() => setScreen(screen.type === 'group' ? { type: 'board' } : { type: 'home' })}
            className="text-blue-600 dark:text-blue-400 text-sm"
          >
            ← 戻る
          </button>
        )}
        <h1 className="text-lg font-bold flex-1">
          {(screen.type === 'home' || screen.type === 'booting' || screen.type === 'bootError') && 'TapAttend'}
          {screen.type === 'attendance' && screen.className}
          {screen.type === 'students' && `${screen.className} - 生徒管理`}
          {screen.type === 'board' && '今日の出欠'}
          {screen.type === 'group' && `${screen.gradeClass} 欠席連絡`}
          {screen.type === 'urlSettings' && '授業時間に開く設定'}
        </h1>
        <button
          onClick={toggleDark}
          className="text-sm px-2 py-1 rounded border border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-300"
          title={isDark ? 'ライトモード' : 'ダークモード'}
        >
          {isDark ? '☀' : '🌙'}
        </button>
      </header>

      <main>
        {screen.type === 'booting' && (
          <div className="p-4 text-gray-400 text-center">読み込み中...</div>
        )}
        {screen.type === 'bootError' && (
          <div className="p-4 text-center">
            <p className="text-red-500 mb-2">読み込みに失敗しました: {screen.error}</p>
            <div className="flex justify-center gap-2">
              <button
                onClick={() => { setScreen({ type: 'booting' }); setBootAttempt(a => a + 1) }}
                className="text-sm border border-gray-300 dark:border-gray-600 dark:text-gray-300 px-3 py-1.5 rounded"
              >
                再読み込み
              </button>
              <button
                onClick={() => setScreen({ type: 'home' })}
                className="text-sm border border-gray-300 dark:border-gray-600 dark:text-gray-300 px-3 py-1.5 rounded"
              >
                ホームを開く
              </button>
            </div>
          </div>
        )}
        {screen.type === 'home' && (
          <ClassList
            teacherName={teacherName}
            onSelectTeacher={selectTeacher}
            teacherSaveError={teacherSaveError}
            onDismissTeacherSaveError={() => setTeacherSaveError(null)}
            onSelectClass={c =>
              openFromHome({ type: 'attendance', classId: c.id, className: `${c.gradeClass} ${c.subject}`, cls: c })
            }
            onManageStudents={(id, name) =>
              openFromHome({ type: 'students', classId: id, className: name })
            }
            onOpenBoard={() => openFromHome({ type: 'board' })}
            onOpenUrlSettings={classes => openFromHome({ type: 'urlSettings', initialClasses: classes })}
            urlNotice={urlNotice}
            onDismissNotice={() => setUrlNotice(null)}
          />
        )}
        {screen.type === 'attendance' && (
          <AttendanceSheet
            classId={screen.classId}
            classNameLabel={screen.className}
            cls={screen.cls}
            isDark={isDark}
            initialPeriod={screen.initialPeriod}
          />
        )}
        {screen.type === 'students' && (
          <StudentManager classId={screen.classId} />
        )}
        {screen.type === 'board' && (
          <TodayBoard onSelectGroup={(groupSsId, gradeClass) => setScreen({ type: 'group', groupSsId, gradeClass })} />
        )}
        {screen.type === 'group' && <GroupBoard groupSsId={screen.groupSsId} />}
        {screen.type === 'urlSettings' && <UrlSettings initialClasses={screen.initialClasses} />}
      </main>
      <footer className="px-4 py-6 text-xs text-gray-400 flex gap-4">
        <ManualLink />
        {myEmail !== null && <span>ログイン中：{myEmail || '（取得できませんでした）'}</span>}
      </footer>
    </div>
  )
}

export default App
