// node src/utils/lessonPeriod.check.ts
import { autoPeriod, periodsOn, weekdayOf } from './lessonPeriod.ts'

const eq = (actual: unknown, expected: unknown, label: string) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  }
}

eq(autoPeriod('月1,水3', '月', []), 1, 'コマが1つならその時限')
eq(autoPeriod('月1,月2', '月', []), null, '2コマなら選ぶ')
eq(autoPeriod('月1', '火', []), null, '0コマなら選ぶ')
eq(autoPeriod('', '月', []), null, '時間割が空なら選ぶ')
eq(autoPeriod('月1', '月', [1]), null, '今日のコマが1つでも、その時限の授業日が既にあれば選ぶ')
eq(autoPeriod('月1', '月', [2, null]), 1, '別の時限・時限未設定の授業日は関係ない')
eq(autoPeriod('月1,月1', '月', []), 1, '同じコマの重複は1つ')
eq(periodsOn('月1,水3,月2', '月'), [1, 2], '曜日の時限')
console.log('lessonPeriod: OK')

// 授業日追加ダイアログ: 日付から曜日を出し、強調する時限と初期選択を決める
eq(weekdayOf('2026-12-07'), '月', '日付の曜日はタイムゾーンに関係なく決まる')
eq(weekdayOf('2026-12-06'), '日', '日曜')
eq([autoPeriod('月1,水3', weekdayOf('2026-12-07'), []), periodsOn('月1,水3', weekdayOf('2026-12-07'))], [1, [1]], '初期選択1限・強調[1]')
eq(autoPeriod('月1,水3', weekdayOf('2026-12-07'), [1]), null, '既にある時限は初期選択なし')
eq([autoPeriod('月1,月4', weekdayOf('2026-12-07'), []), periodsOn('月1,月4', weekdayOf('2026-12-07'))], [null, [1, 4]], '2コマなら初期選択なし・強調[1,4]')
eq([autoPeriod('月1,水3', weekdayOf('2026-12-06'), []), periodsOn('月1,水3', weekdayOf('2026-12-06'))], [null, []], '日曜は選択も強調もなし')
