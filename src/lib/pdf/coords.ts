// PDF.js の表示座標と synctex の座標の変換（SPEC.md §4.3）。
//
// - synctex の座標: 単位 bp、ページの左上が原点、下向きが正
// - PDF の座標: 単位 bp、左下が原点、上向きが正（PDF.js の viewBox と同じ空間）
// - 表示の座標: px、ページの表示領域の左上が原点（PDF.js のビューポート。拡大率と回転を含む）
//
// synctex の y はページの上端（viewBox[3]）から測り、x は PDF の x をそのまま使う（LaTeX Workshop と同じ扱い）。

/** PDF.js のビューポートの変換行列 [a, b, c, d, e, f]（PDF の座標 → 表示の座標） */
export type Transform = readonly [number, number, number, number, number, number]
/** PDF.js の viewBox [x0, y0, x1, y1]（PDF の座標） */
export type ViewBox = readonly [number, number, number, number]

export interface Point {
  x: number
  y: number
}

export interface Rect {
  left: number
  top: number
  width: number
  height: number
}

export function applyTransform(m: Transform, p: Point): Point {
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] }
}

export function invertTransform(m: Transform): Transform {
  const det = m[0] * m[3] - m[1] * m[2]
  return [
    m[3] / det,
    -m[1] / det,
    -m[2] / det,
    m[0] / det,
    (m[2] * m[5] - m[3] * m[4]) / det,
    (m[1] * m[4] - m[0] * m[5]) / det,
  ]
}

export function synctexToPdf(viewBox: ViewBox, p: Point): Point {
  return { x: p.x, y: viewBox[3] - p.y }
}

export function pdfToSynctex(viewBox: ViewBox, p: Point): Point {
  return { x: p.x, y: viewBox[3] - p.y }
}

/** synctex の矩形を表示の座標の矩形にする（回転していれば、四隅を囲む矩形） */
export function synctexRectToView(m: Transform, viewBox: ViewBox, r: Rect): Rect {
  const corners = [
    { x: r.left, y: r.top },
    { x: r.left + r.width, y: r.top },
    { x: r.left, y: r.top + r.height },
    { x: r.left + r.width, y: r.top + r.height },
  ].map((p) => applyTransform(m, synctexToPdf(viewBox, p)))
  const xs = corners.map((p) => p.x)
  const ys = corners.map((p) => p.y)
  const left = Math.min(...xs)
  const top = Math.min(...ys)
  return { left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top }
}

/** 表示の座標（ページの左上から px）を synctex の座標にする */
export function viewToSynctex(m: Transform, viewBox: ViewBox, p: Point): Point {
  return pdfToSynctex(viewBox, applyTransform(invertTransform(m), p))
}
