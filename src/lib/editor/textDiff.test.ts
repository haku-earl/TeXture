import { describe, expect, it } from 'vitest'
import { minimalReplace, type Replacement } from './textDiff'

function apply(text: string, r: Replacement | null): string {
  return r ? text.slice(0, r.from) + r.insert + text.slice(r.to) : text
}

describe('minimalReplace', () => {
  it('同じ内容なら null', () => {
    expect(minimalReplace('abc', 'abc')).toBeNull()
  })

  it('中央の変更だけを置き換える', () => {
    expect(minimalReplace('\\section{序論}\n本文', '\\section{はじめに}\n本文')).toEqual({
      from: 9,
      to: 11,
      insert: 'はじめに',
    })
  })

  it('末尾への追記', () => {
    expect(minimalReplace('a\n', 'a\nb\n')).toEqual({ from: 2, to: 2, insert: 'b\n' })
  })

  it('先頭の削除', () => {
    expect(minimalReplace('xxabc', 'abc')).toEqual({ from: 0, to: 2, insert: '' })
  })

  it('空文字との変換', () => {
    expect(minimalReplace('', 'abc')).toEqual({ from: 0, to: 0, insert: 'abc' })
    expect(minimalReplace('abc', '')).toEqual({ from: 0, to: 3, insert: '' })
  })

  it('繰り返しを含んでも結果が正しい', () => {
    const cases: [string, string][] = [
      ['aaaa', 'aa'],
      ['abab', 'ab'],
      ['aXa', 'aa'],
      ['本文本文', '本文'],
    ]
    for (const [before, after] of cases) {
      expect(apply(before, minimalReplace(before, after))).toBe(after)
    }
  })

  it('サロゲートペアを分断しない', () => {
    // 𠮷 (U+20BB7) と 𠮟 (U+20B9F) は上位サロゲートが同じ
    const before = 'a𠮷b'
    const after = 'a𠮟b'
    const r = minimalReplace(before, after)!
    expect(r).toEqual({ from: 1, to: 3, insert: '𠮟' })
    expect(apply(before, r)).toBe(after)
  })

  it('末尾側でもサロゲートペアを分断しない', () => {
    // U+1F363 (D83C DF63) と U+20363 (D840 DF63) は下位サロゲートが同じ
    const a = String.fromCodePoint(0x1f363)
    const b = String.fromCodePoint(0x20363)
    const before = `x${a}`
    const after = `x${b}`
    const r = minimalReplace(before, after)!
    expect(r).toEqual({ from: 1, to: 3, insert: b })
    expect(apply(before, r)).toBe(after)
  })
})
