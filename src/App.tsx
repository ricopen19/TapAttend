import { useEffect, useRef, useState } from 'react'
import { api, getUrlParams } from './gas/api'
import { ClassList } from './components/ClassList'
import { AttendanceSheet } from './components/AttendanceSheet'
import { StudentManager } from './components/StudentManager'
import { TodayBoard } from './components/TodayBoard'
import { GroupBoard } from './components/GroupBoard'
import { HomeroomAttendance } from './components/HomeroomAttendance'
import { UrlSettings } from './components/UrlSettings'
import { ManualLink } from './components/ManualLink'
import { useDarkMode } from './hooks/useDarkMode'
import { useTeacher } from './hooks/useTeacher'
import { weekdayOf } from './utils/lessonPeriod'
import { findClassForSlot, parseOpenParams } from './utils/openByUrl'
import { ymdTokyo } from './utils/termStats'
import {
  HOMEROOM_GROUP_STORAGE_KEY,
  homeroomGroupOptions,
  resolveInitialGroupSsId,
  type HomeroomGroupOption,
} from './utils/homeroomAttendance'
import type { SchoolClass } from './types'

type Screen =
  | { type: 'booting' }
  | { type: 'bootError'; error: string }
  | { type: 'home' }
  | { type: 'attendance'; classId: string; className: string; cls: SchoolClass; initialPeriod?: number }
  | { type: 'students'; classId: string; className: string }
  | { type: 'board' }
  | { type: 'group'; groupSsId: string; gradeClass: string }
  | { type: 'homeroom'; groupSsId: string; gradeClass: string; from: 'home' | 'group'; groupOptions?: HomeroomGroupOption[] }
  | { type: 'urlSettings'; initialClasses: SchoolClass[] | null }

function App() {
  const [screen, setScreen] = useState<Screen>({ type: 'home' })
  const [urlNotice, setUrlNotice] = useState<string | null>(null)
  const [bootAttempt, setBootAttempt] = useState(0)
  // URL のパラメータを読み終える前に、先生がホームから別の画面を開いたら、URL での起動はやめる
  const navigatedRef = useRef(false)
  const { isDark, toggle: toggleDark } = useDarkMode()
  // 担当フィルタの登録名。画面下の「ログイン中」は、どのアカウントで担当教員名が決まったかを示す
  const { teacherName, myEmail, saveError: teacherSaveError, selectTeacher, dismissSaveError } = useTeacher()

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

  const openHomeroomFromHome = (classes: SchoolClass[]) => {
    const groupOptions = homeroomGroupOptions(classes)
    const saved = localStorage.getItem(HOMEROOM_GROUP_STORAGE_KEY)
    const initialId = resolveInitialGroupSsId(groupOptions, saved)
    const target = groupOptions.find(o => o.groupSsId === initialId)
    if (!target) return
    openFromHome({
      type: 'homeroom',
      groupSsId: target.groupSsId,
      gradeClass: target.gradeClass,
      from: 'home',
      groupOptions,
    })
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 dark:text-gray-100">
      <header className="bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 px-4 py-3 flex items-center gap-3">
        {screen.type !== 'home' && screen.type !== 'booting' && screen.type !== 'bootError' && (
          <button
            onClick={() =>
              setScreen(
                screen.type === 'group'
                  ? { type: 'board' }
                  : screen.type === 'homeroom' && screen.from === 'group'
                    ? { type: 'group', groupSsId: screen.groupSsId, gradeClass: screen.gradeClass }
                    : { type: 'home' },
              )
            }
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
          {screen.type === 'homeroom' && `${screen.gradeClass} 担任出席簿`}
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
            onDismissTeacherSaveError={dismissSaveError}
            onSelectClass={c =>
              openFromHome({ type: 'attendance', classId: c.id, className: `${c.gradeClass} ${c.subject}`, cls: c })
            }
            onManageStudents={(id, name) =>
              openFromHome({ type: 'students', classId: id, className: name })
            }
            onOpenBoard={() => openFromHome({ type: 'board' })}
            onOpenHomeroom={openHomeroomFromHome}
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
        {screen.type === 'group' && (
          <GroupBoard
            groupSsId={screen.groupSsId}
            onOpenHomeroom={() =>
              setScreen({
                type: 'homeroom',
                groupSsId: screen.groupSsId,
                gradeClass: screen.gradeClass,
                from: 'group',
              })
            }
          />
        )}
        {screen.type === 'homeroom' && (
          <HomeroomAttendance
            groupSsId={screen.groupSsId}
            groupOptions={screen.from === 'home' ? screen.groupOptions : undefined}
            onChangeGroup={
              screen.from === 'home'
                ? (groupSsId, gradeClass) => {
                    localStorage.setItem(HOMEROOM_GROUP_STORAGE_KEY, groupSsId)
                    setScreen({ ...screen, groupSsId, gradeClass })
                  }
                : undefined
            }
          />
        )}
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
