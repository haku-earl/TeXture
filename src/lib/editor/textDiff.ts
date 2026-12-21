// 外部変更でファイルを再読込するとき、変わった部分だけを置き換えるための差分計算。
// 文書全体を置き換えるとカーソルやスクロール位置が飛ぶため、先頭と末尾の共通部分は残す。

export interface Replacement {
  from: number
  to: number
  insert: string
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff
}

/**
 * `before` を `after` にする最小の置換（先頭・末尾の共通部分を除いた範囲）を返す。
 * 同じ内容なら null。サロゲートペアの途中では切らない。
 */
export function minimalReplace(before: string, after: string): Replacement | null {
  if (before === after) return null

  const minLength = Math.min(before.length, after.length)
  let start = 0
  while (start < minLength && before.charCodeAt(start) === after.charCodeAt(start)) start++

  let endBefore = before.length
  let endAfter = after.length
  while (
    endBefore > start &&
    endAfter > start &&
    before.charCodeAt(endBefore - 1) === after.charCodeAt(endAfter - 1)
  ) {
    endBefore--
    endAfter--
  }

  // 共通部分の境界がサロゲートペアを分断していたら、ペアごと置換範囲に含める
  if (start > 0 && isHighSurrogate(before.charCodeAt(start - 1))) start--
  if (endBefore < before.length && isLowSurrogate(before.charCodeAt(endBefore))) {
    endBefore++
    endAfter++
  }

  return { from: start, to: endBefore, insert: after.slice(start, endAfter) }
}
