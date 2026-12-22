// エラーと警告の波線とホバーの説明（SPEC.md §4.6）。問題の一覧は Rust 側のログ解析（src-tauri/src/log_parser/）が作る。

import { forEachDiagnostic, setDiagnostics, type Diagnostic } from '@codemirror/lint'
import type { EditorState, Text, TransactionSpec } from '@codemirror/state'
import type { Problem, ProblemSeverity } from '../ipc'

const SEVERITY: Record<ProblemSeverity, Diagnostic['severity']> = {
  error: 'error',
  warning: 'warning',
  layout: 'info',
}

/** 行の終わりにある 1 つの要素: 引数付きの命令、1 文字の命令、または 1 文字 */
const LAST_ELEMENT = /(?:\\[\p{L}@]+\*?(?:\{[^{}]*\}|\[[^[\]]*\])*|\\?\S)\s*$/u

interface ProblemDiagnostic extends Diagnostic {
  problem: Problem
}

/** 行の中で波線を引く範囲（文字の位置）。場所が分からなければ、字下げを除いた行全体 */
export function problemRange(line: string, p: Pick<Problem, 'near' | 'token' | 'title'>): { from: number; to: number } {
  // エラーになったところまでの文字列から、その直前の命令や記号を探す（TeX のログではタブが ^^I と書かれる）
  const near = p.near?.replaceAll('^^I', '\t').trimEnd()
  const start = near ? line.indexOf(near) : -1
  if (near && start >= 0) {
    const to = start + near.length
    if (p.token && near.endsWith(p.token)) return { from: to - p.token.length, to }
    const last = LAST_ELEMENT.exec(near)
    if (last) return { from: start + last.index, to }
  }
  // 「参照先のラベル「fig:a」がありません」のように、タイトルに出てくる名前を探す
  for (const [, name] of p.title.matchAll(/「(.+?)」/g)) {
    const at = line.indexOf(name)
    if (at >= 0) return { from: at, to: at + name.length }
  }
  const from = line.length - line.trimStart().length
  return { from: Math.min(from, line.trimEnd().length), to: line.trimEnd().length }
}

/** ホバーで出す説明。日本語のタイトルとヒント */
function renderMessage(p: Problem): Node {
  const box = document.createElement('div')
  box.className = 'cm-problem'
  const title = box.appendChild(document.createElement('div'))
  title.className = 'cm-problem-title'
  title.textContent = p.token ? `${p.title}: ${p.token}` : p.title
  if (p.hint) {
    const hint = box.appendChild(document.createElement('div'))
    hint.className = 'cm-problem-hint'
    hint.textContent = p.hint
  }
  return box
}

export function toDiagnostics(doc: Text, problems: Problem[]): ProblemDiagnostic[] {
  return problems
    .filter((p) => p.line !== null && p.line <= doc.lines)
    .map((p) => {
      const line = doc.line(p.line!)
      const range = problemRange(line.text, p)
      return {
        from: line.from + range.from,
        to: line.from + range.to,
        severity: SEVERITY[p.severity],
        message: p.title,
        renderMessage: () => renderMessage(p),
        problem: p,
      }
    })
}

/** 波線を `problems`（このファイルのもの）に付け替える */
export function showProblems(state: EditorState, problems: Problem[]): TransactionSpec {
  return setDiagnostics(state, toDiagnostics(state.doc, problems))
}

/** `problem` の波線の今の位置（ビルドした後の編集でずれた分を含む）。消えていれば null */
export function problemPosition(state: EditorState, problem: Problem): number | null {
  let position: number | null = null
  forEachDiagnostic(state, (d, from) => {
    if ((d as ProblemDiagnostic).problem === problem) position = from
  })
  return position
}
