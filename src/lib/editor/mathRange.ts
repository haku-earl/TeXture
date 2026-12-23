// カーソルのある数式の範囲を探す（SPEC.md §4.5）。

import type { EditorState } from '@codemirror/state'
import { isMathEnvironment } from './completion/extract'
import { maskSource } from './completion/mask'

export interface MathRange {
  /** 区切り（`$` や `\begin{align}`）を含む範囲 */
  from: number
  to: number
  /** MathJax に渡す中身。環境は `\begin` `\end` を含む */
  tex: string
  display: boolean
}

const TOKEN = /\\begin\s*\{([^{}\n]*)\}|\\[\s\S]|\$\$?/g
const BLANK_LINE = /\n[ \t\r]*\n/g
const CLOSING: Record<string, string> = { $: '$', $$: '$$', '\\[': '\\]', '\\(': '\\)' }

/** `at` より後の最初の空行の位置（無ければ文末） */
function paragraphEnd(text: string, at: number): number {
  BLANK_LINE.lastIndex = at
  return BLANK_LINE.exec(text)?.index ?? text.length
}

/**
 * `at` から先の、エスケープされていない `close` の位置。段落の終わりまでに無ければ -1。
 * `$a\mbox{$b$}$` のような括弧の中のものは飛ばす。括弧の対応が取れていなければ（入力の途中）、最初に見つかったもの
 */
function closing(text: string, at: number, close: string): number {
  const end = paragraphEnd(text, at)
  let depth = 0
  let first = -1
  for (let i = at; i < end; i++) {
    if (text.startsWith(close, i)) {
      if (depth === 0) return i
      if (first < 0) first = i
    }
    if (text[i] === '\\') i++
    else if (text[i] === '{') depth++
    else if (text[i] === '}') depth--
  }
  return first
}

/** `\begin{name}` の後の `at` から、対応する `\end{name}` の終わり。無ければ -1 */
function environmentEnd(text: string, at: number, name: string): number {
  let depth = 0
  const pattern = /\\(begin|end)\s*\{([^{}\n]*)\}|\\[\s\S]/g
  pattern.lastIndex = at
  for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
    if (m[2] !== name) continue
    if (m[1] === 'begin') depth++
    else if (depth === 0) return pattern.lastIndex
    else depth--
  }
  return -1
}

/** 数式をすべて探す。`masked` はコメントなどを空白にしたもの（`maskSource`）。入れ子は一番外側だけ */
export function findMath(masked: string): MathRange[] {
  const found: MathRange[] = []
  const token = new RegExp(TOKEN)
  for (let m = token.exec(masked); m; m = token.exec(masked)) {
    const from = m.index
    const start = token.lastIndex
    if (m[1] !== undefined) {
      if (!isMathEnvironment(m[1])) continue
      const to = environmentEnd(masked, start, m[1])
      if (to < 0) continue
      found.push({ from, to, tex: masked.slice(from, to), display: m[1] !== 'math' })
      token.lastIndex = to
      continue
    }
    const close = CLOSING[m[0]]
    if (!close) continue
    const end = closing(masked, start, close)
    if (end < 0) {
      // 閉じていない $ の後は、どこまでが数式か分からない（TeX も段落の終わりで打ち切る）
      if (m[0].startsWith('$')) token.lastIndex = paragraphEnd(masked, start)
      continue
    }
    const to = end + close.length
    found.push({ from, to, tex: masked.slice(start, end), display: close === '$$' || close === '\\]' })
    token.lastIndex = to
  }
  return found
}

/** 前後に調べる行数 */
const SCAN_LINES = 300

/** `pos` を含む（両端に接しているときも）数式 */
export function mathAt(state: EditorState, pos: number): MathRange | null {
  const { doc } = state
  const line = doc.lineAt(pos).number
  // $ の対応は段落の中だけなので、空行から調べ始めればずれない
  let first = Math.max(1, line - SCAN_LINES)
  while (first > 1 && first < line && doc.line(first).text.trim() !== '') first++
  const from = doc.line(first).from
  const to = doc.line(Math.min(doc.lines, line + SCAN_LINES)).to
  // $a$$b$ のように接しているときは、カーソルから始まるもの
  const range = findMath(maskSource(state.sliceDoc(from, to))).findLast((r) => from + r.from <= pos && pos <= from + r.to)
  // 命令の定義の中（$#1$ など）は、引数が決まらないので描けない
  return range?.tex.trim() && !/#\d/.test(range.tex) ? { ...range, from: from + range.from, to: from + range.to } : null
}
