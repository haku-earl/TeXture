import { describe, expect, it } from 'vitest'
import type { Point } from './geometry'
import { type CircleMode, drawCommand, outlineOf, polylineClick, polylinePath, type RectangleMode, type ShapeKind, shapePath } from './shapes'

function draw(kind: ShapeKind, mode: string, start: Point, end: Point, steps: Point = [0.5, 0.5], unit = 1) {
  const modes = { rectangle: mode as RectangleMode, circle: mode as CircleMode }
  const outline = outlineOf(kind, modes, start, end)
  return outline && shapePath(outline, steps, unit)
}

describe('ドラッグで描く図形', () => {
  it('それぞれの描き方', () => {
    expect(draw('line', '', [0, 0], [4, 2])).toBe('(0,0) -- (4,2)')
    expect(draw('rectangle', 'corners', [0, 0], [4, 2])).toBe('(0,0) rectangle (4,2)')
    expect(draw('rectangle', 'center', [1, 1], [4, 2.5])).toBe('(-2,-0.5) rectangle (4,2.5)')
    expect(draw('circle', 'center', [0, 0], [4, 2])).toBe('(0,0) circle (4.472)')
    expect(draw('circle', 'diameter', [0, 0], [4, 2])).toBe('(2,1) circle (2.236)')
    expect(draw('circle', 'inscribed', [4, 0], [0, 2])).toBe('(2,1) ellipse (2 and 1)')
    expect(draw('circle', 'inscribed', [0, 0], [2, 2])).toBe('(1,1) circle (1)')
  })

  it('中心が刻みの半分になっても丸めない', () => {
    expect(draw('circle', 'diameter', [0, 0], [0.5, 0])).toBe('(0.25,0) circle (0.25)')
    expect(draw('circle', 'inscribed', [0, 0], [0.1, 0.3], [0.1, 0.1])).toBe('(0.05,0.15) ellipse (0.05 and 0.15)')
    expect(draw('circle', 'diameter', [0, 0], [5, 0], [5, 5], 0.07)).toBe('(2.5,0) circle (2.5)')
  })

  it('縮尺に合わせた桁で書く', () => {
    expect(draw('circle', 'center', [0, 0], [40, 20], [5, 5], 0.07)).toBe('(0,0) circle (44.72)')
  })

  it('大きさの無いものは描かない', () => {
    expect(draw('line', '', [1, 1], [1, 1])).toBeNull()
    expect(draw('line', '', [1, 1], [1, 2])).not.toBeNull()
    expect(draw('rectangle', 'corners', [1, 1], [1, 2])).toBeNull()
    expect(draw('circle', 'inscribed', [1, 1], [2, 1])).toBeNull()
    expect(draw('circle', 'center', [1, 1], [2, 1])).not.toBeNull()
  })

  it('折れ線と多角形', () => {
    const points: Point[] = [[0, 0], [2, 0], [2, 1.5]]
    expect(polylinePath(points, false, [0.5, 0.5])).toBe('(0,0) -- (2,0) -- (2,1.5)')
    expect(polylinePath(points, true, [0.5, 0.5])).toBe('(0,0) -- (2,0) -- (2,1.5) -- cycle')
    expect(polylineClick([], [0, 0])).toBe('add')
    expect(polylineClick([[0, 0]], [0, 0])).toBe('ignore')
    expect(polylineClick(points.slice(0, 2), [0, 0])).toBe('ignore')
    expect(polylineClick(points, [0, 0])).toBe('close')
    expect(polylineClick(points, [2, 1.5])).toBe('finish')
    // 途中の頂点は、もう一度通ってよい
    expect(polylineClick(points, [2, 0])).toBe('add')
  })

  it('線のオプション', () => {
    expect(drawCommand('(0,0) -- (1,1)', ' ')).toBe('\\draw (0,0) -- (1,1);')
    expect(drawCommand('(0,0) -- (1,1)', ' 外形線, thick ')).toBe('\\draw[外形線, thick] (0,0) -- (1,1);')
    expect(drawCommand('(0,0) -- (1,1)', '[thick]')).toBe('\\draw[thick] (0,0) -- (1,1);')
  })
})
