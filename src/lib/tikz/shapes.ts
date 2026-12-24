// ドラッグで描く図形（SPEC.md §4.7 の 7）。すべて純関数。

import { formatCoordinate, type Point, trimNumber } from './geometry'

export type ShapeKind = 'line' | 'rectangle' | 'circle'
/** パネルで選ぶ道具。折れ線だけは、ドラッグではなくクリックで頂点を置く */
export type Tool = ShapeKind | 'polyline'
/** 対角の 2 点 / 始点が中心 */
export type RectangleMode = 'corners' | 'center'
/** 始点が中心 / 2 点が直径 / 2 点を対角とする長方形に内接 */
export type CircleMode = 'center' | 'diameter' | 'inscribed'

export interface ShapeSettings {
  shape: Tool
  rectangle: RectangleMode
  circle: CircleMode
}

export type Outline =
  | { kind: 'line'; from: Point; to: Point }
  | { kind: 'rectangle'; from: Point; to: Point }
  | { kind: 'ellipse'; center: Point; rx: number; ry: number }

/** 描く図形の形（TikZ の座標）。大きさが無ければ null。`start` と `end` は刻みに合わせてあるもの */
export function outlineOf(kind: ShapeKind, modes: Omit<ShapeSettings, 'shape'>, start: Point, end: Point): Outline | null {
  const [dx, dy] = [end[0] - start[0], end[1] - start[1]]
  const zero = (n: number) => Math.abs(n) < 1e-9
  if (zero(dx) && zero(dy)) return null
  if (kind === 'line') return { kind, from: start, to: end }
  const middle: Point = [start[0] + dx / 2, start[1] + dy / 2]
  if (kind === 'rectangle') {
    if (zero(dx) || zero(dy)) return null
    return { kind, from: modes.rectangle === 'corners' ? start : [start[0] - dx, start[1] - dy], to: end }
  }
  if (modes.circle === 'inscribed') {
    if (zero(dx) || zero(dy)) return null
    return { kind: 'ellipse', center: middle, rx: Math.abs(dx) / 2, ry: Math.abs(dy) / 2 }
  }
  const length = Math.hypot(dx, dy)
  return modes.circle === 'center'
    ? { kind: 'ellipse', center: start, rx: length, ry: length }
    : { kind: 'ellipse', center: middle, rx: length / 2, ry: length / 2 }
}

/** \draw より後ろの部分。`steps` は刻み、`unit` は座標の 1 の、図の上での長さ [cm] */
export function shapePath(outline: Outline, steps: Point, unit: number): string {
  if (outline.kind !== 'ellipse') {
    const operation = outline.kind === 'line' ? '--' : 'rectangle'
    return `${formatCoordinate(outline.from, steps)} ${operation} ${formatCoordinate(outline.to, steps)}`
  }
  const { center, rx, ry } = outline
  // 中心と半径は、刻みの半分になることがある。割り切れない半径は、図の上で 0.01mm までの桁を書く
  const at = formatCoordinate(center, [steps[0] / 2, steps[1] / 2])
  const digits = Math.min(Math.max(2, Math.ceil(3 + Math.log10(unit) - 1e-6)), 9)
  const radius = (n: number) => trimNumber(n, digits)
  return Math.abs(rx - ry) < 1e-9 ? `${at} circle (${radius(rx)})` : `${at} ellipse (${radius(rx)} and ${radius(ry)})`
}

const same = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9

/** 折れ線を描いている途中に `point` をクリックしたときの動作 */
export function polylineClick(points: Point[], point: Point): 'add' | 'close' | 'finish' | 'ignore' {
  const last = points.at(-1)
  if (!last) return 'add'
  if (same(last, point)) return points.length >= 2 ? 'finish' : 'ignore'
  if (same(points[0], point)) return points.length >= 3 ? 'close' : 'ignore'
  return 'add'
}

/** 折れ線の、\draw より後ろの部分。`closed` なら cycle で閉じる */
export function polylinePath(points: Point[], closed: boolean, steps: Point): string {
  return [...points.map((p) => formatCoordinate(p, steps)), ...(closed ? ['cycle'] : [])].join(' -- ')
}

export function drawCommand(path: string, options: string): string {
  const text = options
    .trim()
    .replace(/^\[(.*)\]$/, '$1')
    .trim()
  return `\\draw${text ? `[${text}]` : ''} ${path};`
}
