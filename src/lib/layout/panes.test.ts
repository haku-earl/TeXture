import { describe, expect, it } from 'vitest'
import {
  clampBottomHeight,
  clampSideWidth,
  DEFAULT_LIMITS,
  fitLayout,
  SPLITTER_SIZE,
} from './panes'

describe('clampSideWidth', () => {
  it('範囲内の幅はそのまま返す', () => {
    expect(clampSideWidth(300, 400, 1400)).toBe(300)
  })

  it('最小幅を下回らない', () => {
    expect(clampSideWidth(10, 400, 1400)).toBe(DEFAULT_LIMITS.minSide)
  })

  it('エディタの最小幅を残す', () => {
    const max = 1400 - 400 - DEFAULT_LIMITS.minCenter - SPLITTER_SIZE * 2
    expect(clampSideWidth(5000, 400, 1400)).toBe(max)
  })

  it('ウィンドウが小さすぎるときは最小幅を優先する', () => {
    expect(clampSideWidth(300, 400, 500)).toBe(DEFAULT_LIMITS.minSide)
  })

  it('小数は整数に丸める', () => {
    expect(clampSideWidth(250.6, 400, 1400)).toBe(251)
  })
})

describe('clampBottomHeight', () => {
  it('範囲内の高さはそのまま返す', () => {
    expect(clampBottomHeight(200, 800)).toBe(200)
  })

  it('最小高さを下回らない', () => {
    expect(clampBottomHeight(0, 800)).toBe(DEFAULT_LIMITS.minBottom)
  })

  it('上段の最小高さを残す', () => {
    expect(clampBottomHeight(9999, 800)).toBe(800 - DEFAULT_LIMITS.minMain - SPLITTER_SIZE)
  })
})

describe('fitLayout', () => {
  it('十分な広さがあれば変更しない', () => {
    const layout = { left: 240, right: 560, bottom: 180 }
    expect(fitLayout(layout, 1400, 800)).toEqual(layout)
  })

  it('ウィンドウが縮んだら右ペインから先に縮める', () => {
    const layout = { left: 240, right: 560, bottom: 180 }
    // エディタ最小幅を確保するには右ペインを縮める必要がある
    const fitted = fitLayout(layout, 1000, 800)
    expect(fitted.left).toBe(240)
    expect(fitted.right).toBe(1000 - 240 - DEFAULT_LIMITS.minCenter - SPLITTER_SIZE * 2)
  })

  it('右ペインが最小幅に達したら左ペインも縮める', () => {
    const layout = { left: 400, right: 560, bottom: 180 }
    const fitted = fitLayout(layout, 850, 800)
    expect(fitted.right).toBe(DEFAULT_LIMITS.minSide)
    expect(fitted.left).toBe(850 - DEFAULT_LIMITS.minSide - DEFAULT_LIMITS.minCenter - SPLITTER_SIZE * 2)
  })
})
