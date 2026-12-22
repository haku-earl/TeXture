import { EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import type { Problem } from '../ipc'
import { problemPosition, problemRange, showProblems, toDiagnostics } from './diagnostics'

function problem(p: Partial<Problem>): Problem {
  return {
    severity: 'error',
    source: 'TeX',
    file: 'C:\\文書\\main.tex',
    line: 1,
    title: '',
    hint: null,
    token: null,
    near: null,
    raw: '',
    untranslated: false,
    ...p,
  }
}

/** 波線が引かれる文字列 */
function marked(line: string, p: Partial<Problem>): string {
  const { from, to } = problemRange(line, problem(p))
  return line.slice(from, to)
}

describe('problemRange', () => {
  it('問題のコマンド', () => {
    expect(marked('本文の途中に \\undefinedcommand があります', { near: '本文の途中に \\undefinedcommand', token: '\\undefinedcommand' })).toBe(
      '\\undefinedcommand',
    )
    // 同じコマンドが 2 つあっても、エラーになったほう
    const line = '\\foo と \\foo'
    expect(problemRange(line, problem({ near: '\\foo と \\foo', token: '\\foo' }))).toEqual({ from: 7, to: 11 })
  })
  it('マクロの中のコマンドなら、そのマクロ', () => {
    expect(marked('ここで \\mymacro を使う', { near: 'ここで \\mymacro', token: '\\innerundefined' })).toBe('\\mymacro')
  })
  it('エラーの直前の要素', () => {
    expect(marked('\\begin{nosuchenv} 本文', { near: '\\begin{nosuchenv}' })).toBe('\\begin{nosuchenv}')
    expect(marked('\\includegraphics[width=3cm]{図}', { near: '\\includegraphics[width=3cm]{図}' })).toBe(
      '\\includegraphics[width=3cm]{図}',
    )
    expect(marked('本文の中の & です', { near: '本文の中の &' })).toBe('&')
    expect(marked('変数 x_1 です', { near: '変数 x_' })).toBe('_')
    expect(marked('50\\% \\& と', { near: '50\\% \\&' })).toBe('\\&')
  })
  it('ログの始まりが省かれていても、行の途中から探す', () => {
    expect(marked('長い行の始まりの文章と \\foo の後', { near: '文章と \\foo', token: '\\foo' })).toBe('\\foo')
  })
  it('タブはログに ^^I と書かれる', () => {
    expect(marked('\ta & b & c', { near: '^^Ia & b &' })).toBe('&')
  })
  it('タイトルに出てくる名前', () => {
    expect(marked('図\\ref{fig:none}参照', { title: '参照先のラベル「fig:none」がありません' })).toBe('fig:none')
  })
  it('分からなければ、字下げを除いた行全体', () => {
    expect(marked('    長い行。  ', { title: '行が右に 3pt はみ出しています' })).toBe('長い行。')
    expect(problemRange('   ', problem({}))).toEqual({ from: 0, to: 0 })
    expect(marked('別の内容になった行', { near: '前の内容 \\foo', token: '\\foo' })).toBe('別の内容になった行')
  })
})

describe('波線', () => {
  const state = EditorState.create({ doc: '1 行目\n本文 \\foo です\n3 行目' })
  const foo = problem({ line: 2, near: '本文 \\foo', token: '\\foo' })

  it('行の位置を文書の位置に直す', () => {
    const [d] = toDiagnostics(state.doc, [foo])
    expect(state.sliceDoc(d.from, d.to)).toBe('\\foo')
    expect(d.severity).toBe('error')
  })
  it('行の無いものと、文書より後ろの行は出さない', () => {
    expect(toDiagnostics(state.doc, [problem({ line: null }), problem({ line: 4 })])).toEqual([])
  })
  it('編集すると波線も動く', () => {
    const shown = state.update(showProblems(state, [foo])).state
    expect(problemPosition(shown, foo)).toBe(state.doc.line(2).from + 3)
    const edited = shown.update({ changes: { from: 0, insert: '挿入した行\n' } }).state
    expect(problemPosition(edited, foo)).toBe(edited.doc.line(3).from + 3)
    expect(problemPosition(edited, problem({}))).toBeNull()
  })
  it('付け替えると前の波線は消える', () => {
    const shown = state.update(showProblems(state, [foo])).state
    const cleared = shown.update(showProblems(shown, [])).state
    expect(problemPosition(cleared, foo)).toBeNull()
  })
})
