import { EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { mathAt } from './mathRange'

/** `|` をカーソルとして、数式の範囲の文字列・中身・別行立てかを返す */
function at(text: string) {
  const pos = text.indexOf('|')
  const doc = text.replace('|', '')
  const range = mathAt(EditorState.create({ doc }), pos)
  return range && { source: doc.slice(range.from, range.to), tex: range.tex, display: range.display }
}

describe('カーソルのある数式', () => {
  it('インライン', () => {
    expect(at('式 $x^|2$ と $y$')).toEqual({ source: '$x^2$', tex: 'x^2', display: false })
    expect(at('式 \\(x|\\) です')).toEqual({ source: '\\(x\\)', tex: 'x', display: false })
  })

  it('別行立て', () => {
    expect(at('$$\nx|\n$$')).toEqual({ source: '$$\nx\n$$', tex: '\nx\n', display: true })
    expect(at('\\[ x| \\]')).toEqual({ source: '\\[ x \\]', tex: ' x ', display: true })
  })

  it('環境は \\begin と \\end を含める', () => {
    for (const name of ['equation', 'align', 'gather', 'multline', 'equation*', 'align*', 'gather*', 'multline*']) {
      const source = `\\begin{${name}}\n  a|\n\\end{${name}}`
      expect(at(`前\n${source}\n後`), name).toEqual({ source: source.replace('|', ''), tex: source.replace('|', ''), display: true })
    }
  })

  it('入れ子は一番外側', () => {
    const source = '\\begin{equation}\\begin{split}a|&=b\\text{ただし $x$}\\end{split}\\end{equation}'
    expect(at(source)?.source).toBe(source.replace('|', ''))
    expect(at(source.replace('|', '').replace('$x', '$|x'))?.source).toBe(source.replace('|', ''))
  })

  it('両端に接しているときも含める。隣の式と接していれば後のもの', () => {
    expect(at('|$x$')?.tex).toBe('x')
    expect(at('$x$|')?.tex).toBe('x')
    expect(at('\\(a\\)|\\(b\\)')?.tex).toBe('b')
  })

  it('括弧の中の $ では閉じない', () => {
    expect(at('$a|\\mbox{$b$} + c$ と $d$')?.source).toBe('$a\\mbox{$b$} + c$')
    // 括弧を閉じていない間は、最初の $ まで
    expect(at('$\\frac{a|$ と $b$')?.source).toBe('$\\frac{a$')
  })

  it('数式の外', () => {
    expect(at('\\newcommand{\\f}[1]{\\mbox{$|#1$}}')).toBeNull()
    expect(at('本|文 $x$')).toBeNull()
    expect(at('$x$ 本|文 $y$')).toBeNull()
    expect(at('\\begin{itemize}|\\end{itemize}')).toBeNull()
    expect(at('$|$')).toBeNull()
  })

  it('コメント・エスケープ・verbatim の $ は数えない', () => {
    expect(at('100\\$ と 本|文 $x$')).toBeNull()
    expect(at('% $\n本|文 $x$')).toBeNull()
    expect(at('\\verb|$| $y$'.replace('\\verb|$|', '\\verb+$+').replace('$y', '$|y'))?.tex).toBe('y')
    expect(at('$a % 注 $\n + b|$')?.tex.replace(/\s+/g, ' ')).toBe('a + b')
    expect(at('改行\\\\$x|$')?.tex).toBe('x')
  })

  it('閉じていない $ は段落の終わりまで', () => {
    expect(at('値は $x です\n\n次の $y|$ は')?.tex).toBe('y')
    expect(at('値は $x| です\n\n次の $y$ は')).toBeNull()
  })

  it('長い文書では近くだけを調べる', () => {
    const filler = '本文 $a$\n\n'.repeat(1000)
    expect(at(`${filler}\\begin{align}x|\\end{align}\n\n${filler}`)?.tex).toBe('\\begin{align}x\\end{align}')
  })
})
