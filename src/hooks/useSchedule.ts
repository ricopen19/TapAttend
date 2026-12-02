import { useEffect, useState } from 'react'
import { api } from '../gas/api'
import type { Schedule } from '../utils/remainingLessons'

// ponytail: 予定（試験・休業期間・祝日）は変わりにくいので、タブを開いている間は1回だけ取得して共有する。
// 失敗したら次回また取りにいく。
let schedulePromise: Promise<Schedule> | null = null

function loadSchedule(): Promise<Schedule> {
  schedulePromise ??= api.getSchedule().catch(e => { schedulePromise = null; throw e })
  return schedulePromise
}

export function useSchedule(): { schedule: Schedule | null; error: string | null } {
  const [state, setState] = useState<{ schedule: Schedule | null; error: string | null }>({ schedule: null, error: null })
  useEffect(() => {
    let alive = true
    loadSchedule().then(
      schedule => alive && setState({ schedule, error: null }),
      e => {
        console.error('予定（試験・休業期間・祝日）の取得に失敗しました:', e)
        if (alive) setState({ schedule: null, error: e instanceof Error ? e.message : String(e) })
      },
    )
    return () => { alive = false }
  }, [])
  return state
}
