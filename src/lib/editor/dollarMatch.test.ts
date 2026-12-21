import { describe, expect, it } from 'vitest'
import { findPairAt, scanDollars } from './dollarMatch'

/** 組を [開きの位置, 閉じの位置 or null] の形にする */
function simplify(text: string) {
  return scanDollars(text).map((p) => [p.open.from, p.close ? p.close.from : null, p.open.display])
}

describe('scanDollars', () => {
  it('インライン数式', () => {
    expect(simplify('a $x$ b $y$')).toEqual([
      [2, 4, false],
      [8, 10, false],
    ])
  })

  it('ディスプレイ数式 $$', () => {
    expect(simplify('$$x^2$$')).toEqual([[0, 5, true]])
  })

  it('エスケープされた \\$ は数式にならない', () => {
    expect(simplify('価格は \\$5 と $x$')).toEqual([[10, 12, false]])
  })

  it('\\\\ の直後の $ は数式', () => {
    expect(simplify('a\\\\$x$')).toEqual([[3, 5, false]])
  })

  it('コメント中の $ は無視する', () => {
    expect(simplify('$a$ % $b\n$c$')).toEqual([
      [0, 2, false],
      [9, 11, false],
    ])
  })

  it('\\% の後はコメントではない', () => {
    expect(simplify('10\\% $x$')).toEqual([[5, 7, false]])
  })

  it('空行で閉じ忘れを打ち切る', () => {
    expect(simplify('$x\n\n$y$')).toEqual([
      [0, null, false],
      [4, 6, false],
    ])
  })

  it('空白だけの行も空行とみなす', () => {
    expect(simplify('$x\n  \t\n$y$')).toEqual([
      [0, null, false],
      [7, 9, false],
    ])
  })

  it('段落内の改行はまたいでよい', () => {
    expect(simplify('$x +\ny$')).toEqual([[0, 6, false]])
  })

  it('閉じが無ければ null', () => {
    expect(simplify('a $x')).toEqual([[2, null, false]])
  })

  it('インライン中の $$ は閉じと開き', () => {
    // $a$$b$ → $a$ と $b$
    expect(simplify('$a$$b$')).toEqual([
      [0, 2, false],
      [3, 5, false],
    ])
  })

  it('ディスプレイ中の単独の $ は無視して $$ で閉じる', () => {
    expect(simplify('$$a$b$$')).toEqual([[0, 5, true]])
  })

  it('offset を足して返す', () => {
    expect(scanDollars('$x$', 10)[0]).toEqual({
      open: { from: 10, to: 11, display: false },
      close: { from: 12, to: 13, display: false },
    })
  })
})

describe('findPairAt', () => {
  const pairs = scanDollars('a $x$ b')
  it('開きの直前・直後', () => {
    expect(findPairAt(pairs, 2)).toBe(pairs[0])
    expect(findPairAt(pairs, 3)).toBe(pairs[0])
  })
  it('閉じの直前・直後', () => {
    expect(findPairAt(pairs, 4)).toBe(pairs[0])
    expect(findPairAt(pairs, 5)).toBe(pairs[0])
  })
  it('離れていれば null', () => {
    expect(findPairAt(pairs, 0)).toBeNull()
    expect(findPairAt(pairs, 7)).toBeNull()
  })
})
