// 順方向検索（ソース → PDF）の補正。
//
// synctex view が返すのは「その行の記録を含む PDF の行の箱」で、和文の段落では記録が少ないため、
// ソースの 1 行が PDF の 2 行にまたがっても片方しか返らない（どちらが返るかも決まらない）。
// そこでソースの行の文字列を PDF のページの文字から探し、その行が組まれた範囲を行ごとの矩形で返す。
// 探すのは synctex が返した箱の近くだけで、見つからなければ synctex の箱をそのまま使う。

import type { Rect, ViewBox } from './coords'
import { pdfToSynctex } from './coords'

/** PDF のページの 1 文字（synctex の座標: bp、ページの左上が原点） */
export interface PageChar {
  char: string
  left: number
  right: number
  baseline: number
  /** 文字の大きさ（フォントの大きさ） */
  size: number
}

/** PDF.js の getTextContent が返す文字列の要素（使う部分だけ） */
export interface TextItemLike {
  str: string
  /** PDF の座標の変換行列 [a, b, c, d, e, f]。(e, f) がベースラインの左端 */
  transform: readonly number[]
  /** PDF の座標での幅 */
  width: number
}

/** これより短い文字列では探さない（別の場所の同じ文字に当たらないように） */
const MIN_NEEDLE = 3
/** synctex の箱からこれより離れた場所の文字列は使わない [bp]（10pt の本文で 7 行ほど） */
const MAX_DISTANCE = 120
/** 先頭と末尾をつなげるとき、元の長さの 2 倍に足してよい文字数（\today など長く組まれる命令の分） */
const JOIN_SLACK = 20
/** 前の文字より左に戻り、ベースラインがこれ以上（文字の大きさに対する割合）下がれば次の行 */
const NEW_LINE = 0.5

/**
 * ページの文字列の要素を 1 文字ずつに分ける（空白は除く）。横書きの要素だけを扱う。
 * 要素の中の文字の位置は幅を文字数で等分して求める（和文は等幅なので、ずれても 1 文字未満）
 */
export function pageChars(items: readonly TextItemLike[], viewBox: ViewBox): PageChar[] {
  const chars: PageChar[] = []
  for (const item of items) {
    const [a, b, c, d, e, f] = item.transform
    if (!item.str || b !== 0 || c !== 0 || a <= 0) continue
    const step = item.width / item.str.length
    const { x, y } = pdfToSynctex(viewBox, { x: e, y: f })
    for (let i = 0; i < item.str.length; i++) {
      const char = item.str[i]
      if (/\s/.test(char)) continue
      chars.push({ char, left: x + step * i, right: x + step * (i + 1), baseline: y, size: Math.abs(d) })
    }
  }
  return chars
}

/**
 * ソースの行の文字列 `text`（flattenLine で取り出したもの）が組まれた範囲を、PDF の行ごとの矩形で返す。
 * `anchors` は synctex が返した同じページの箱。全体が見つからなければ先頭と末尾をそれぞれ短くして探す
 * （\ref の番号など、ソースと PDF で文字が違う部分があっても残りで見つける）。見つからなければ null
 */
export function locateLine(chars: readonly PageChar[], text: string, anchors: readonly Rect[]): Rect[] | null {
  if (text.length < MIN_NEEDLE || anchors.length === 0) return null
  const page = chars.map((c) => c.char).join('')
  const distanceOf = (start: number, end: number) => spanDistance(chars, start, end, anchors)

  const whole = nearest(occurrences(page, text, text.length), distanceOf)
  if (whole) return toRects(chars, whole.start, whole.end)

  const heads = longestPiece(page, (n) => text.slice(0, n), text.length - 1)
  const tails = longestPiece(page, (n) => text.slice(text.length - n), text.length - 1)
  // 先頭の一部から末尾の一部までを 1 つの範囲にする（元の長さより大きく離れていないもの。短いものから）
  const joined: Span[] = []
  for (const head of heads) {
    for (const tail of tails) {
      if (tail.start >= head.start && tail.end > head.end && tail.end - head.start <= text.length * 2 + JOIN_SLACK) {
        joined.push({ start: head.start, end: tail.end })
      }
    }
  }
  joined.sort((x, y) => x.end - x.start - (y.end - y.start))
  // つなげられなければ、長く一致したほうだけを使う
  const [longer, shorter] = pieceLength(heads) >= pieceLength(tails) ? [heads, tails] : [tails, heads]
  const found = nearest(joined, distanceOf) ?? nearest(longer, distanceOf) ?? nearest(shorter, distanceOf)
  return found ? toRects(chars, found.start, found.end) : null
}

interface Span {
  start: number
  end: number
}

/** `page` に `needle` が現れる範囲をすべて */
function occurrences(page: string, needle: string, length: number): Span[] {
  const spans: Span[] = []
  for (let i = page.indexOf(needle); i >= 0; i = page.indexOf(needle, i + 1)) spans.push({ start: i, end: i + length })
  return spans
}

function pieceLength(spans: readonly Span[]): number {
  return spans.length > 0 ? spans[0].end - spans[0].start : 0
}

/** `piece(n)`（長さ n の部分）が現れる範囲を、見つかる最も長い n について返す */
function longestPiece(page: string, piece: (n: number) => string, longest: number): Span[] {
  for (let n = longest; n >= MIN_NEEDLE; n--) {
    const spans = occurrences(page, piece(n), n)
    if (spans.length > 0) return spans
  }
  return []
}

/** synctex の箱に最も近い範囲（MAX_DISTANCE より遠ければ null）。同じ距離なら先に並んでいるもの */
function nearest(spans: readonly Span[], distanceOf: (start: number, end: number) => number): Span | null {
  let best: Span | null = null
  let bestDistance = MAX_DISTANCE
  for (const span of spans) {
    const d = distanceOf(span.start, span.end)
    if (d < bestDistance || (d === bestDistance && !best)) {
      best = span
      bestDistance = d
    }
  }
  return best
}

/** 範囲の文字と synctex の箱との縦の距離（重なれば 0） */
function spanDistance(chars: readonly PageChar[], start: number, end: number, anchors: readonly Rect[]): number {
  let best = Infinity
  for (let i = start; i < end; i++) {
    const { top, bottom } = charBand(chars[i])
    for (const a of anchors) {
      best = Math.min(best, Math.max(0, a.top - bottom, top - (a.top + a.height)))
    }
  }
  return best
}

/** 文字の縦の範囲（ベースラインより上に 0.9、下に 0.2 文字分） */
function charBand(c: PageChar): { top: number; bottom: number } {
  return { top: c.baseline - c.size * 0.9, bottom: c.baseline + c.size * 0.2 }
}

/** 範囲の文字を PDF の行ごとにまとめて矩形にする */
function toRects(chars: readonly PageChar[], start: number, end: number): Rect[] {
  const rects: Rect[] = []
  let group: PageChar[] = []
  const flush = () => {
    if (group.length === 0) return
    const left = Math.min(...group.map((c) => c.left))
    const right = Math.max(...group.map((c) => c.right))
    const top = Math.min(...group.map((c) => charBand(c).top))
    const bottom = Math.max(...group.map((c) => charBand(c).bottom))
    rects.push({ left, top, width: right - left, height: bottom - top })
    group = []
  }
  for (let i = start; i < end; i++) {
    const c = chars[i]
    const prev = group.at(-1)
    // 上付き・下付きの文字はベースラインがずれても同じ行
    if (prev && c.left < prev.left && c.baseline - prev.baseline > prev.size * NEW_LINE) flush()
    group.push(c)
  }
  flush()
  return rects
}
