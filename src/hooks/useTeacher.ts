import { useEffect, useRef, useState } from 'react'
import { api } from '../gas/api'

const STORAGE_KEY = 'tapattend-teacher'

// 担当フィルタの登録名（T34, T57）。端末の localStorage で先に表示し、起動時に1回だけ「教員」タブと同期する。
// メールアドレスが取れなければ localStorage だけで動く。保存は1つずつ順に送る（サーバで書き込み順が入れ替わらないように）。
export function useTeacher() {
  const [teacherName, setTeacherName] = useState(() => localStorage.getItem(STORAGE_KEY) || '')
  const [myEmail, setMyEmail] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const emailRef = useRef('')
  const userChangedRef = useRef(false)
  // 先頭は起動時の getMyTeacher。名前の保存はその後ろに並ぶので、メールアドレスが決まってから送られる
  const saveChainRef = useRef<Promise<void>>(Promise.resolve())

  useEffect(() => {
    if (teacherName) localStorage.setItem(STORAGE_KEY, teacherName)
    else localStorage.removeItem(STORAGE_KEY)
  }, [teacherName])

  useEffect(() => {
    let alive = true
    saveChainRef.current = api.getMyTeacher().then(
      ({ email, teacher }) => {
        if (!alive) return
        emailRef.current = email
        setMyEmail(email)
        if (!email || userChangedRef.current) return
        if (teacher) {
          setTeacherName(teacher)
          return
        }
        // 移行後に初めて開いたとき: 端末の名前で何も聞かずに行を足す（失敗は表示しない。次に開いたときにまた足す）
        const local = localStorage.getItem(STORAGE_KEY)
        if (local) return api.setMyTeacher(local).catch(() => {})
      },
      () => {
        if (alive) setMyEmail('')
      },
    )
    return () => { alive = false }
  }, [])

  const selectTeacher = (name: string) => {
    const trimmed = name.trim()
    if (!trimmed) return
    userChangedRef.current = true
    setTeacherName(trimmed)
    setSaveError(null)
    // 前の段（起動時の同期を含む）が失敗していても、この保存は送る
    const run: Promise<void> = saveChainRef.current.catch(() => {}).then(async () => {
      if (!emailRef.current) return
      try {
        await api.setMyTeacher(trimmed)
      } catch {
        if (saveChainRef.current === run) setSaveError('名前をサーバに保存できませんでした。')
      }
    })
    saveChainRef.current = run
  }

  return { teacherName, myEmail, saveError, selectTeacher, dismissSaveError: () => setSaveError(null) }
}
