import { describe, expect, it } from 'vitest'
import type { TikzFrame, TikzGeometry } from '../ipc'
import { coordinateAt } from '../editor/tikzDetect'
import {
  apply,
  displayArea,
  formatCoordinate,
  gridLines,
  invert,
  locate,
  niceNumber,
  type Point,
  snap,
  stepsFor,
  texToView,
  userToView,
  viewBoxOf,
  withArea,
} from './geometry'

const CM = 72.27 / 2.54

/** 拡大・回転・移動をした座標系 */
function frame(scale: number, degrees = 0, shift: Point = [0, 0], unit = 1): TikzFrame {
  const angle = (degrees * Math.PI) / 180
  const at = (x: number, y: number): Point => [
    (shift[0] + scale * (x * Math.cos(angle) - y * Math.sin(angle))) * CM,
    (shift[1] + scale * (x * Math.sin(angle) + y * Math.cos(angle))) * CM,
  ]
  return { o: at(0, 0), x: at(unit, 0), y: at(0, unit), cx: at(1, 0), cy: at(0, 1) }
}

// TeX Live 2025 で実際に出力した値（border=2pt）
const geometry: TikzGeometry = { sw: [-28.85274, -28.65274], ne: [126.5922, 101.84634], frames: {} }
const view = { x: -72, y: -72, width: 158.849245, height: 133.996593 }
const tex = texToView(view, geometry)!

const close = (actual: Point | null, expected: Point) => {
  expect(actual![0]).toBeCloseTo(expected[0], 3)
  expect(actual![1]).toBeCloseTo(expected[1], 3)
}

describe('SVG と TeX の位置', () => {
  it('viewBox を読む', () => {
    expect(viewBoxOf("<?xml version='1.0'?>\n<svg version='1.1' width='1pt' viewBox='-72 -72 158.849245 133.996593'>")).toEqual(view)
    expect(viewBoxOf('<svg width="1">')).toBeNull()
  })

  it('余白を除いた四隅が、図の範囲の四隅に対応する', () => {
    const border = 2 / 1.00375
    close(apply(tex, geometry.sw), [view.x + border, view.y + view.height - border])
    close(apply(tex, geometry.ne), [view.x + view.width - border, view.y + border])
  })

  it('縦横の比が合わなければ使わない', () => {
    expect(texToView({ ...view, width: view.width * 0.8 }, geometry)).toBeNull()
  })

  it('空の図でも、余白だけのページから原点が決まる', () => {
    const empty = texToView({ x: -72, y: -72, width: 3.985056, height: 3.985056 }, { sw: [0, 0], ne: [0, 0], frames: {} })!
    close(apply(empty, [0, 0]), [-72 + 1.992528, -72 + 1.992528])
  })

  it('逆変換', () => {
    const m = userToView(tex, frame(0.07, 30, [3, 1]))
    close(apply(invert(m)!, apply(m, [140, -20])), [140, -20])
    expect(invert({ a: 0, b: 0, c: 0, d: 1, e: 0, f: 0 })).toBeNull()
  })
})

describe('座標の位置', () => {
  const at = (f: TikzFrame, text: string) => locate(tex, f, coordinateAt(text, 1)!)

  it('scale・回転・移動を反映する', () => {
    close(at(frame(1), '(1,2)'), apply(tex, [CM, 2 * CM]))
    close(at(frame(2, 90, [1, 0]), '(1,0)'), apply(tex, [CM, 2 * CM]))
  })

  it('単位付きの成分は、x と y の単位の設定（x=1mm など）の影響を受けない', () => {
    const f = frame(1, 0, [0, 0], 0.1)
    close(at(f, '(10,10mm)'), apply(tex, [CM, CM]))
  })

  it('極座標', () => {
    close(at(frame(1), '(90:2)'), apply(tex, [0, 2 * CM]))
    close(at(frame(1), '(180:10mm)'), apply(tex, [-CM, 0]))
  })

  it('フォントで決まる単位は求めない', () => {
    expect(at(frame(1), '(1em,0)')).toBeNull()
  })
})

describe('刻み', () => {
  it('切りのよい数', () => {
    expect([0.1, 1.43, 7.2, 14.3, 0.667, 3.4].map(niceNumber)).toEqual([0.1, 1, 5, 10, 0.5, 2])
  })

  it('scale に合わせて、図の上での大きさが近い刻みにする', () => {
    expect(stepsFor(tex, frame(1), 0.5)).toEqual([0.5, 0.5])
    expect(stepsFor(tex, frame(1.2), 1)).toEqual([0.5, 0.5])
    expect(stepsFor(tex, frame(2), 1)).toEqual([0.5, 0.5])
    expect(stepsFor(tex, frame(0.07), 1)).toEqual([10, 10])
    expect(stepsFor(tex, frame(1, 0, [0, 0], 0.1), 0.1)).toEqual([1, 1])
  })

  it('クリックした位置に近い座標を、刻みに合わせて書く', () => {
    const pick = (f: TikzFrame, user: Point, steps: Point) => {
      const m = userToView(tex, f)
      return formatCoordinate(snap(m, apply(m, user), steps)!, steps)
    }
    expect(pick(frame(1), [1.234, -0.04], [0.1, 0.1])).toBe('(1.2,0)')
    expect(pick(frame(1), [2.74, 0.76], [0.5, 0.5])).toBe('(2.5,1)')
    expect(pick(frame(0.07, 30, [1, 1]), [142, 98], [5, 5])).toBe('(140,100)')
    expect(pick(frame(1), [-0.3, 0.7], [0.1, 0.1])).toBe('(-0.3,0.7)')
  })
})

describe('グリッド', () => {
  it('範囲を覆い、軸と 1cm ごとの線を区別する', () => {
    const m = userToView(tex, frame(1))
    const [left, bottom] = apply(m, [-1.05, -0.55])
    const [right, top] = apply(m, [2.05, 1.05])
    const lines = gridLines(m, { x: left, y: top, width: right - left, height: bottom - top }, [0.5, 0.5], [1, 1])
    const count = (kind: string) => lines.filter((l) => l.kind === kind).length
    // x = -1…2 と y = -0.5…1 の 0.5 ごと
    expect(lines).toHaveLength(7 + 4)
    expect([count('axis'), count('major'), count('minor')]).toEqual([2, 4, 5])
  })

  it('多すぎるときは細かい線を省く', () => {
    const m = userToView(tex, frame(1))
    const area = { x: 0, y: 0, width: 72 * 30, height: 72 * 30 }
    expect(gridLines(m, area, [0.1, 0.1], [1, 1]).length).toBeLessThan(600)
  })
})

describe('表示の範囲', () => {
  it('まわりを広げ、小さい図にも広さを持たせる', () => {
    const area = displayArea(view)
    expect(area.width).toBeCloseTo(view.width + 144 / 2.54)
    expect(displayArea({ x: 0, y: 0, width: 4, height: 4 }).width).toBeCloseTo((72 / 2.54) * 5)
  })

  it('SVG の範囲を書き換える', () => {
    const svg = withArea("<svg version='1.1' width='4pt' height='4pt' viewBox='0 0 4 4'><g stroke-width='2'/></svg>", { x: -1, y: -2, width: 10, height: 20 })
    expect(viewBoxOf(svg)).toEqual({ x: -1, y: -2, width: 10, height: 20 })
    expect(svg).toContain("<g stroke-width='2'/>")
    expect(svg.match(/viewBox/g)).toHaveLength(1)
  })
})
