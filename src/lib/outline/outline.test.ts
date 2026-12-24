import { describe, expect, it } from 'vitest'
import { Extractor, type SourceFile } from '../editor/completion/extract'
import { currentHeading, fileEntries, Outliner, visibleItems } from './outline'

const file = (path: string, text: string): SourceFile => ({ path, text })
const build = (files: SourceFile[], active: string | null = null) =>
  new Outliner().build(files, new Extractor().build(files).labels, active)
const show = (items: ReturnType<typeof build>) => items.map((i) => `${'  '.repeat(i.depth)}${i.title}@${i.line}`)

const MAIN = file(
  'C:\\文書\\main.tex',
  String.raw`\documentclass{jsarticle}
\newcommand{\sec}[1]{\section{#1}}
\begin{document}
\section{はじめに}\label{sec:intro}
% \section{コメント}
\input{章/第1章}
\section*{まとめ}
\end{document}`,
)
const CHAPTER = file(
  'C:\\文書\\章\\第1章.tex',
  String.raw`\section[短い題]{長い \textbf{題}}
\subsection{小節}
\begin{equation}
  x \label{eq:x}
\end{equation}
\begin{verbatim}
\section{表示するだけ}
\end{verbatim}`,
)

describe('fileEntries', () => {
  it('コメント・verbatim・定義の中の見出しは数えない', () => {
    expect(fileEntries(MAIN.text)).toEqual([
      { line: 4, level: 2, title: 'はじめに' },
      { line: 6, include: '章/第1章' },
      { line: 7, level: 2, title: 'まとめ' },
    ])
  })
  it('題名が複数行でも読め、\\texorpdfstring は文字のほうを使う', () => {
    expect(fileEntries('\\section{一行目\n  二行目}\n\\section{\\texorpdfstring{$x^{2}$}{xの2乗}の話}')).toEqual([
      { line: 1, level: 2, title: '一行目 二行目' },
      { line: 3, level: 2, title: 'xの2乗の話' },
    ])
  })
})

describe('Outliner', () => {
  it('\\input の場所に、読み込んだファイルの見出しとラベルが入る', () => {
    expect(show(build([MAIN, CHAPTER]))).toEqual([
      'はじめに@4',
      '  sec:intro@4',
      '長い \\textbf{題}@1',
      '  小節@2',
      '    eq:x@4',
      'まとめ@7',
    ])
  })
  it('どこからも読み込まれていないファイルを開いていれば、そのファイルだけ', () => {
    const other = file('C:\\文書\\メモ.tex', '\\section{メモ}')
    expect(show(build([MAIN, CHAPTER, other], other.path))).toEqual(['メモ@1'])
    expect(build([MAIN, CHAPTER, other], CHAPTER.path)).toHaveLength(6)
  })
  it('互いに読み込んでいても止まる。親フォルダからの相対パスも辿る', () => {
    const a = file('/d/a.tex', '\\section{A}\\input{sub/b}')
    const b = file('/d/sub/b.tex', '\\section{B}\\input{../a}\\input ../c.tex\n')
    const c = file('/d/c.tex', '\\section{C}')
    expect(build([a, b, c]).map((i) => i.title)).toEqual(['A', 'B', 'C'])
  })
  it('同じ題名でもキーは重ならない', () => {
    const items = build([file('/a.tex', '\\section{同じ}\n\\section{同じ}\n\\label{同じ}')])
    expect(new Set(items.map((i) => i.key)).size).toBe(3)
  })
})

describe('表示', () => {
  const items = build([MAIN, CHAPTER])
  it('畳んだ見出しの中とラベルを隠す', () => {
    const chapter = items.find((i) => i.title.startsWith('長い'))!
    expect(visibleItems(items, new Set([chapter.key]), true).map((i) => i.line)).toEqual([4, 4, 1, 7])
    expect(visibleItems(items, new Set(), false).map((i) => i.title)).toEqual(['はじめに', '長い \\textbf{題}', '小節', 'まとめ'])
  })
  it('カーソルのある見出し', () => {
    expect(currentHeading(items, 'c:/文書/章/第1章.tex', 5)?.title).toBe('小節')
    expect(currentHeading(items, MAIN.path, 2)).toBeNull()
  })
})
