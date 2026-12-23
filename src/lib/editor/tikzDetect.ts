// カーソル位置の tikzpicture と座標を探す（SPEC.md §4.7）。引数の文字列は maskSource でコメントなどを除いたもの。

import { readGroup, skipSpace } from './completion/mask'

export interface Scope {
  /** 中身の始まり（オプションの後ろ）と、\end の位置 */
  from: number
  to: number
}

export interface Picture {
  /** \begin から \end{...} の後ろまで */
  from: number
  to: number
  /** 図全体（0 番）と、中の scope（始まる順）。番号は座標系の番号になる */
  scopes: Scope[]
  /** pgfplots の axis など、座標の意味が違うところ */
  axes: Scope[]
}

const PICTURE = /^(?:tikzpicture|circuitikz)$/
const AXIS = /^(?:axis|semilogxaxis|semilogyaxis|loglogaxis|polaraxis|groupplot|ternaryaxis|smithchart)\*?$/

/** すべての tikzpicture。閉じていないものは含まない */
export function findPictures(masked: string): Picture[] {
  const pictures: Picture[] = []
  let current: Picture | null = null
  let stack: { name: string; from: number; scope: Scope | null }[] = []
  for (const m of masked.matchAll(/\\(begin|end)\s*\{([^{}\n]*)\}/g)) {
    const [whole, kind, name] = m
    const after = m.index + whole.length
    if (kind === 'begin') {
      if (!current) {
        if (!PICTURE.test(name)) continue
        current = { from: m.index, to: -1, scopes: [], axes: [] }
        stack = []
      }
      const scope: Scope = { from: readGroup(masked, skipSpace(masked, after), '[')?.end ?? after, to: -1 }
      const isAxis = AXIS.test(name)
      if (isAxis) current.axes.push(scope)
      else if (name === 'scope' || stack.length === 0) current.scopes.push(scope)
      stack.push({ name, from: m.index, scope })
    } else if (current) {
      // 対応の崩れた \end は無視する。\begin の側が余っていれば、図として閉じたところで捨てる
      const at = stack.findLastIndex((open) => open.name === name)
      if (at < 0) continue
      stack[at].scope!.to = m.index
      stack.length = at
      if (at === 0) {
        current.to = after
        const closed = (scope: Scope) => scope.to >= 0
        pictures.push({ ...current, scopes: current.scopes.filter(closed), axes: current.axes.filter(closed) })
        current = null
      }
    }
  }
  return pictures
}

export function pictureAt(pictures: Picture[], pos: number): Picture | null {
  return pictures.find((p) => p.from <= pos && pos <= p.to) ?? null
}

/** `pos` の座標系の番号。座標を書けない場所（オプションの中など）や axis の中なら null */
export function frameAt(picture: Picture, pos: number): number | null {
  const inside = (scope: Scope) => scope.from <= pos && pos <= scope.to
  if (picture.axes.some(inside)) return null
  const at = picture.scopes.findLastIndex(inside)
  return at < 0 ? null : at
}

/** \draw[shift=...] のように、その命令の中だけ座標がずれているか */
export function hasOwnTransform(masked: string, picture: Picture, pos: number): boolean {
  const before = masked.slice(picture.from, pos)
  const start = Math.max(before.lastIndexOf(';'), before.lastIndexOf('\\begin'), before.lastIndexOf('\\end')) + 1
  const command = /\\(?:draw|path|fill|filldraw|shade|shadedraw|clip|pattern)(?![A-Za-z])\s*(?=\[)/.exec(before.slice(start))
  if (!command) return false
  const options = readGroup(masked, picture.from + start + command.index + command[0].length, '[')
  return options !== null && /(?:^|[\s,])(?:[xy]?shift|[xy]?scale|[xy]slant|rotate(?: around)?|cm)\s*=/.test(options.text)
}

/** 座標の 1 成分。単位が無ければ、図の x, y の単位で数える */
export interface Component {
  value: number
  unit: string | null
}

export interface Coordinate {
  /** 括弧を含む範囲 */
  from: number
  to: number
  kind: 'xy' | 'polar'
  a: Component
  b: Component
}

const NUMBER = '\\s*([+-]?(?:\\d+\\.?\\d*|\\.\\d+))\\s*(cm|mm|pt|in|bp|ex|em)?\\s*'
const COORDINATE = new RegExp(`\\(${NUMBER}([,:])${NUMBER}\\)`, 'g')

/** `text` の中の、`pos` を含む数値の座標。`+(..)` `++(..)` のような相対座標は、位置が決まらないので除く */
export function coordinateAt(text: string, pos: number): Coordinate | null {
  for (const m of text.matchAll(COORDINATE)) {
    const from = m.index
    const to = from + m[0].length
    if (pos < from || pos > to) continue
    if (/[+*-]\s*$/.test(text.slice(0, from)) && !/--\s*$/.test(text.slice(0, from))) return null
    const [, a, aUnit, separator, b, bUnit] = m
    if (separator === ':' && aUnit) return null
    return {
      from,
      to,
      kind: separator === ',' ? 'xy' : 'polar',
      a: { value: Number(a), unit: aUnit ?? null },
      b: { value: Number(b), unit: bUnit ?? null },
    }
  }
  return null
}

/** `pos` を囲む、いちばん内側の `( )`。クリックした座標で置き換える範囲。無ければ null */
export function parenthesesAround(line: string, pos: number): { from: number; to: number } | null {
  const from = line.lastIndexOf('(', pos - 1)
  if (from < 0 || line.slice(from, pos).includes(')')) return null
  const to = line.indexOf(')', pos)
  // 計算や node の文字の中は、置き換えると壊れる
  if (to < 0 || /[({$;]/.test(line.slice(from + 1, to))) return null
  return { from, to: to + 1 }
}
