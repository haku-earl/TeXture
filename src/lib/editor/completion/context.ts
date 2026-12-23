// カーソルの位置で何を補完するかの判定。

import type { EditorState } from '@codemirror/state'
import { paragraphAround, scanDollars } from '../dollarMatch'
import { stripComment } from '../folding'
import { isMathEnvironment } from './extract'
import { maskSource } from './mask'

export type ArgumentKind =
  | 'begin'
  | 'end'
  | 'label'
  | 'citation'
  | 'tex'
  | 'graphics'
  | 'bib'
  | 'package'
  | 'class'

export interface ArgumentContext {
  kind: ArgumentKind
  /** 入力中の語の始まり */
  from: number
}

/** 引数を読むために戻る文字数の上限 */
const LOOK_BACK = 1000

const ARGUMENT = /\\([A-Za-z@]+)\*?(?:\s*\[[^[\]]*\])*\s*\{([^{}\\]*)$/

function argumentKind(command: string): ArgumentKind | null {
  switch (command) {
    case 'begin':
    case 'end':
      return command
    case 'input':
    case 'include':
    case 'includeonly':
    case 'subfile':
    case 'subfileinclude':
      return 'tex'
    case 'includegraphics':
      return 'graphics'
    case 'bibliography':
    case 'addbibresource':
      return 'bib'
    case 'usepackage':
    case 'RequirePackage':
      return 'package'
    case 'documentclass':
    case 'LoadClass':
      return 'class'
  }
  // \cite \citep \textcite \nocite など。\citestyle は別のもの
  if (/^([a-z]*cite|[Cc]ite(p|t|alp|alt|author|year|num)?)$/.test(command)) return 'citation'
  // \ref \eqref \cref \autoref \pageref と、\figref のような自作の命令
  if (/ref$/.test(command) && command !== 'href') return 'label'
  return null
}

/** カーソルが行の `%` より後ろにあるか */
export function inComment(state: EditorState, pos: number): boolean {
  const before = state.sliceDoc(state.doc.lineAt(pos).from, pos)
  return stripComment(before).length < before.length
}

/** `\ref{…` のような、候補の決まった引数の中にいるか */
export function argumentContext(state: EditorState, pos: number): ArgumentContext | null {
  const start = Math.max(0, pos - LOOK_BACK)
  const text = state.sliceDoc(start, pos)
  const m = ARGUMENT.exec(text)
  // \\ref{（改行の後の文字）は命令ではない
  if (!m || /(^|[^\\])(\\\\)*\\$/.test(text.slice(0, m.index))) return null
  // 空行をまたぐ引数は無い（{ を閉じ忘れたとき）
  if (/\n[ \t]*\n/.test(m[2])) return null
  const kind = argumentKind(m[1])
  if (!kind) return null
  // \cite{a,b} や \usepackage{a,b} は最後の , の後から
  const single = kind === 'begin' || kind === 'end' || kind === 'graphics' || (kind === 'tex' && m[1] !== 'includeonly')
  const typed = single ? m[2].trimStart() : /[^,\s]*[^,]*$/.exec(m[2])![0].trimStart()
  return { kind, from: pos - typed.length }
}

/** `\` から始まる入力中の命令の始まり。`\\` の後の文字は命令ではない */
export function commandStart(state: EditorState, pos: number): number | null {
  const line = state.doc.lineAt(pos)
  const m = /(\\+)([A-Za-z@]*\*?)$/.exec(line.text.slice(0, pos - line.from))
  if (!m || m[1].length % 2 === 0) return null
  return pos - m[2].length - 1
}

/** 数式の中か。段落（空行で区切られた範囲）の始まりから調べる */
export function inMath(state: EditorState, pos: number): boolean {
  const { from } = paragraphAround(state, pos)
  const text = maskSource(state.sliceDoc(from, pos))
  if (scanDollars(text).at(-1)?.close === null) return true
  let depth = 0
  for (const m of text.matchAll(/\\(begin|end)\s*\{([^{}\n]*)\}|\\[\s\S]/g)) {
    if (m[1]) {
      if (isMathEnvironment(m[2])) depth = Math.max(0, depth + (m[1] === 'begin' ? 1 : -1))
    } else if (m[0] === '\\[' || m[0] === '\\(') depth++
    else if (m[0] === '\\]' || m[0] === '\\)') depth = Math.max(0, depth - 1)
  }
  return depth > 0
}

const BEGIN_END = /\\(begin|end)\s*\{([^{}\n]*)\}/g

/** `pos` を囲んでいる、まだ閉じていない環境の名前（外側から順） */
export function openEnvironments(state: EditorState, pos: number): string[] {
  const open: string[] = []
  for (const m of maskSource(state.sliceDoc(0, pos)).matchAll(BEGIN_END)) {
    if (m[1] === 'begin') open.push(m[2])
    else {
      const index = open.lastIndexOf(m[2])
      if (index >= 0) open.length = index
    }
  }
  return open
}

/**
 * 名前を入力中の `\begin{` に、すでに対応する `\end{...}` があるか。あればその名前の範囲。
 * `begin` は `\begin` の始まり、`after` は `\begin{名前}` の後ろの位置。
 * 後ろにある「対応する \begin の無い \end」が、外側の環境の数より多ければ、1 つ目がこの環境のもの
 */
export function existingEnd(state: EditorState, begin: number, after: number): { from: number; to: number } | null {
  const outer = openEnvironments(state, begin).length
  let depth = 0
  let unmatched = 0
  let first: { from: number; to: number } | null = null
  for (const m of maskSource(state.sliceDoc(after)).matchAll(BEGIN_END)) {
    if (m[1] === 'begin') depth++
    else if (depth > 0) depth--
    else {
      unmatched++
      const to = after + m.index + m[0].length - 1
      first ??= { from: to - m[2].length, to }
    }
  }
  return unmatched > outer ? first : null
}
