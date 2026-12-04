import { useEffect, useState } from 'react'
import { api } from './gas/api'
import { ClassList } from './components/ClassList'
import { AttendanceSheet } from './components/AttendanceSheet'
import { StudentManager } from './components/StudentManager'
import { TodayBoard } from './components/TodayBoard'
import { GroupBoard } from './components/GroupBoard'
import { useDarkMode } from './hooks/useDarkMode'
import type { SchoolClass } from './types'

type Screen =
  | { type: 'home' }
  | { type: 'attendance'; classId: string; className: string; cls: SchoolClass }
  | { type: 'students'; classId: string; className: string }
  | { type: 'board' }
  | { type: 'group'; groupSsId: string; gradeClass: string }

function App() {
  const [screen, setScreen] = useState<Screen>({ type: 'home' })
  const { isDark, toggle: toggleDark } = useDarkMode()
  // T40 スパイク: executeAs USER_DEPLOYING のまま操作者のメールが取れるかを確かめる表示。本人のアドレスだけが出る
  const [myEmail, setMyEmail] = useState<string | null>(null)
  useEffect(() => { api.getMyEmail().then(setMyEmail, () => setMyEmail('')) }, [])

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 dark:text-gray-100">
      <header className="bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 px-4 py-3 flex items-center gap-3">
        {screen.type !== 'home' && (
          <button
            onClick={() => setScreen(screen.type === 'group' ? { type: 'board' } : { type: 'home' })}
            className="text-blue-600 dark:text-blue-400 text-sm"
          >
            ← 戻る
          </button>
        )}
        <h1 className="text-lg font-bold flex-1">
          {screen.type === 'home' && 'TapAttend'}
          {screen.type === 'attendance' && screen.className}
          {screen.type === 'students' && `${screen.className} - 生徒管理`}
          {screen.type === 'board' && '今日の出欠'}
          {screen.type === 'group' && `${screen.gradeClass} 欠席連絡`}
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
        {screen.type === 'home' && (
          <ClassList
            onSelectClass={c =>
              setScreen({ type: 'attendance', classId: c.id, className: `${c.gradeClass} ${c.subject}`, cls: c })
            }
            onManageStudents={(id, name) =>
              setScreen({ type: 'students', classId: id, className: name })
            }
            onOpenBoard={() => setScreen({ type: 'board' })}
          />
        )}
        {screen.type === 'attendance' && (
          <AttendanceSheet classId={screen.classId} classNameLabel={screen.className} cls={screen.cls} isDark={isDark} />
        )}
        {screen.type === 'students' && (
          <StudentManager classId={screen.classId} />
        )}
        {screen.type === 'board' && (
          <TodayBoard onSelectGroup={(groupSsId, gradeClass) => setScreen({ type: 'group', groupSsId, gradeClass })} />
        )}
        {screen.type === 'group' && <GroupBoard groupSsId={screen.groupSsId} />}
      </main>
      {myEmail !== null && (
        <footer className="px-4 py-6 text-xs text-gray-400">ログイン中：{myEmail || '（取得できませんでした）'}</footer>
      )}
    </div>
  )
}

export default App
