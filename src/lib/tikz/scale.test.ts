import { describe, expect, it } from 'vitest'
import { maskSource } from '../editor/completion/mask'
import { findPictures } from '../editor/tikzDetect'
import { fitScale, floorScale, formatRatio, formatScale, type Measured, readScale, stepScale } from './scale'

function rewrite(options: string, value = 0.05): string {
  const text = `\\begin{tikzpicture}${options}\\draw (0,0);\\end{tikzpicture}`
  const masked = maskSource(text)
  const found = readScale(masked, findPictures(masked)[0])
  if (typeof found === 'string') return found
  const next = text.slice(0, found.from) + found.before + formatScale(value) + found.after + text.slice(found.to)
  return `${found.value} ${next.slice('\\begin{tikzpicture}'.length, next.indexOf('\\draw'))}`
}

describe('scale の書き換え', () => {
  it('数値だけを変え、ほかのオプションと空白は残す', () => {
    expect(rewrite('[scale = 0.07, font = \\footnotesize]')).toBe('0.07 [scale = 0.05, font = \\footnotesize]')
    expect(rewrite('[thick,\n  scale={2} ]')).toBe('2 [thick,\n  scale=0.05 ]')
    expect(rewrite('[a/.style={scale=3, thick}, scale=2]')).toBe('2 [a/.style={scale=3, thick}, scale=0.05]')
  })

  it('無ければ書き足す', () => {
    expect(rewrite('')).toBe('1 [scale=0.05]')
    expect(rewrite('[]')).toBe('1 [scale=0.05]')
    expect(rewrite('[thick, every node/.style={scale=0.8}]')).toBe('1 [scale=0.05, thick, every node/.style={scale=0.8}]')
  })

  it('コメントの中の scale は見ない', () => {
    expect(rewrite('[% scale=3\n thick]')).toBe('1 [scale=0.05, % scale=3\n thick]')
  })

  it('書き換えられない図では理由を返す', () => {
    expect(rewrite('[scale=\\s]')).toContain('数値でない')
    expect(rewrite('[scale=-1]')).toContain('数値でない')
    expect(rewrite('[scale=0]')).toContain('数値でない')
    expect(rewrite('[xscale=2]')).toContain('xscale')
    expect(rewrite('[scale=2, scale=3]')).toContain('2 つ')
  })
})

describe('scale の値', () => {
  it('書き方', () => {
    expect([0.07, 1, 10, 100, 0.00012, 1.25, 0.33333].map(formatScale)).toEqual(['0.07', '1', '10', '100', '0.00012', '1.25', '0.3333'])
  })

  it('有効数字 2 桁に切り下げる', () => {
    expect([0.0698, 0.07, 1.29, 12.9, 0.1].map(floorScale)).toEqual([0.069, 0.07, 1.2, 12, 0.1])
  })

  it('切りのよい値へ進む', () => {
    expect([stepScale(0.07, 1), stepScale(0.07, -1), stepScale(1, -1), stepScale(9, 1), stepScale(0.066, 1)]).toEqual([0.08, 0.06, 0.9, 10, 0.07])
  })

  it('比', () => {
    expect([1, 0.5, 0.7, 2, 0.1].map(formatRatio)).toEqual(['1:1', '1:2', '1:1.43', '2:1', '1:10'])
  })
})

describe('幅に合わせる', () => {
  /** 図の部分は scale に比例し、文字の分 `text` cm は変わらない図 */
  const fit = (perScale: number, text: number, start: number, target: number) => {
    let previous: Measured | null = null
    let current = { scale: start, width: perScale * start + text }
    for (let i = 0; i < 4; i++) {
      const scale = fitScale(current, target, previous)
      if (scale === null) return null
      previous = current
      current = { scale, width: perScale * scale + text }
    }
    return current
  }

  it('拡大も縮小も、目標の幅を超えずに近づく', () => {
    for (const start of [1, 0.02]) {
      const { width } = fit(110, 2, start, 12)!
      expect(width).toBeLessThanOrEqual(12)
      expect(width).toBeGreaterThan(11)
    }
  })

  it('文字だけで目標を超える図では求めない', () => {
    expect(fit(10, 15, 1, 12)).toBeNull()
  })
})
