import type { BoardRowData } from '../types'

// 全校の表の未記録の欄。今日が SHR のある日なのに今日の SHR の列が無い学年組（担任がまだ学年組の画面を開いていない）は、先頭に「SHR」を足す。
// shrDay は行とは別に届くので、どちらが先に届いても合わせられるよう、表示のときに足す
export const unrecordedWithShr = (row: Pick<BoardRowData, 'unrecorded' | 'hasShr'>, shrDay: boolean) =>
  shrDay && !row.hasShr ? ['SHR', ...row.unrecorded] : row.unrecorded
