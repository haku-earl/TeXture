import { describe, expect, it } from 'vitest'
import { parseBib } from './bib'
import { extractDefinitions, Extractor, mandatoryCount } from './extract'
import { maskSource } from './mask'

const texts = import.meta.glob<string>(['/tests/fixtures/docs/tcolorbox-env/**/*.{tex,sty,bib}'], {
  query: '?raw',
  import: 'default',
  eager: true,
})
const fixture = ['main.tex', 'myboxes.sty', '章/第1章.tex', 'refs.bib'].map((path) => ({
  path,
  text: texts[`/tests/fixtures/docs/tcolorbox-env/${path}`].replace(/\r\n/g, '\n'),
}))

const labelsOf = (text: string) =>
  new Extractor().build([{ path: 'a.tex', text }]).labels.map((l) => `${l.name}|${l.kind}|${l.context}|${l.line}`)

describe('maskSource', () => {
  it('コメント・\\verb・verbatim を同じ長さの空白にする', () => {
    const text = 'a\\%b % c\n\\verb|\\label{x}| d\n\\begin{verbatim}\n% x\n\\end{verbatim}\n\\\\% e\n'
    const masked = maskSource(text)
    expect(masked).toHaveLength(text.length)
    expect(masked.split('\n').map((l) => l.trimEnd())).toEqual([
      'a\\%b',
      '                 d',
      '\\begin{verbatim}',
      '',
      '\\end{verbatim}',
      '\\\\',
      '',
    ])
  })

  it('\\verb の中の % や、閉じていない \\verb に惑わされない', () => {
    expect(maskSource('\\verb+%+ x')).toBe('         x')
    expect(maskSource('\\verb|abc\n\\label{a}')).toBe('\\verb|abc\n\\label{a}')
    expect(maskSource('\\verbatiminput{a}')).toBe('\\verbatiminput{a}')
  })

  it('lstlisting のオプションは残す', () => {
    expect(maskSource('\\begin{lstlisting}[label=a]\n\\x\n\\end{lstlisting}')).toBe(
      '\\begin{lstlisting}[label=a]\n  \n\\end{lstlisting}',
    )
  })
})

describe('定義の抽出', () => {
  it('見本の自作の命令と環境をすべて見つける', () => {
    const data = new Extractor().build(fixture)
    expect(data.commands.map((c) => c.name + c.args)).toEqual([
      'R',
      'abs{${1}}',
      'pd{${1}}{${2}}',
      'rank',
      'vecb{${1}}',
      'keybox{${1}}',
    ])
    expect(data.environments.map((e) => `${e.name}${e.args}|${e.detail}`)).toEqual([
      'indented{${1}}|',
      'lemma|補題',
      'notice|',
      'proof|',
      'example{${1}}|',
      'training{${1}}|',
      'theorem{${1:見出し}}{${2:ラベル}}|定理',
    ])
    expect(data.graphicsPaths).toEqual(['図/'])
  })

  it('いろいろな書き方', () => {
    const names = (text: string) => {
      const d = extractDefinitions(text)
      return [...d.commands.map((c) => `\\${c.name}${c.args}`), ...d.environments.map((e) => `${e.name}${e.args}`)]
    }
    expect(names('\\newcommand\\foo{x} \\newcommand*{\\bar}[2]{x}')).toEqual(['\\foo', '\\bar{${1}}{${2}}'])
    expect(names('\\def\\a#1#2{x}\\def\\b#1.{x}\\let\\c=\\d')).toEqual(['\\a{${1}}{${2}}', '\\b', '\\c'])
    expect(names('\\NewDocumentCommand{\\x}{s O{a{b}} m r() m}{}')).toEqual(['\\x{${1}}{${2}}'])
    expect(names('\\NewDocumentEnvironment{e}{m +m}{}{}')).toEqual(['e{${1}}{${2}}'])
    expect(names('\\newtcolorbox[\n auto counter,\n]{t}[1]{title={#1}}')).toEqual(['t{${1}}'])
    expect(names('\\declaretheorem[name=補題]{lem}\\newtheorem*{rem}{注}')).toEqual(['lem', 'rem'])
    // 定義の中の定義と、内部の命令は出さない
    expect(names('\\newcommand{\\mk}[1]{\\newcommand{#1}{}}\\def\\x@y{}')).toEqual(['\\mk{${1}}'])
    expect(names('\\newcommandx\\foo{}\\newcommand')).toEqual([])
  })

  it('xparse の必須の引数を数える', () => {
    expect(mandatoryCount('m')).toBe(1)
    expect(mandatoryCount('s o O{m m} m +m d() v')).toBe(3)
  })
})

describe('ラベル', () => {
  it('見本のすべてのラベルを、周辺の文字と行とともに見つける', () => {
    const { labels } = new Extractor().build(fixture)
    expect(labels.map((l) => `${l.name}|${l.kind}|${l.context}|${l.path}:${l.line}`)).toEqual([
      'sec:intro|節|はじめに|main.tex:23',
      'sec:energy|節|エネルギーの保存|章/第1章.tex:3',
      'eq:energy|式|E &= \\frac{1}{2} m v^2 + m g h|章/第1章.tex:6',
      'eq:positive|式|\\abs{\\vecb{v}} &\\geq 0, \\quad \\vecb{v} \\in \\R^3|章/第1章.tex:7',
      'fig:mark|図|円の図|章/第1章.tex:16',
      'thm:pythagoras|定理|三平方の定理|章/第1章.tex:19',
      'lem:rank|補題|行列 $A$ について $\\rank A \\leq n$。|章/第1章.tex:26',
      'item:first|項目|最初の項目|章/第1章.tex:41',
    ])
  })

  it('キャプションの前のラベル・並べた図・表', () => {
    const text = `\\begin{figure}
\\label{f}\\caption[短]{全体 $x$}
\\end{figure}
\\begin{table*}\\caption{表A}\\label{t}\\end{table*}
\\begin{figure}
\\subcaption{左}\\label{l}
\\subcaption{右}\\label{r}
\\caption{両方}\\label{b}
\\end{figure}`
    expect(labelsOf(text)).toEqual(['f|図|全体 $x$|2', 't|表|表A|4', 'l|図|左|6', 'r|図|右|7', 'b|図|両方|8'])
  })

  it('オプションの label= と、\\label[種類]{}', () => {
    expect(labelsOf('\\begin{lstlisting}[caption={A, B}, label={lst:a}]\nx\n\\end{lstlisting}')).toEqual([
      'lst:a|コード|A, B|1',
    ])
    expect(labelsOf('文章の途中\\label[sec]{x}です')).toEqual(['x||文章の途中 です|1'])
    expect(labelsOf('\\section{節}\n文章\n\n\\label{y}\n')).toEqual(['y||「節」の中|4'])
  })

  it('ラベルを作る命令の定義と、コメントの中は数えない', () => {
    expect(labelsOf('\\newcommand{\\L}[1]{\\label{eq:#1}}\n% \\label{a}\n\\begin{equation}\\label{ok}x\\end{equation}')).toEqual([
      'ok|式|x|3',
    ])
  })

  it('数式の改行のすぐ後の \\label', () => {
    expect(labelsOf('\\begin{align}\na \\\\[2pt]\nb \\label{b} \\\\\n\\label{c}\n\\end{align}')[0]).toContain('b|式|')
  })
})

describe('文献', () => {
  it('.bib のキーと説明', () => {
    expect(new Extractor().build(fixture).citations).toEqual([
      { key: 'knuth1984', detail: 'Donald E. Knuth (1984) The \\TeXbook' },
      { key: 'okumura2020', detail: '奥村晴彦 ほか (2020) \\LaTeX美文書作成入門' },
    ])
  })

  it('@string は除き、壊れた項目の後も続けて読む', () => {
    const text = '@string{a = "b"}\n@article{x:1, title = {T}, author = {Sato, A. and B}}\n@misc{broken, title = {開いたまま\n@book{y}\n'
    expect(parseBib(text)).toEqual([
      { key: 'x:1', detail: 'Sato ほか T' },
      { key: 'broken', detail: '' },
      { key: 'y', detail: '' },
    ])
  })

  it('\\bibitem', () => {
    const text = '\\begin{thebibliography}{9}\n\\bibitem{a} 著者A: 題名\n\\bibitem[B]{b} 著者B\n\\end{thebibliography}'
    expect(new Extractor().build([{ path: 'a.tex', text }]).citations).toEqual([
      { key: 'a', detail: '著者A: 題名' },
      { key: 'b', detail: '著者B' },
    ])
  })
})

it('変わっていないファイルは前の結果を使い、接頭辞が変わればラベルを作り直す', () => {
  const extractor = new Extractor()
  const chapter = { path: 'c.tex', text: '\\begin{thm}{題}{a}\\end{thm}' }
  const root = (prefix: string) => ({ path: 'm.tex', text: `\\newtcbtheorem{thm}{定理}{}{${prefix}}` })
  expect(extractor.build([root('t'), chapter]).labels.map((l) => l.name)).toEqual(['t:a'])
  expect(extractor.build([root('t'), chapter]).labels.map((l) => l.name)).toEqual(['t:a'])
  expect(extractor.build([root('u'), chapter]).labels.map((l) => l.name)).toEqual(['u:a'])
})
