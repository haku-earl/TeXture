import { describe, expect, it } from 'vitest'
import type { Rect, ViewBox } from './coords'
import { locateLine, pageChars, type TextItemLike } from './forwardMatch'
import { flattenLine } from './sourceMatch'

const VIEW_BOX: ViewBox = [0, 0, 595.28, 841.89]

const item = (str: string, x: number, y: number, width: number, size = 9.212): TextItemLike => ({
  str,
  transform: [size, 0, 0, size, x, y],
  width,
})

// tests/fixtures/docs/multi-file を A4 でビルドした 2 ページ目の段落（PDF.js の getTextContent の値）。
// ソースの 5〜8 行目が PDF の 3 行に組まれている:
//   A: 「ここからは…終わり、」(5 行目) +「二行目の文章は…始まりま」(6 行目)
//   B: 「す。和文の…なので、」(6 行目) +「クリックした…行を補」(7 行目)
//   C: 「正できるかを…使います。」(7 行目) +「四行目で段落が終わります。」(8 行目)
const PARAGRAPH = [
  item('ここからは複数行にわたる段落です。ソースの一行目はここで終わり、二行目の文章はここから始まりま', 81.149, 656.113, 442.19),
  item('す。和文の段落では', 71.937, 640.173, 82.966),
  item(' ', 154.903, 640.173, 3.346),
  item('SyncTeX', 158.249, 640.173, 38.994, 9.963),
  item(' ', 197.243, 640.173, 3.364, 9.963),
  item('が段落の終わりの行を返しがちなので、クリックした文字からソースの行を補', 200.607, 640.173, 322.725),
  item('正できるかを確かめるために使います。四行目で段落が終わります。', 71.937, 624.233, 285.581),
]
const SOURCE = [
  'ここからは複数行にわたる段落です。ソースの一行目はここで終わり、',
  '二行目の文章はここから始まります。和文の段落では SyncTeX が段落の終わりの行を返しがちなので、',
  'クリックした文字からソースの行を補正できるかを確かめるために使います。',
  '四行目で段落が終わります。',
]
/** synctex view が返した箱（行全体。h, v - H, W, H） */
const BOX_A: Rect = { left: 71.937, top: 186.882 - 9.212, width: 451.402, height: 9.212 }
const BOX_B: Rect = { left: 71.937, top: 203.654 - 10.044, width: 451.402, height: 10.044 }
const BOX_C: Rect = { left: 71.937, top: 218.763 - 9.212, width: 451.402, height: 9.212 }

const chars = pageChars(PARAGRAPH, VIEW_BOX)
const locate = (line: number, anchors: Rect[]) => locateLine(chars, flattenLine(SOURCE[line - 5]).text, anchors)
/** 矩形の中にある PDF の文字（中心で判定） */
const textIn = (r: Rect) =>
  chars
    .filter((c) => {
      const x = (c.left + c.right) / 2
      return x > r.left && x < r.left + r.width && c.baseline > r.top && c.baseline < r.top + r.height
    })
    .map((c) => c.char)
    .join('')

describe('pageChars', () => {
  it('要素を 1 文字ずつに分け、synctex の座標（ページの左上が原点）にする', () => {
    const result = pageChars([item('ここ', 81.149, 656.113, 18.424)], VIEW_BOX)
    expect(result.map((c) => c.char)).toEqual(['こ', 'こ'])
    expect(result[0].left).toBeCloseTo(81.149)
    expect(result[1].left).toBeCloseTo(90.361)
    expect(result[1].right).toBeCloseTo(99.573)
    expect(result[0].baseline).toBeCloseTo(841.89 - 656.113)
    expect(result[0].size).toBeCloseTo(9.212)
  })

  it('空白と、横書きでない要素は除く', () => {
    const rotated = { str: '縦', transform: [0, 10, -10, 0, 100, 100], width: 10 }
    expect(pageChars([item('a b', 0, 0, 30), item('', 0, 0, 0), rotated], VIEW_BOX).map((c) => c.char)).toEqual([
      'a',
      'b',
    ])
  })
})

describe('locateLine', () => {
  it('PDF の 2 行にまたがるソースの行は、組まれた範囲を行ごとに返す', () => {
    // synctex は 6 行目に B を先に返す（A も返すが、どちらが先かは決まらない）
    const rects = locate(6, [BOX_B, BOX_A])
    expect(rects?.map(textIn)).toEqual([
      '二行目の文章はここから始まりま',
      'す。和文の段落ではSyncTeXが段落の終わりの行を返しがちなので、',
    ])
    // 7 行目は synctex が B だけを返すが、C に組まれた部分も含める
    expect(locate(7, [BOX_B])?.map(textIn)).toEqual(['クリックした文字からソースの行を補', '正できるかを確かめるために使います。'])
  })

  it('1 行に収まるソースの行は、その部分だけ', () => {
    expect(locate(5, [BOX_A])?.map(textIn)).toEqual(['ここからは複数行にわたる段落です。ソースの一行目はここで終わり、'])
    expect(locate(8, [BOX_C])?.map(textIn)).toEqual(['四行目で段落が終わります。'])
  })

  it('矩形はベースラインの上下に文字の大きさの分だけ取る', () => {
    const [rect] = locate(8, [BOX_C]) ?? []
    expect(rect.top).toBeCloseTo(841.89 - 624.233 - 9.212 * 0.9)
    expect(rect.height).toBeCloseTo(9.212 * 1.1)
  })

  it('同じ文字列が複数あれば synctex の箱に近いもの', () => {
    const page = pageChars([item('同じ文です。', 72, 700, 60, 10), item('同じ文です。', 72, 600, 60, 10)], VIEW_BOX)
    const near = (y: number): Rect => ({ left: 72, top: 841.89 - y - 10, width: 400, height: 10 })
    expect(locateLine(page, '同じ文です。', [near(600)])?.[0].top).toBeCloseTo(841.89 - 600 - 9)
    expect(locateLine(page, '同じ文です。', [near(700)])?.[0].top).toBeCloseTo(841.89 - 700 - 9)
  })

  it('ソースと PDF で文字が違う部分があれば、一致した先頭と末尾をつなぐ', () => {
    // ソースの「--」は PDF では「–」になる
    const page = pageChars([item('前の文。区間A–Bを測る。次の文。', 72, 700, 170, 10)], VIEW_BOX)
    const box: Rect = { left: 72, top: 841.89 - 700 - 10, width: 400, height: 10 }
    const [rect] = locateLine(page, flattenLine('区間A--Bを測る。').text, [box]) ?? []
    expect(rect.left).toBeCloseTo(72 + 40)
    expect(rect.width).toBeCloseTo(90)
  })

  it('先頭か末尾の一方しか一致しなければ、その部分だけ', () => {
    const page = pageChars([item('前の文。2–3ページを見よ。', 72, 700, 140, 10)], VIEW_BOX)
    const box: Rect = { left: 72, top: 841.89 - 700 - 10, width: 400, height: 10 }
    const [rect] = locateLine(page, flattenLine('2--3 ページを見よ。').text, [box]) ?? []
    expect(rect.left).toBeCloseTo(72 + 60)
    expect(rect.width).toBeCloseTo(80)
  })

  it('上付きの文字があっても 1 つの矩形', () => {
    const page = pageChars([item('面積はx', 72, 700, 40, 10), item('2', 112, 703.5, 5, 7), item('です', 117, 700, 20, 10)], VIEW_BOX)
    const box: Rect = { left: 72, top: 841.89 - 700 - 10, width: 400, height: 10 }
    expect(locateLine(page, flattenLine('面積は$x^2$です').text, [box])).toHaveLength(1)
  })

  it('synctex の箱から遠い・文字列が短い・見つからないときは null', () => {
    expect(locate(8, [{ ...BOX_C, top: BOX_C.top + 200 }])).toBeNull()
    expect(locateLine(chars, '終わ', [BOX_C])).toBeNull()
    expect(locateLine(chars, 'どこにも無い文', [BOX_C])).toBeNull()
    expect(locateLine(chars, flattenLine('\\begin{itemize}').text, [BOX_C])).toBeNull()
    expect(locate(8, [])).toBeNull()
  })
})
