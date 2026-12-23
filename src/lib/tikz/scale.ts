// 図の scale の読み取りと書き換え（SPEC.md §4.7 の 5）。すべて純関数。

import { readGroup, skipSpace } from '../editor/completion/mask'
import type { Picture } from '../editor/tikzDetect'

export interface ScaleOption {
  value: number
  /** 書き換える範囲と、新しい値の前後に付ける文字 */
  from: number
  to: number
  before: string
  after: string
}

/** 図の scale。書かれていなければ 1 で、書き足す場所を返す。書き換えられなければ理由（文字列）を返す */
export function readScale(masked: string, picture: Picture): ScaleOption | string {
  const nameEnd = masked.indexOf('}', picture.from) + 1
  const options = readGroup(masked, skipSpace(masked, nameEnd), '[')
  if (!options) return { value: 1, from: nameEnd, to: nameEnd, before: '[scale=', after: ']' }

  let found: ScaleOption | null = null
  let start = options.from
  let depth = 0
  for (let i = options.from; i < options.end; i++) {
    const c = masked[i]
    if (c === '{') depth++
    else if (c === '}') depth--
    if (i < options.end - 1 && (c !== ',' || depth > 0)) continue
    const m = /^(\s*(scale|xscale|yscale)\s*=\s*)([\s\S]*?)\s*$/.exec(masked.slice(start, i))
    if (m) {
      if (m[2] !== 'scale') return `${m[2]} があるので、縮尺を変えられません`
      if (found) return 'scale が 2 つあるので、縮尺を変えられません'
      const braced = /^\{\s*([^{}]*?)\s*\}$/.exec(m[3])
      const text = braced ? braced[1] : m[3]
      if (!/^\+?(?:\d+\.?\d*|\.\d+)$/.test(text) || Number(text) === 0) {
        return 'scale が正の数値でないので、縮尺を変えられません'
      }
      const from = start + m[1].length
      found = { value: Number(text), from, to: from + m[3].length, before: '', after: '' }
    }
    start = i + 1
  }
  if (found) return found
  const after = options.text.trim() ? ', ' : ''
  return { value: 1, from: options.from, to: options.from, before: 'scale=', after }
}

/** 指数を使わずに、有効数字 4 桁までで書く */
export function formatScale(value: number): string {
  const digits = Math.min(20, Math.max(0, 3 - Math.floor(Math.log10(value))))
  const text = value.toFixed(digits)
  return text.includes('.') ? text.replace(/\.?0+$/, '') : text
}

/** 有効数字 2 桁に切り下げる */
export function floorScale(value: number): number {
  const power = Math.floor(Math.log10(value)) - 1
  return Number(`${Math.floor((value / 10 ** power) * (1 + 1e-9))}e${power}`)
}

const LADDER = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 9]

/** −／＋ ボタンで移る、次の切りのよい値 */
export function stepScale(value: number, direction: 1 | -1): number {
  const power = Math.floor(Math.log10(value))
  const all = [power - 1, power, power + 1].flatMap((p) => LADDER.map((n) => Number(`${n}e${p}`)))
  const found = direction > 0 ? all.find((n) => n > value * 1.0001) : all.findLast((n) => n < value * 0.9999)
  return found ?? value
}

/** 縮尺の比。`paper` は、実物の 1 の長さが紙の上でいくつになるか */
export function formatRatio(paper: number): string {
  const number = (n: number) => String(Number(n.toPrecision(3)))
  return paper >= 1 ? `${number(paper)}:1` : `1:${number(1 / paper)}`
}

/** ある scale で描いたときの図の幅 [cm] */
export interface Measured {
  scale: number
  width: number
}

/**
 * 幅を `target` にする scale。文字の大きさは変わらないので、幅は scale に比例しない。
 * 別の scale で測った結果（`previous`）もあれば、2 点を結ぶ直線で求める。文字だけで目標を超えるなら null
 */
export function fitScale(current: Measured, target: number, previous: Measured | null): number | null {
  let scale = (current.scale * target) / current.width
  if (previous && previous.scale !== current.scale) {
    const slope = (current.width - previous.width) / (current.scale - previous.scale)
    if (slope > 0) scale = current.scale + (target - current.width) / slope
  }
  return Number.isFinite(scale) && scale > 1e-4 ? floorScale(scale) : null
}
