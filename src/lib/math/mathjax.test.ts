import { describe, expect, it } from 'vitest'
import { Extractor } from '../editor/completion/extract'
import { maskSource } from '../editor/completion/mask'
import { findMath } from '../editor/mathRange'
import { type MathContext, renderMath } from './mathjax'

/** 文書の一部から、自作の命令を取り出す */
function context(preamble = ''): MathContext {
  const { macros, physics } = new Extractor().build([{ path: 'main.tex', text: preamble }])
  return { macros, physics }
}

/** 描いた SVG に出てくる文字（MathJax の data-c は 16 進の文字コード） */
async function glyphs(tex: string, preamble = ''): Promise<string> {
  const result = await renderMath(tex, true, context(preamble))
  if (result.kind !== 'ok') throw new Error(`${tex}: ${JSON.stringify(result)}`)
  return [...result.html.matchAll(/data-c="([0-9A-F]+)"|<text[^>]*>([^<]*)/g)]
    .map((m) => m[2] ?? String.fromCodePoint(Number.parseInt(m[1], 16)))
    .join('')
    .normalize('NFKC')
}

describe('自作の命令', () => {
  it('プリアンブルのマクロを含む align', async () => {
    const preamble = `
      \\newcommand{\\R}{\\mathbb{R}}
      \\newcommand{\\norm}[2][2]{\\left\\| #2 \\right\\|_{#1}}
      \\DeclareMathOperator*{\\argmax}{arg\\,max}
      \\DeclarePairedDelimiter{\\abs}{\\lvert}{\\rvert}
      \\def\\pair#1#2{(#1,#2)}
      \\let\\eps\\varepsilon`
    const tex = '\\begin{align}\n f &: \\R \\to \\R \\label{eq:f}\\\\\n \\norm{x} &= \\argmax_{y} \\abs{y} + \\pair{a}{b} + \\eps\n\\end{align}'
    const drawn = await glyphs(tex, preamble)
    for (const c of ['f', 'R', '→', 'argmax', '(a,b)', 'ε']) expect(drawn, c).toContain(c)
    expect(drawn).toContain('2') // \norm の既定値
  })

  it('定義が変わったら描き直しに反映する', async () => {
    expect(await glyphs('\\X', '\\newcommand{\\X}{a}')).toBe('a')
    expect(await glyphs('\\X', '\\newcommand{\\X}{b}')).toBe('b')
    expect(await renderMath('\\X', true, context())).toEqual({ kind: 'unsupported', name: '\\X' })
  })

  it('\\providecommand は定義済みなら何もしない', async () => {
    expect(await glyphs('\\X', '\\newcommand{\\X}{a}\\providecommand{\\X}{b}')).toBe('a')
    expect(await glyphs('\\X', '\\providecommand{\\X}{b}')).toBe('b')
  })

  it('読めない定義が混ざっていても、ほかの定義は使える', async () => {
    expect(await glyphs('\\X', '\\newcommand{\\begin}{x}\\def\\Y#2{x}\\newcommand{\\X}{a}')).toBe('a')
  })

  it('自分自身を呼ぶ定義でも止まらない', async () => {
    expect((await renderMath('\\X', true, context('\\newcommand{\\X}{\\X}'))).kind).toBe('syntax')
  })
})

describe('描けるもの', () => {
  it('SPEC の環境', async () => {
    for (const name of ['equation', 'align', 'gather', 'multline', 'equation*', 'align*', 'gather*', 'multline*', 'eqnarray']) {
      expect(await glyphs(`\\begin{${name}} a \\\\ b \\end{${name}}`), name).toContain('b')
    }
  })

  it('日本語・太字・よく使うパッケージの命令', async () => {
    expect(await glyphs('x \\text{ のとき}')).toContain('のとき')
    expect(await glyphs('\\mbox{\\boldmath $v$} + \\bm{w}')).toContain('v+w')
    expect(await glyphs('\\v{x}^2', '\\newcommand{\\v}[1]{\\mbox{\\boldmath $#1$}}')).toBe('x2')
    expect(await glyphs('\\mbox{\\boldmath{$v$}}')).toBe('v')
    expect(await glyphs('\\mathscr{L}\\mathfrak{g}\\mathcal{F}\\mathbbm{1}')).toContain('L')
    expect(await glyphs('\\begin{align} a \\\\ \\intertext{また} b \\end{align}')).toContain('また')
    expect(await glyphs('\\ce{H2O}')).toContain('H2O')
    expect(await glyphs('\\begin{cases} 1 \\\\ 0 \\end{cases}')).toContain('1')
  })

  it('行ごとにラベルや \\tag がある式', async () => {
    expect(await glyphs('\\begin{align} a \\label{x} \\\\ b \\label{y} \\end{align}')).toBe('ab')
    expect(await glyphs('\\begin{align} a \\tag{1} \\\\ b \\tag{2} \\end{align}')).toMatch(/a.*b/)
  })

  it('physics は使っている文書でだけ有効', async () => {
    expect(await glyphs('\\dv{f}{x}', '\\usepackage{physics}')).toContain('d')
    expect((await renderMath('\\dv{f}{x}', true, context())).kind).toBe('unsupported')
  })

  it('文書の文字は HTML として解釈されない', async () => {
    const result = await renderMath('\\text{"><img src=x onerror=alert(1)>}', true, context())
    // 属性値（data-latex）の中の < はタグにならないので、属性値を除いて調べる
    const tags = result.kind === 'ok' ? result.html.replace(/"[^"]*"/g, '""') : ''
    expect(tags).toContain('<svg')
    expect(tags).not.toMatch(/<img|onerror/)
  })
})

it('見本の文書の式は、最後の 1 つ以外すべて描ける', async () => {
  const files = import.meta.glob('../../../tests/fixtures/docs/math-preview/*', { query: '?raw', import: 'default', eager: true })
  const sources = Object.entries(files).map(([path, text]) => ({ path, text: text as string }))
  const { macros, physics } = new Extractor().build(sources)
  const main = sources.find((f) => f.path.endsWith('main.tex'))!.text
  const formulas = findMath(maskSource(main.slice(main.indexOf('\\begin{document}'))))
  expect(formulas.length).toBe(9)
  const results = await Promise.all(formulas.map((f) => renderMath(f.tex, f.display, { macros, physics })))
  expect(results.slice(0, -1).map((r) => r.kind)).toEqual(Array(8).fill('ok'))
  expect(results.at(-1)).toEqual({ kind: 'unsupported', name: '\\rotatebox' })
})

describe('描けないもの', () => {
  it('命令と環境の名前を返す', async () => {
    expect(await renderMath('a + \\foo{b}', false, context())).toEqual({ kind: 'unsupported', name: '\\foo' })
    expect(await renderMath('\\begin{hoge}a\\end{hoge}', false, context())).toEqual({ kind: 'unsupported', name: '\\begin{hoge}' })
  })

  it('入力の途中', async () => {
    expect(await renderMath('\\frac{a', false, context())).toEqual({ kind: 'syntax', message: '{ に対応する } がありません' })
    expect(await renderMath('\\left( a', false, context())).toMatchObject({ kind: 'syntax' })
    expect(await renderMath('a_b_c', false, context())).toEqual({ kind: 'syntax', message: '下付きが 2 つ続いています' })
  })
})
