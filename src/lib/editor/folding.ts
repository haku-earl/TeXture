// 見出し単位・環境単位の折りたたみ（SPEC.md §4.8）。

import { foldable, foldedRanges, foldEffect, foldService } from '@codemirror/language'
import { EditorSelection, type EditorState, type Extension, type TransactionSpec } from '@codemirror/state'
import type { Command } from '@codemirror/view'

const HEADING_LEVEL: Record<string, number> = {
  part: 0,
  chapter: 1,
  section: 2,
  subsection: 3,
  subsubsection: 4,
  paragraph: 5,
  subparagraph: 6,
}

const HEADING = /^\s*\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph)(?![A-Za-z])/
const END_DOCUMENT = /^\s*\\end\{document\}/
const BEGIN_END = /\\(begin|end)\{([^}]*)\}/g

/** 行から `%` 以降のコメントを取り除く（`\%` はコメントではない） */
export function stripComment(line: string): string {
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\') i++
    else if (line[i] === '%') return line.slice(0, i)
  }
  return line
}

/** 1 始まりの行番号で行を読めるもの（CodeMirror の Text に合わせる） */
export interface LineSource {
  lines: number
  text(lineNumber: number): string
}

export function headingLevel(line: string): number | null {
  const m = HEADING.exec(stripComment(line))
  return m ? HEADING_LEVEL[m[1]] : null
}

/**
 * `lineNumber` 行目から始まる折りたたみの最終行を返す。折りたためなければ null。
 * - 見出し行: 同じか上位の見出し、または `\end{document}` の手前まで（末尾の空行は含めない）
 * - `\begin{env}` を含む行: 対応する `\end{env}` の手前の行まで
 */
export function foldEndLine(src: LineSource, lineNumber: number): number | null {
  const first = stripComment(src.text(lineNumber))

  const level = headingLevel(first)
  if (level !== null) {
    let boundary = src.lines + 1
    for (let n = lineNumber + 1; n <= src.lines; n++) {
      const text = stripComment(src.text(n))
      const other = headingLevel(text)
      if ((other !== null && other <= level) || END_DOCUMENT.test(text)) {
        boundary = n
        break
      }
    }
    let end = boundary - 1
    while (end > lineNumber && src.text(end).trim() === '') end--
    return end > lineNumber ? end : null
  }

  // 行内で最初の \begin{name} を探し、その行のうちに閉じていないか数える
  let name: string | null = null
  let depth = 0
  for (const m of first.matchAll(BEGIN_END)) {
    if (name === null) {
      if (m[1] === 'begin') {
        name = m[2]
        depth = 1
      }
    } else if (m[2] === name) {
      depth += m[1] === 'begin' ? 1 : -1
    }
  }
  if (name === null || depth <= 0) return null

  for (let n = lineNumber + 1; n <= src.lines; n++) {
    for (const m of stripComment(src.text(n)).matchAll(BEGIN_END)) {
      if (m[2] !== name) continue
      depth += m[1] === 'begin' ? 1 : -1
      if (depth === 0) return n - 1 > lineNumber ? n - 1 : null
    }
  }
  return null
}

/** CodeMirror の折りたたみ（fold gutter / Ctrl+Shift+[ ）に LaTeX の範囲を教える */
export function latexFolding(): Extension {
  return foldService.of((state, lineStart, lineEnd) => {
    const doc = state.doc
    const line = doc.lineAt(lineStart)
    const end = foldEndLine({ lines: doc.lines, text: (n) => doc.line(n).text }, line.number)
    return end === null ? null : { from: lineEnd, to: doc.line(end).to }
  })
}

interface FoldRange {
  from: number
  to: number
}

function isFolded(state: EditorState, range: FoldRange): boolean {
  let found = false
  foldedRanges(state).between(range.from, range.to, (from, to) => {
    if (from === range.from && to === range.to) found = true
  })
  return found
}

/**
 * `pos` を含む折りたたみ範囲のうち、まだ畳まれていない最も内側のものを返す（VSCode の「折りたたみ」と同じ選び方）。
 * 見出し行や `\begin` の行の上ならその範囲、本文中ならそこを含む環境か節。
 * 既に畳まれた範囲は飛ばすので、繰り返すと外側へ順に畳まれる。
 */
export function enclosingFoldRange(state: EditorState, pos: number): FoldRange | null {
  for (let n = state.doc.lineAt(pos).number; n >= 1; n--) {
    const line = state.doc.line(n)
    const range = foldable(state, line.from, line.to)
    if (range && range.to >= pos && !isFolded(state, range)) return range
  }
  return null
}

/** カーソルを含む範囲を畳むトランザクション。畳まれて隠れるカーソルは見出し行の末尾へ移す */
export function foldEnclosingSpec(state: EditorState): TransactionSpec | null {
  const head = state.selection.main.head
  const range = enclosingFoldRange(state, head)
  if (!range) return null
  if (head <= range.from) return { effects: foldEffect.of(range) }
  return { effects: foldEffect.of(range), selection: EditorSelection.cursor(range.from), scrollIntoView: true }
}

/**
 * Ctrl+Shift+[ 。CodeMirror 標準の foldCode はカーソルの行から始まる範囲しか畳まないため、
 * VSCode と同じくカーソルを含む範囲を畳むものに差し替える（展開の Ctrl+Shift+] は標準のまま）
 */
export const foldEnclosing: Command = (view) => {
  const spec = foldEnclosingSpec(view.state)
  if (spec) view.dispatch(spec)
  return spec !== null
}
