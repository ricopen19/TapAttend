// node src/utils/openByUrl.check.ts
import { weekdayOf } from './lessonPeriod.ts'
import { buildOpenUrl, findClassForSlot, parseOpenParams, slotsByPeriodForTeacher, uniqueTeachers } from './openByUrl.ts'

const eq = (actual: unknown, expected: unknown, label: string) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  }
}

const classA = { id: 'a', teacher: '田中', timetable: '月1,水3' }
const classB = { id: 'b', teacher: '佐藤', timetable: '水3' }
const classC = { id: 'c', teacher: '田中', timetable: '月3,金3' }

// 日付の文字列から曜日: タイムゾーンに関係なく 2026-12-16 が水になる
eq(weekdayOf('2026-12-16'), '水', '2026-12-16 は水')
eq(weekdayOf('2026-12-13'), '日', '2026-12-13 は日')

// 曜日・時限・担当教員 → クラス
eq(findClassForSlot([classA, classB], weekdayOf('2026-12-16'), 3, '田中'), classA, '水3・田中 → クラスA')
eq(findClassForSlot([classA, classB], weekdayOf('2026-12-16'), 1, '田中'), null, '水1・田中 → 該当なし')
eq(findClassForSlot([classA, classB], weekdayOf('2026-12-13'), 1, '田中'), null, '日1・田中 → 該当なし')

// 担当教員の前後の空白を除いた完全一致
const classSpace = { id: 's', teacher: ' 田中 ', timetable: '水3' }
eq(findClassForSlot([classSpace], weekdayOf('2026-12-16'), 3, '田中'), classSpace, '前後空白ありの担当教員も一致する')
eq(findClassForSlot([{ id: 'empty', teacher: '', timetable: '水3' }], '水', 3, ''), null, '空の担当教員は一致しない')

// 2つ以上のクラスが当たったときはクラス一覧の並び順で最初のもの
eq(findClassForSlot([classC, classA], '月', 3, '田中'), classC, '複数一致時は先頭を返す')

// 担当教員 → 時限ごとの曜日（曜日は月→土の順、無い時限は出さない）
eq(
  slotsByPeriodForTeacher([classA, classC], '田中'),
  [
    { period: 1, days: ['月'] },
    { period: 3, days: ['月', '水', '金'] },
  ],
  '田中の時限ごとの曜日',
)
eq(
  slotsByPeriodForTeacher([{ teacher: '鈴木', timetable: '土2,月2,水2,土2' }], '鈴木'),
  [{ period: 2, days: ['月', '水', '土'] }],
  '曜日は月→土の順・重複なし',
)
eq(slotsByPeriodForTeacher([classA], '存在しない'), [], '担当クラスなし')

// URL パラメータ解釈
eq(parseOpenParams({ teacher: '田中', period: '3' }), { teacher: '田中', period: 3 }, '正常パラメータ')
eq(parseOpenParams({ teacher: ' 田中 ', period: '7' }), { teacher: '田中', period: 7 }, '1〜7 の整数と前後空白')
eq(parseOpenParams({}), null, 'パラメータなし')
eq(parseOpenParams({ teacher: '田中' }), null, 'period なし')
eq(parseOpenParams({ period: '3' }), null, 'teacher なし')
eq(parseOpenParams({ teacher: '   ', period: '3' }), null, 'teacher 空白のみ')
eq(parseOpenParams({ teacher: '田中', period: '0' }), null, 'period 0 は無効')
eq(parseOpenParams({ teacher: '田中', period: '8' }), null, 'period 8 は無効')
eq(parseOpenParams({ teacher: '田中', period: '3.5' }), null, 'period 小数は無効')
eq(parseOpenParams({ teacher: '田中', period: '3限' }), null, 'period 数値以外は無効')

// 担当教員一覧・URL 生成
eq(uniqueTeachers([classA, classB, classSpace, { teacher: '' }, { teacher: '  ' }]), ['佐藤', '田中'], '空でない重複なし一覧')
eq(
  buildOpenUrl('https://script.google.com/macros/s/abc/exec', '田中', 3),
  'https://script.google.com/macros/s/abc/exec?teacher=%E7%94%B0%E4%B8%AD&period=3',
  'URL 生成',
)

console.log('openByUrl: OK')
