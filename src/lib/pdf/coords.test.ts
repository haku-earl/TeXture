import { describe, expect, it } from 'vitest'
import {
  applyTransform,
  invertTransform,
  synctexRectToView,
  viewToSynctex,
  type Transform,
  type ViewBox,
} from './coords'

/** PDF.js の PageViewport と同じ計算で変換行列を作る（pdf.mjs の PageViewport の constructor を写したもの） */
function viewport(viewBox: ViewBox, scale: number, rotation: 0 | 90 | 180 | 270) {
  const [a, b, c, d] = { 0: [1, 0, 0, -1], 90: [0, 1, 1, 0], 180: [-1, 0, 0, 1], 270: [0, -1, -1, 0] }[rotation]
  const cx = (viewBox[2] + viewBox[0]) / 2
  const cy = (viewBox[3] + viewBox[1]) / 2
  const swap = a === 0
  const offX = (swap ? Math.abs(cy - viewBox[1]) : Math.abs(cx - viewBox[0])) * scale
  const offY = (swap ? Math.abs(cx - viewBox[0]) : Math.abs(cy - viewBox[1])) * scale
  const transform: Transform = [
    a * scale,
    b * scale,
    c * scale,
    d * scale,
    offX - a * scale * cx - c * scale * cy,
    offY - b * scale * cx - d * scale * cy,
  ]
  const w = (viewBox[2] - viewBox[0]) * scale
  const h = (viewBox[3] - viewBox[1]) * scale
  return { transform, width: swap ? h : w, height: swap ? w : h }
}

const A4: ViewBox = [0, 0, 595.28, 841.89]

function expectRect(actual: { left: number; top: number; width: number; height: number }, expected: typeof actual) {
  expect(actual.left).toBeCloseTo(expected.left, 6)
  expect(actual.top).toBeCloseTo(expected.top, 6)
  expect(actual.width).toBeCloseTo(expected.width, 6)
  expect(actual.height).toBeCloseTo(expected.height, 6)
}

describe('座標変換', () => {
  it('回転なし: synctex の座標に拡大率を掛けたものが表示の座標', () => {
    const { transform } = viewport(A4, 1.5, 0)
    // synctex view の結果（h:71.94 v:232.82 W:451.40 H:10.32）の矩形
    const rect = { left: 71.94, top: 232.82 - 10.32, width: 451.4, height: 10.32 }
    expectRect(synctexRectToView(transform, A4, rect), {
      left: 71.94 * 1.5,
      top: (232.82 - 10.32) * 1.5,
      width: 451.4 * 1.5,
      height: 10.32 * 1.5,
    })
    const p = viewToSynctex(transform, A4, { x: 150, y: 300 })
    expect(p.x).toBeCloseTo(100, 6)
    expect(p.y).toBeCloseTo(200, 6)
  })

  it('ページの左上と右下が表示の角に来る', () => {
    const { transform, width, height } = viewport(A4, 2, 0)
    const r = synctexRectToView(transform, A4, { left: 0, top: 0, width: 595.28, height: 841.89 })
    expectRect(r, { left: 0, top: 0, width, height })
  })

  it('90 度回転: ページの左上は表示の右上に来る', () => {
    const { transform, width } = viewport(A4, 1, 90)
    const r = synctexRectToView(transform, A4, { left: 0, top: 0, width: 10, height: 20 })
    expectRect(r, { left: width - 20, top: 0, width: 20, height: 10 })
  })

  it.each([0, 90, 180, 270] as const)('回転 %i 度・viewBox がずれていても往復で元に戻る', (rotation) => {
    const box: ViewBox = [10, 20, 622, 812]
    const { transform } = viewport(box, 1.25, rotation)
    const rect = { left: 120, top: 340, width: 200, height: 12 }
    const view = synctexRectToView(transform, box, rect)
    const tl = viewToSynctex(transform, box, { x: view.left, y: view.top })
    const br = viewToSynctex(transform, box, { x: view.left + view.width, y: view.top + view.height })
    expect(Math.min(tl.x, br.x)).toBeCloseTo(rect.left, 6)
    expect(Math.min(tl.y, br.y)).toBeCloseTo(rect.top, 6)
    expect(Math.abs(br.x - tl.x)).toBeCloseTo(rect.width, 6)
    expect(Math.abs(br.y - tl.y)).toBeCloseTo(rect.height, 6)
  })

  it('逆行列を掛けると元に戻る', () => {
    const m: Transform = [0, 1.5, 1.5, 0, 12, -7]
    const p = applyTransform(invertTransform(m), applyTransform(m, { x: 3, y: 4 }))
    expect(p.x).toBeCloseTo(3, 9)
    expect(p.y).toBeCloseTo(4, 9)
  })
})
