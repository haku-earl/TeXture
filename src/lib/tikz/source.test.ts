import { describe, expect, it } from 'vitest'
import { maskSource } from '../editor/completion/mask'
import { findPictures } from '../editor/tikzDetect'
import { bodyDefinitions, buildPreamble, instrument, splitOptions } from './source'

const classLine = (preamble: string) => preamble.split('\n').find((l) => l.includes('\\documentclass'))

describe('プリアンブル', () => {
  it('クラスを引き継いで standalone にし、出力先と紙面のオプションを除く', () => {
    expect(classLine(buildPreamble('\\documentclass[uplatex,dvipdfmx,twocolumn, 11pt]{jsarticle}\n\\begin{document}'))).toBe(
      '\\documentclass[uplatex,11pt,border=2pt,class=jsarticle]{standalone}',
    )
    expect(classLine(buildPreamble('\\documentclass[tikz,border=5mm,class=jsarticle]{standalone}'))).toBe(
      '\\documentclass[border=2pt,class=jsarticle]{standalone}',
    )
  })

  it('命令やパッケージはそのまま残し、本文は含まない', () => {
    const preamble = buildPreamble(
      '\\RequirePackage{plautopatch}\n\\documentclass{jsarticle}\n\\usepackage{tikz} % 図\n\\usetikzlibrary{calc}\n\\tikzset{a/.style={b}}\n\\makeatletter\\def\\x@y{1}\\makeatother\n\\begin{document}\n本文',
    )
    for (const text of ['\\RequirePackage{plautopatch}\n', '\\usetikzlibrary{calc}', '\\tikzset{a/.style={b}}', '\\def\\x@y{1}']) {
      expect(preamble).toContain(text)
    }
    expect(preamble).not.toContain('本文')
    // pgf より先に決める必要がある
    expect(preamble.startsWith('\\def\\pgfsysdriver')).toBe(true)
  })

  it('図に合わないパッケージと、出力先の指定を除く', () => {
    const preamble = buildPreamble(
      '\\documentclass{jsarticle}\n\\usepackage[dvipdfmx]{graphicx}\n\\usepackage[top=2cm]{geometry}\n\\geometry{left=1cm}\n\\usepackage{amsmath, geometry}\n\\usepackage[dvipdfmx,table]{xcolor}\n\\tikzexternalize[prefix=a/]\n',
    )
    expect(preamble).toContain('\\usepackage{graphicx}')
    expect(preamble).toContain('\\usepackage{amsmath}')
    expect(preamble).toContain('\\usepackage[table]{xcolor}')
    expect(preamble).not.toMatch(/dvipdfmx|\{geometry\}|left=1cm|tikzexternalize/)
  })

  it('コメントの中の \\begin{document} では終わらない', () => {
    expect(buildPreamble('\\documentclass{article}\n% \\begin{document}\n\\usepackage{tikz}\n\\begin{document}')).toContain('\\usepackage{tikz}')
  })

  it('ルートファイルが無ければ TikZ だけ、設定があればそれを使う', () => {
    expect(buildPreamble(null)).toContain('\\usepackage{tikz}')
    const manual = buildPreamble('\\documentclass[uplatex]{jsarticle}\n\\usepackage{bm}', '\\usepackage{tikz}\n\\usetikzlibrary{calc}\n')
    expect(manual).toContain('class=jsarticle')
    expect(manual).toContain('\\usetikzlibrary{calc}')
    expect(manual).not.toContain('{bm}')
  })

  it('オプションを分ける', () => {
    expect(splitOptions('a, b={c,d} ,\n e,')).toEqual(['a', 'b={c,d}', 'e'])
  })
})

describe('本文の定義', () => {
  const definitions = (text: string) => {
    const masked = maskSource(text)
    return bodyDefinitions(text, masked, 0, text.length, findPictures(masked))
  }

  it('図の見た目に関わる定義を取り出す', () => {
    expect(
      definitions('文 \\tikzset{a/.style={b}} \\definecolor{c}{RGB}{1,2,3} \\tikzstyle{d}=[e] \\def\\r{1.5} \\setlength{\\u}{1cm} % \\def\\q{1}'),
    ).toEqual(['\\tikzset{a/.style={b}}', '\\definecolor{c}{RGB}{1,2,3}', '\\tikzstyle{d}=[e]', '\\def\\r{1.5}', '\\setlength{\\u}{1cm}'])
  })

  it('何度も \\newcommand してもぶつからない形にする', () => {
    expect(definitions('\\newcommand{\\L}[1]{#1} \\newcommand\\L{2}')).toEqual([
      '\\providecommand{\\L}{}\\renewcommand{\\L}[1]{#1}',
      '\\providecommand{\\L}{}\\renewcommand{\\L}{2}',
    ])
  })

  it('ほかの図の中の定義は使わない', () => {
    expect(definitions('\\begin{tikzpicture}\\def\\r{1}\\end{tikzpicture}')).toEqual([])
  })
})

describe('座標を調べる命令', () => {
  it('scope と図の終わりに、行を増やさずに差し込む', () => {
    const text = 'x\\begin{tikzpicture}\n\\begin{scope}[a]\n\\begin{scope}\\end{scope}\n\\end{scope}\n\\end{tikzpicture}y'
    expect(instrument(text, findPictures(text)[0])).toBe(
      '\\begin{tikzpicture}\n\\begin{scope}[a]\n\\begin{scope}\\TeXtureFrame{2}\\end{scope}\n\\TeXtureFrame{1}\\end{scope}\n\\TeXtureFrame{0}\\TeXtureBBox\\end{tikzpicture}',
    )
  })
})
