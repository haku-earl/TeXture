import { codeFolding, foldedRanges, foldEffect } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import {
  enclosingFoldRange,
  foldEndLine,
  foldEnclosingSpec,
  headingLevel,
  latexFolding,
  stripComment,
  type LineSource,
} from './folding'

function source(text: string): LineSource {
  const lines = text.split('\n')
  return { lines: lines.length, text: (n) => lines[n - 1] }
}

describe('stripComment', () => {
  it('% 以降を取り除く', () => {
    expect(stripComment('本文 % メモ')).toBe('本文 ')
  })
  it('\\% はコメントではない', () => {
    expect(stripComment('10\\% 増加 % メモ')).toBe('10\\% 増加 ')
  })
  it('\\\\ の後の % はコメント', () => {
    expect(stripComment('a\\\\% b')).toBe('a\\\\')
  })
})

describe('headingLevel', () => {
  it('見出しの階層', () => {
    expect(headingLevel('\\section{はじめに}')).toBe(2)
    expect(headingLevel('  \\subsection*{補足}')).toBe(3)
    expect(headingLevel('\\chapter{序章}')).toBe(1)
  })
  it('見出しでないもの', () => {
    expect(headingLevel('\\sectionmark{x}')).toBeNull()
    expect(headingLevel('% \\section{x}')).toBeNull()
    expect(headingLevel('本文 \\section{x}')).toBeNull()
  })
})

describe('foldEndLine: 見出し', () => {
  const doc = source(
    [
      '\\section{A}', // 1
      'a1', // 2
      '\\subsection{A-1}', // 3
      'a2', // 4
      '', // 5
      '\\section{B}', // 6
      'b1', // 7
      '', // 8
      '\\end{document}', // 9
    ].join('\n'),
  )

  it('次の同階層の見出しの手前まで（末尾の空行は含めない）', () => {
    expect(foldEndLine(doc, 1)).toBe(4)
  })
  it('下位の見出しは上位の見出しで止まる', () => {
    expect(foldEndLine(doc, 3)).toBe(4)
  })
  it('\\end{document} の手前で止まる', () => {
    expect(foldEndLine(doc, 6)).toBe(7)
  })
  it('見出しでも環境でもない行は折りたためない', () => {
    expect(foldEndLine(doc, 2)).toBeNull()
  })
  it('中身が無い見出しは折りたためない', () => {
    expect(foldEndLine(source('\\section{A}\n\\section{B}'), 1)).toBeNull()
  })
  it('文書末まで続く見出し', () => {
    expect(foldEndLine(source('\\section{A}\nx\ny'), 1)).toBe(3)
  })
})

describe('foldEndLine: 環境', () => {
  it('対応する \\end の手前まで', () => {
    const doc = source('\\begin{align}\na &= b\\\\\nc &= d\n\\end{align}')
    expect(foldEndLine(doc, 1)).toBe(3)
  })

  it('同名の入れ子を数える', () => {
    const doc = source(
      [
        '\\begin{itemize}', // 1
        '\\item a', // 2
        '\\begin{itemize}', // 3
        '\\item b', // 4
        '\\end{itemize}', // 5
        '\\end{itemize}', // 6
      ].join('\n'),
    )
    expect(foldEndLine(doc, 1)).toBe(5)
    expect(foldEndLine(doc, 3)).toBe(4)
  })

  it('* 付きの環境名', () => {
    const doc = source('\\begin{align*}\nx\n\\end{align*}')
    expect(foldEndLine(doc, 1)).toBe(2)
  })

  it('自作の tcolorbox 環境（オプション引数付き）', () => {
    const doc = source('\\begin{notice}[タイトル]\n本文\n\\end{notice}')
    expect(foldEndLine(doc, 1)).toBe(2)
  })

  it('同じ行で閉じていれば折りたためない', () => {
    expect(foldEndLine(source('\\begin{center}x\\end{center}\ny'), 1)).toBeNull()
  })

  it('コメント中の \\end は数えない', () => {
    const doc = source('\\begin{proof}\n% \\end{proof}\nx\n\\end{proof}')
    expect(foldEndLine(doc, 1)).toBe(3)
  })

  it('閉じが無ければ折りたためない', () => {
    expect(foldEndLine(source('\\begin{figure}\nx'), 1)).toBeNull()
  })

  it('中身が無ければ折りたためない', () => {
    expect(foldEndLine(source('\\begin{figure}\n\\end{figure}'), 1)).toBeNull()
  })
})

describe('カーソルを含む範囲の折りたたみ（Ctrl+Shift+[）', () => {
  const doc = [
    '前置き', // 1
    '\\section{はじめに}', // 2
    '本文', // 3
    '\\begin{align}', // 4
    '  a &= b', // 5
    '\\end{align}', // 6
    '後の本文', // 7
    '\\section{次}', // 8
    '内容', // 9
  ].join('\n')

  function stateAt(line: number, col = 0): EditorState {
    const base = EditorState.create({ doc })
    return EditorState.create({
      doc,
      selection: { anchor: base.doc.line(line).from + col },
      extensions: [latexFolding(), codeFolding()],
    })
  }
  /** 範囲を「開始行〜終了行」の行番号で表す */
  function lines(state: EditorState, range: { from: number; to: number } | null) {
    return range && [state.doc.lineAt(range.from).number, state.doc.lineAt(range.to).number]
  }
  function folded(state: EditorState) {
    const result: number[][] = []
    foldedRanges(state).between(0, state.doc.length, (from, to) => {
      result.push(lines(state, { from, to })!)
    })
    return result
  }

  it('見出し行の上ならその節', () => {
    const s = stateAt(2, 3)
    expect(lines(s, enclosingFoldRange(s, s.selection.main.head))).toEqual([2, 7])
  })
  it('本文中ならそこを含む節', () => {
    const s = stateAt(3, 1)
    expect(lines(s, enclosingFoldRange(s, s.selection.main.head))).toEqual([2, 7])
  })
  it('環境の中なら最も内側の環境', () => {
    const s = stateAt(5, 2)
    expect(lines(s, enclosingFoldRange(s, s.selection.main.head))).toEqual([4, 5])
  })
  it('環境の後ろなら外側の節', () => {
    const s = stateAt(7)
    expect(lines(s, enclosingFoldRange(s, s.selection.main.head))).toEqual([2, 7])
  })
  it('含む範囲が無ければ null', () => {
    const s = stateAt(1)
    expect(enclosingFoldRange(s, s.selection.main.head)).toBeNull()
    expect(foldEnclosingSpec(s)).toBeNull()
  })
  it('既に畳まれた範囲は飛ばして外側を選ぶ', () => {
    let s = stateAt(4, 3)
    s = s.update({ effects: foldEffect.of({ from: s.doc.line(4).to, to: s.doc.line(5).to }) }).state
    expect(lines(s, enclosingFoldRange(s, s.selection.main.head))).toEqual([2, 7])
  })
  it('本文中で畳むと、カーソルは見出し行の末尾へ移る', () => {
    const s = stateAt(3, 1)
    const next = s.update(foldEnclosingSpec(s)!).state
    expect(folded(next)).toEqual([[2, 7]])
    expect(next.selection.main.head).toBe(s.doc.line(2).to)
  })
  it('見出し行の上で畳んでもカーソルは動かない', () => {
    const s = stateAt(2, 3)
    const next = s.update(foldEnclosingSpec(s)!).state
    expect(folded(next)).toEqual([[2, 7]])
    expect(next.selection.main.head).toBe(s.doc.line(2).from + 3)
  })
  it('繰り返すと外側へ順に畳まれる', () => {
    let s = stateAt(5, 2)
    s = s.update(foldEnclosingSpec(s)!).state
    expect(s.doc.lineAt(s.selection.main.head).number).toBe(4)
    s = s.update(foldEnclosingSpec(s)!).state
    // 内側の折りたたみは外側の中に残る（外側を展開しても内側は畳まれたまま。VSCode と同じ）
    expect(folded(s)).toEqual([
      [2, 7],
      [4, 5],
    ])
  })
})
