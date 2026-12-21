import type { CountedLesson, Schedule } from '../utils/remainingLessons'
import type { AttendanceData, AttendanceEdit, AttendanceStatus, BoardGroup, BoardInit, BoardRowData, HomeroomAttendance, Lesson, SchoolClass, Student } from '../types'

interface GoogleScriptRunner {
  withSuccessHandler: (fn: (result: unknown) => void) => GoogleScriptRunner
  withFailureHandler: (fn: (error: Error) => void) => GoogleScriptRunner
}

// google.script.run はGASが実行時に注入する動的オブジェクトで、呼び出す関数名ぶんの
// メソッドを静的に型付けできない。ここだけ index シグネチャに逃がす。
type GoogleScriptRunnerCallable = GoogleScriptRunner & Record<string, (...args: unknown[]) => void>

type GoogleScriptUrl = {
  getLocation?: (callback: (loc: { parameter?: Record<string, string> }) => void) => void
}

declare global {
  interface Window {
    google?: { script?: { run?: GoogleScriptRunnerCallable; url?: GoogleScriptUrl } }
  }
}

// URL パラメータを読む。GAS の iframe では location.search が空のため google.script.url.getLocation を使う。
// GAS 外（npm run dev）では location.search から読む。
export function getUrlParams(): Promise<Record<string, string>> {
  const getLocation = window.google?.script?.url?.getLocation
  if (getLocation) {
    return new Promise(resolve => {
      const timer = setTimeout(() => resolve({}), 3000)
      try {
        getLocation(loc => {
          clearTimeout(timer)
          resolve(loc?.parameter ?? {})
        })
      } catch {
        clearTimeout(timer)
        resolve({})
      }
    })
  }
  return Promise.resolve(Object.fromEntries(new URLSearchParams(window.location.search)))
}

// ponytail: fetch+doPost方式を試したが、サンドボックスiframe→script.google.comへの
// クロスオリジンリクエストは認証Cookieが送られず401になり、組織アカウント限定のアクセス制御と
// 両立できなかった（アクセスを「全員」に緩めるのは生徒データを扱う上で不可）。
// google.script.run はGoogleが認証込みで面倒を見てくれる分、これが現実的な選択。
// GAS Webアプリはまれに応答が返らず固まることがあるため、タイムアウトだけは設けておく。
const TIMEOUT_MS = 20000

// ponytail: GASの実行環境（HtmlService）外では google.script.run が存在しない。
// `npm run dev` でのローカル動作確認はUIの見た目だけで、データ操作はGASデプロイ後に検証する。
function run<T>(functionName: string, ...args: unknown[]): Promise<T> {
  const runner = window.google?.script?.run
  if (!runner) {
    return Promise.reject(new Error('google.script.run が利用できません。GAS上で開いてください。'))
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('サーバーからの応答がありません（タイムアウト）。時間をおいて再試行してください。'))
    }, TIMEOUT_MS)
    const bound = runner
      .withSuccessHandler((result: unknown) => { clearTimeout(timer); resolve(result as T) })
      .withFailureHandler((error: Error) => { clearTimeout(timer); reject(error) }) as GoogleScriptRunnerCallable
    bound[functionName](...args)
  })
}

// これまでの授業日を補う確認画面の内容（T49）。lessons は作る授業日（日付順）
export type BackfillPreview = { kind: 'noTerms' } | { kind: 'noTimetable' } | { kind: 'ok'; termName: string; termStart: string; lessons: CountedLesson[] }

export const api = {
  listClasses: () => run<SchoolClass[]>('listClasses'),
  createClass: (gradeClass: string, subject: string, teacher: string) =>
    run<SchoolClass>('createClass', gradeClass, subject, teacher),
  renameClass: (id: string, gradeClass: string, subject: string, teacher: string) =>
    run<void>('renameClass', id, gradeClass, subject, teacher),
  saveTimetables: (changes: { id: string; timetable: string }[]) => run<void>('saveTimetables', changes),
  getSchedule: () => run<Schedule>('getSchedule'),
  deleteClass: (id: string) => run<void>('deleteClass', id),
  getStudents: (id: string) => run<Student[]>('getStudents', id),
  syncRoster: (id: string) => run<Student[]>('syncRoster', id),
  // google.script.run は null のプロパティを落とすことがあり、時限未設定・未記録セルの status が undefined で届く。ここで null に戻す
  getAttendanceData: async (id: string) => {
    const data = await run<AttendanceData>('getAttendanceData', id)
    const records = Object.fromEntries(Object.entries(data.records).map(([key, cells]) => [
      key,
      Object.fromEntries(Object.entries(cells).map(([n, cell]) => [n, { ...cell, status: cell.status ?? null }])),
    ]))
    return { ...data, lessons: data.lessons.map(l => ({ ...l, period: l.period ?? null })), records, inherited: data.inherited ?? {} }
  },
  // 戻り値の inherited は引き継ぎで決まる出欠（出席番号 -> 状態）。無い生徒は出席から始まる
  addLesson: (id: string, lesson: Lesson) => run<Lesson & { inherited: Record<number, AttendanceStatus> }>('addLesson', id, lesson.date, lesson.period),
  // 未記録の授業日を記録済みにする（空のセルはサーバが埋める。結果は読み直して受け取る）
  recordLesson: (id: string, lesson: Lesson) => run<void>('recordLesson', id, lesson.date, lesson.period),
  setLessonCancelled: (id: string, lesson: Lesson, cancelled: boolean) =>
    run<void>('setLessonCancelled', id, lesson.date, lesson.period, cancelled),
  previewBackfill: (id: string) => run<BackfillPreview>('previewBackfill', id),
  backfillLessons: (id: string) => run<number>('backfillLessons', id),
  deleteLesson: (id: string, lesson: Lesson) => run<void>('deleteLesson', id, lesson.date, lesson.period),
  updateLesson: (id: string, from: Lesson, to: Lesson) =>
    run<void>('updateLesson', id, from.date, from.period, to.date, to.period),
  saveAttendanceEdits: (id: string, edits: AttendanceEdit[]) =>
    run<void>('saveAttendanceEdits', id, edits),
  // 今日の出欠と SHR（サーバは Board.gs）。初回取得は getBoardInit の1往復で学年組一覧と登校日判定を受け取り、登校学年の組だけ getBoardRow を呼ぶ
  // google.script.run は null のプロパティを落とすことがあるので、allOff / byGrade[*] を null に戻す
  getBoardInit: async () => {
    const init = await run<BoardInit>('getBoardInit')
    const byGrade = Object.fromEntries(
      Object.entries(init.dayStatus?.byGrade ?? {}).map(([g, off]) => [g, off ?? null]),
    )
    return {
      groups: init.groups,
      dayStatus: { allOff: init.dayStatus?.allOff ?? null, byGrade },
    }
  },
  getBoardRow: (groupSsId: string, teachers: Record<string, string>) => run<BoardRowData>('getBoardRow', groupSsId, teachers),
  // google.script.run は null のプロパティを落とすので、未記録セルの status を null に戻す
  getBoardGroup: async (groupSsId: string) => {
    const group = await run<BoardGroup>('getBoardGroup', groupSsId)
    const columns = group.columns.map(c => ({
      ...c,
      cells: Object.fromEntries(Object.entries(c.cells).map(([n, cell]) => [n, { ...cell, status: cell.status ?? null }])),
    }))
    return { ...group, columns }
  },
  saveBoardEdits: (groupSsId: string, edits: AttendanceEdit[]) => run<void>('saveBoardEdits', groupSsId, edits),
  recordShr: (groupSsId: string, date: string) => run<void>('recordShr', groupSsId, date),
  // 担任出席簿（T62）。google.script.run は null のプロパティを落とすので、column.period / cell.status / dayOffs を復元する
  getHomeroomAttendance: async (groupSsId: string, startDate: string, endDate: string) => {
    const data = await run<HomeroomAttendance>('getHomeroomAttendance', groupSsId, startDate, endDate)
    const columns = (data.columns ?? []).map(c => ({
      ...c,
      period: c.period ?? null,
      cells: Object.fromEntries(
        Object.entries(c.cells ?? {}).map(([n, cell]) => [n, { ...cell, status: cell.status ?? null }]),
      ),
    }))
    return { ...data, columns, dayOffs: data.dayOffs ?? {} }
  },
  // T57: 開いた人のメールアドレスと「教員」タブの担当教員名を返す（メールが取れなければ両方空文字）
  getMyTeacher: () => run<{ email: string; teacher: string }>('getMyTeacher'),
  setMyTeacher: (name: string) => run<void>('setMyTeacher', name),
  // T54: Web アプリの /exec URL を返す
  getWebAppUrl: () => run<string>('getWebAppUrl'),
}
