import { describe, expect, it } from 'vitest'
import { clampFontSize, fontStack } from './appearance'

describe('フォントの指定', () => {
  it('名前を引用符で囲み、代わりのフォントを続ける', () => {
    expect(fontStack('UDEV Gothic')).toMatch(/^"UDEV Gothic", 'HackGen Console NF', .*monospace$/)
    expect(fontStack('a"; } body { x')).toMatch(/^"a[^";{}]*x", /)
    expect(fontStack('  ')).toMatch(/^'HackGen Console NF'/)
  })
  it('大きさを使える範囲に収める', () => {
    expect([2, 13.6, 100, NaN].map(clampFontSize)).toEqual([8, 14, 40, 14])
  })
})
