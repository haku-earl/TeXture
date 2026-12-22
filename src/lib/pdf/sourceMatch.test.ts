import { describe, expect, it } from 'vitest'
import { flattenLine, inputsNear, refineSourcePosition, resolveInput, stripPdfText } from './sourceMatch'

// 和文の段落（4〜7 行目）。synctex はこの段落のどこをクリックしても 8 行目（段落の後の空行）を返すことがある
const SOURCE = `\\documentclass[uplatex,dvipdfmx]{jsarticle}
\\begin{document}
\\section{段落}
一行目の文章です。ここは日本語だけで書かれた長い文で、行の途中で改行されることを確かめます。
二行目の文章です。ソースでは別の行ですが、同じ段落として組まれます。
三行目は\\textbf{重要}な点です。English words are mixed here.
四行目の文章です。% ここはコメント

次の段落です。
\\end{document}`.split('\n')

describe('flattenLine', () => {
  it('制御綴・括弧・空白・コメントを除き、元の桁を残す', () => {
    const { text, columns } = flattenLine('a \\textbf{重要}な%コメント')
    expect(text).toBe('a重要な')
    expect(columns).toEqual([0, 10, 11, 13])
  })

  it('\\% \\{ などはその文字が組まれる。\\\\ は何も残らない', () => {
    expect(flattenLine('50\\% \\{x\\} 改行\\\\次').text).toBe('50%{x}改行次')
  })

  it('\\begin や \\label など、引数が組まれない命令の引数は除く', () => {
    expect(flattenLine('\\begin{figure}[htbp]').text).toBe('')
    expect(flattenLine('\\label{fig:a}図\\ref{fig:a}に示す').text).toBe('図に示す')
    expect(flattenLine('\\includegraphics[width=0.8\\linewidth]{a.png}').text).toBe('')
    expect(flattenLine('\\cite[p.~3]{key}より').text).toBe('より')
    // \begin の後の {…} は自作の環境の題名などで組まれることがあるので残す
    expect(flattenLine('\\begin{mybox}{題名}').text).toBe('題名')
    // 閉じていない引数は行末まで
    expect(flattenLine('\\label{fig:a').text).toBe('')
  })

  it('PDF 側は空白だけを除く', () => {
    expect(stripPdfText(' 二 行目\u3000の\n')).toBe('二行目の')
  })
})

describe('refineSourcePosition', () => {
  it('synctex が段落の後の行を返しても、クリックした文字の行と桁が分かる', () => {
    // PDF 上で「二行目の|文章です」の「文」の前をクリックした
    expect(refineSourcePosition(SOURCE, 8, '確かめます。二行目の', '文章です。ソース')).toEqual({ line: 5, column: 4 })
    // 一行目の途中（PDF では行が折り返されている）
    expect(refineSourcePosition(SOURCE, 8, '途中で改行', 'されることを')).toEqual({ line: 4, column: 34 })
  })

  it('制御綴をまたいでも見つける（桁はソースの位置）', () => {
    // PDF では「三行目は重要な点です」と組まれている
    expect(refineSourcePosition(SOURCE, 8, '三行目は重', '要な点です')).toEqual({ line: 6, column: 13 })
  })

  it('英単語の間の空白は無視する', () => {
    expect(refineSourcePosition(SOURCE, 6, 'English wo', 'rds are')).toEqual({ line: 6, column: 30 })
  })

  it('コメントの中は探さない', () => {
    expect(refineSourcePosition(SOURCE, 8, 'ここはコ', 'メント')).toBeNull()
  })

  it('行の最後の文字の後ろをクリックしたとき', () => {
    expect(refineSourcePosition(SOURCE.slice(0, 7), 7, '四行目の文章です。', '')).toEqual({ line: 7, column: 9 })
  })

  it('長い文字列で見つからなければ短くして探す', () => {
    // PDF 側の前の部分がソースと違う（\\ref の番号など）
    expect(refineSourcePosition(SOURCE, 8, '図1を見よ。四行目', 'の文章です')).toEqual({ line: 7, column: 3 })
  })

  it('箇条書きの番号など PDF にだけある文字が前にあっても、後ろの文字列で見つける', () => {
    const lines = ['\\item ZY軸の平行出しを行う', '\\item Gコードを生成し、XYZ軸による粗削りを行う', '\\item ACを加えた5軸でのGコードを生成し、加工を行う']
    // synctex は項目の段落を閉じた次の \item の行（3 行目）を返す。「Gコード」だけなら 3 行目にもある
    expect(refineSourcePosition(lines, 3, '平行出しを行う 3. Gコ', 'ードを生成し、XYZ軸')).toEqual({ line: 2, column: 8 })
  })

  it('同じ文字列が複数あれば synctex の行に近いもの', () => {
    const lines = ['同じ文です。', 'あ', 'い', '同じ文です。', 'う']
    expect(refineSourcePosition(lines, 5, '同じ', '文です')).toEqual({ line: 4, column: 2 })
    expect(refineSourcePosition(lines, 1, '同じ', '文です')).toEqual({ line: 1, column: 2 })
  })

  it('見つからない・文字列が短すぎるときは null', () => {
    expect(refineSourcePosition(SOURCE, 8, 'どこにも無い', '文字列')).toBeNull()
    expect(refineSourcePosition(SOURCE, 8, '', '次')).toBeNull()
    expect(refineSourcePosition(SOURCE, 8, '', '')).toBeNull()
  })

  it('探すのは synctex の行の近くだけ', () => {
    const lines = ['遠くの文です。', ...Array<string>(60).fill('x'), 'ここ']
    expect(refineSourcePosition(lines, 62, '遠くの', '文です')).toBeNull()
  })

  it('サロゲートペアを含んでも桁がずれない', () => {
    const lines = ['𠮷野家の牛丼です。']
    expect(refineSourcePosition(lines, 1, '𠮷野家の', '牛丼')).toEqual({ line: 1, column: 5 })
  })
})

describe('inputsNear', () => {
  const MAIN = ['\\begin{document}', '\\input{章/第1章}', '% \\input{消した章}', '\\include{章/第2章} \\input{付録.tex}', '\\end{document}']
  it('synctex の行とその上の \\input / \\include を近いものから順に返す（コメントは除く）', () => {
    expect(inputsNear(MAIN, 5)).toEqual(['付録.tex', '章/第2章', '章/第1章'])
    expect(inputsNear(MAIN, 2)).toEqual(['章/第1章'])
    expect(inputsNear(MAIN, 1)).toEqual([])
  })
})

describe('resolveInput', () => {
  it('ルートファイルのフォルダからのパスにし、拡張子が無ければ .tex を付ける', () => {
    expect(resolveInput('C:\\文書\\分割', '章/第2章')).toBe('C:\\文書\\分割\\章\\第2章.tex')
    expect(resolveInput('C:\\文書\\分割\\', './付録.tex')).toBe('C:\\文書\\分割\\付録.tex')
    expect(resolveInput('/home/a/doc', 'sec/intro')).toBe('/home/a/doc/sec/intro.tex')
    expect(resolveInput('C:\\文書', 'D:/共有/表.tex')).toBe('D:/共有/表.tex')
  })
})
