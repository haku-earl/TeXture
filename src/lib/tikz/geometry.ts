// プレビューの SVG の座標と、TikZ の座標の変換（SPEC.md §4.7）。すべて純関数。
//
// TeX がログに書き出した「図の範囲」と SVG の viewBox を対応させて TeX の位置（pt）を SVG の座標に直し、
// 「座標系」（scale や shift を反映した (0,0) (1,0) (0,1) の位置）で TikZ の座標に直す。

import type { TikzFrame, TikzGeometry } from '../ipc'
import type { Component, Coordinate } from '../editor/tikzDetect'
import { BORDER } from './source'

export type Point = [number, number]

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** (x, y) → (a x + c y + e, b x + d y + f) */
export interface Affine {
  a: number
  b: number
  c: number
  d: number
  e: number
  f: number
}

export const PT_PER_CM = 72.27 / 2.54

export function apply(m: Affine, [x, y]: Point): Point {
  return [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f]
}

/** 逆変換。scale=0 のように潰れていれば null */
export function invert(m: Affine): Affine | null {
  const det = m.a * m.d - m.b * m.c
  if (Math.abs(det) < 1e-9) return null
  const [a, b, c, d] = [m.d / det, -m.b / det, -m.c / det, m.a / det]
  return { a, b, c, d, e: -(a * m.e + c * m.f), f: -(b * m.e + d * m.f) }
}

/** SVG の viewBox */
export function viewBoxOf(svg: string): Box | null {
  const m = /<svg\b[^>]*?\bviewBox=(['"])([^'"]*)\1/.exec(svg)
  const [x, y, width, height] = m?.[2].trim().split(/[\s,]+/).map(Number) ?? []
  return [x, y, width, height].every(Number.isFinite) ? { x, y, width, height } : null
}

/**
 * TeX の位置（pt、上が正）を SVG の座標（下が正）に直す変換。余白 `border` の分を考える。
 * 縦と横の比が合わなければ（trim left などで範囲が変わっていれば）、対応が分からないので null
 */
export function texToView(view: Box, geometry: TikzGeometry, border = BORDER): Affine | null {
  const width = geometry.ne[0] - geometry.sw[0] + 2 * border
  const height = geometry.ne[1] - geometry.sw[1] + 2 * border
  const scale = view.width / width
  if (!(scale > 0) || Math.abs(view.height / height / scale - 1) > 0.01) return null
  return {
    a: scale,
    b: 0,
    c: 0,
    d: -scale,
    e: view.x - (geometry.sw[0] - border) * scale,
    f: view.y + view.height + (geometry.sw[1] - border) * scale,
  }
}

/** 原点と、2 つの単位ベクトルの先の位置から、変換を作る */
function basis(tex: Affine, o: Point, x: Point, y: Point): Affine {
  const [ox, oy] = apply(tex, o)
  const [xx, xy] = apply(tex, x)
  const [yx, yy] = apply(tex, y)
  return { a: xx - ox, b: xy - oy, c: yx - ox, d: yy - oy, e: ox, f: oy }
}

/** 単位の無い TikZ の座標 → SVG */
export function userToView(tex: Affine, frame: TikzFrame): Affine {
  return basis(tex, frame.o, frame.x, frame.y)
}

const CM: Record<string, number> = { cm: 1, mm: 0.1, in: 2.54, pt: 1 / PT_PER_CM, bp: 2.54 / 72 }

/** エディタに書かれた座標の、SVG での位置。フォントで決まる単位（em, ex）は求められないので null */
export function locate(tex: Affine, frame: TikzFrame, coordinate: Coordinate): Point | null {
  const user = userToView(tex, frame)
  const canvas = basis(tex, frame.o, frame.cx, frame.cy)
  /** 1 成分ぶんのずれ。単位があれば cm の向き、無ければ x, y の向きに進む */
  const step = ({ value, unit }: Component, axis: 'x' | 'y'): Point | null => {
    const m = unit ? canvas : user
    const n = unit ? value * CM[unit] : value
    if (Number.isNaN(n)) return null
    return axis === 'x' ? [m.a * n, m.b * n] : [m.c * n, m.d * n]
  }
  let { a, b } = coordinate
  if (coordinate.kind === 'polar') {
    const angle = (a.value * Math.PI) / 180
    const radius = b
    a = { value: radius.value * Math.cos(angle), unit: radius.unit }
    b = { value: radius.value * Math.sin(angle), unit: radius.unit }
  }
  const [dx, dy] = [step(a, 'x'), step(b, 'y')]
  return dx && dy && [user.e + dx[0] + dy[0], user.f + dx[1] + dy[1]]
}

/** 1, 2, 5 の並び（…0.5, 1, 2, 5, 10…）で、`value` を超えない最大の数 */
export function niceNumber(value: number): number {
  const limit = value * (1 + 1e-6)
  const power = Math.floor(Math.log10(limit))
  return [5, 2, 1].map((n) => Number(`${n}e${power}`)).find((n) => n <= limit) ?? value
}

/**
 * 図の上で `cm` にあたる、座標の刻み [x, y]。scale=1 ならそのまま。
 * scale=0.07 のような図では、1cm を超えない切りのよい数（10 など）にする
 */
export function stepsFor(tex: Affine, frame: TikzFrame, cm: number): Point | null {
  const m = userToView(tex, frame)
  const unitX = Math.hypot(m.a, m.b) / tex.a / PT_PER_CM
  const unitY = Math.hypot(m.c, m.d) / tex.a / PT_PER_CM
  if (!(unitX > 1e-6) || !(unitY > 1e-6)) return null
  const step = (unit: number) => (Math.abs(unit - 1) < 1e-3 ? cm : niceNumber(cm / unit))
  return [step(unitX), step(unitY)]
}

/** SVG の位置に最も近い刻みの座標 */
export function snap(view: Affine, point: Point, steps: Point): Point | null {
  const inverse = invert(view)
  if (!inverse) return null
  const user = apply(inverse, point)
  return [0, 1].map((i) => Math.round(user[i] / steps[i]) * steps[i]) as Point
}

/** 小数点以下 `digits` 桁までの、TeX に書く数 */
export function trimNumber(value: number, digits: number): string {
  const text = value.toFixed(digits)
  return Number(text) === 0 ? '0' : digits > 0 ? text.replace(/\.?0+$/, '') : text
}

/** 刻みに合わせて丸めた、TeX に書く数。刻みが 0.25 なら 2 桁まで書く */
function formatNumber(value: number, step: number): string {
  let digits = 0
  while (digits < 9 && Math.abs(Number(step.toFixed(digits)) - step) > step * 1e-6) digits++
  return trimNumber(value, digits)
}

export function formatCoordinate([x, y]: Point, steps: Point): string {
  return `(${formatNumber(x, steps[0])},${formatNumber(y, steps[1])})`
}

export interface GridLine {
  from: Point
  to: Point
  /** axis は x=0 と y=0、major は 1cm ごとの線 */
  kind: 'axis' | 'major' | 'minor'
}

/** これより多くなるなら、間隔を広げる */
const MAX_LINES = 600

/** `area` を覆うグリッド。`steps` が細かい線、`major` が太い線の刻み */
export function gridLines(view: Affine, area: Box, steps: Point, major: Point): GridLine[] {
  const inverse = invert(view)
  if (!inverse) return []
  const corners = [
    [area.x, area.y],
    [area.x + area.width, area.y],
    [area.x, area.y + area.height],
    [area.x + area.width, area.y + area.height],
  ].map((p) => apply(inverse, p as Point))
  const range = (i: number): Point => [Math.min(...corners.map((c) => c[i])), Math.max(...corners.map((c) => c[i]))]
  const ranges = [range(0), range(1)]
  const count = (s: Point) => ranges.reduce((sum, [min, max], i) => sum + (max - min) / s[i], 0)
  if (count(steps) > MAX_LINES) {
    while (count(major) > MAX_LINES) major = [major[0] * 10, major[1] * 10]
    steps = major
  }
  const lines: GridLine[] = []
  for (const i of [0, 1]) {
    const [min, max] = ranges[i]
    const [from, to] = ranges[1 - i]
    const ratio = Math.round(major[i] / steps[i])
    for (let n = Math.ceil(min / steps[i]); n * steps[i] <= max; n++) {
      const value = n * steps[i]
      const end = (other: number) => apply(view, (i === 0 ? [value, other] : [other, value]) as Point)
      const isMajor = Math.abs(major[i] / steps[i] - ratio) < 1e-6 && n % ratio === 0
      lines.push({ from: end(from), to: end(to), kind: n === 0 ? 'axis' : isMajor ? 'major' : 'minor' })
    }
  }
  return lines
}

/** 「全体」で表示する範囲。図のまわりを少し広げ、小さい図でも一定の広さにする */
export function displayArea(view: Box): Box {
  const cm = 72 / 2.54
  const grow = (from: number, size: number): [number, number] => {
    const total = Math.max(size + 2 * cm, 5 * cm)
    return [from - (total - size) / 2, total]
  }
  const [x, width] = grow(view.x, view.width)
  const [y, height] = grow(view.y, view.height)
  return { x, y, width, height }
}

/** SVG の表示範囲を `area` に広げる（図の範囲からはみ出したものも見えるように） */
export function withArea(svg: string, area: Box): string {
  return svg.replace(/<svg\b[^>]*>/, (tag) =>
    tag
      .replace(/\s(?:width|height|viewBox)=(?:'[^']*'|"[^"]*")/g, '')
      .replace(/^<svg/, `<svg width="${area.width}pt" height="${area.height}pt" viewBox="${area.x} ${area.y} ${area.width} ${area.height}"`),
  )
}
