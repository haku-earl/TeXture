import { type Completion, CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { indentUnit } from '@codemirror/language'
import { EditorState, type Transaction, type TransactionSpec } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { describe, expect, it } from 'vitest'
import database from '../../../../src-tauri/resources/commands.json'
import { relativePath } from '../../paths'
import { relativeNames } from './candidates'
import { argumentContext, inMath, openEnvironments } from './context'
import { completionSource } from './index'
import { CompletionProject } from './project'
import { Extractor } from './extract'

/** `|` をカーソルとして状態を作る */
function at(text: string): { state: EditorState; pos: number } {
  const pos = text.indexOf('|')
  const doc = text.slice(0, pos) + text.slice(pos + 1)
  return { state: EditorState.create({ doc, selection: { anchor: pos }, extensions: [indentUnit.of('    ')] }), pos }
}

function project(text = ''): CompletionProject {
  const p = new CompletionProject()
  p.data = new Extractor().build([{ path: 'C:\\文書\\main.tex', text }])
  p.base = 'C:\\文書'
  p.folder = 'C:\\文書'
  p.snippets = [
    { prefix: 'fig', detail: '図', body: '\\begin{figure}\n\t${0}\n\\end{figure}', math: false },
    { prefix: 'frac', detail: '分数', body: '\\frac{${1}}{${2}}', math: true },
  ]
  p.files = async () => ['C:\\文書\\main.tex', 'C:\\文書\\main.pdf', 'C:\\文書\\章\\一.tex', 'C:\\文書\\図\\a b.png', 'C:\\文書\\my.sty']
  p.installed = async () => ({ packages: ['amsmath', 'zzz'], classes: ['jsarticle'] })
  return p
}

async function complete(text: string, p = project(), explicit = false): Promise<CompletionResult | null> {
  const { state, pos } = at(text)
  return completionSource(p, 'C:\\文書\\main.tex')(new CompletionContext(state, pos, explicit))
}

const labels = (r: CompletionResult | null) => r?.options.map((o) => o.label) ?? null

/** 候補 `label` を確定した後の文書（カーソルは `|`、選択は `<` `>`） */
async function accept(text: string, label: string, p = project()): Promise<string> {
  const { state, pos } = at(text)
  const result = await completionSource(p, 'C:\\文書\\main.tex')(new CompletionContext(state, pos, false))
  const option = result?.options.find((o) => o.label === label) as Completion
  expect(option, `${label} が候補に無い`).toBeTruthy()
  const view = {
    state,
    dispatch(tr: Transaction | TransactionSpec) {
      this.state = 'state' in tr ? (tr as Transaction).state : this.state.update(tr as TransactionSpec).state
    },
  }
  if (typeof option.apply === 'function') option.apply(view as unknown as EditorView, option, result!.from, pos)
  else view.dispatch({ changes: { from: result!.from, to: pos, insert: option.label }, selection: { anchor: result!.from + option.label.length } })
  const { from, to } = view.state.selection.main
  const doc = view.state.doc.toString()
  return from === to ? `${doc.slice(0, from)}|${doc.slice(from)}` : `${doc.slice(0, from)}<${doc.slice(from, to)}>${doc.slice(to)}`
}

describe('TikZ の cycle', () => {
  it('線をつなぐ記号の後だけに出す', async () => {
    for (const path of ['(0,0) -- (1,0) -- cy|', '(1,0)\n  -- cyc|', 'node{a} .. cy|']) {
      expect(labels(await complete(path))).toEqual(['cycle'])
    }
    expect(await complete('cy|')).toBeNull()
    expect(await complete('A -- cy|')).toBeNull()
  })
})

describe('どこで何を出すか', () => {
  const kind = (text: string) => {
    const { state, pos } = at(text)
    const c = argumentContext(state, pos)
    return c && `${c.kind}:${state.sliceDoc(c.from, pos)}`
  }

  it('引数の種類と入力中の語', () => {
    expect(kind('\\begin{it|}')).toBe('begin:it')
    expect(kind('図\\ref{|')).toBe('label:')
    expect(kind('\\eqref{eq:|}')).toBe('label:eq:')
    expect(kind('\\figref{a, b|}')).toBe('label:b')
    expect(kind('\\cite[p.~3]{a,b|}')).toBe('citation:b')
    expect(kind('\\textcite{a|}')).toBe('citation:a')
    expect(kind('\\includegraphics[width=0.8\\linewidth]{図/a|}')).toBe('graphics:図/a')
    expect(kind('\\usepackage{\n  amsmath,\n  tco|\n}')).toBe('package:tco')
    expect(kind('\\input{章/a|}')).toBe('tex:章/a')
  })

  it('候補の無い引数', () => {
    expect(kind('\\href{|}')).toBeNull()
    expect(kind('\\section{|}')).toBeNull()
    expect(kind('\\ref{a}|')).toBeNull()
    expect(kind('\\\\ref{|}')).toBeNull()
    expect(kind('\\ref{a\n\n|')).toBeNull()
    expect(kind('\\citestyle{|}')).toBeNull()
  })

  it('コメントの中と、改行の \\\\ の後には出さない', async () => {
    expect(await complete('% \\|')).toBeNull()
    expect(await complete('a \\\\|')).toBeNull()
    expect(await complete('a \\\\al|')).toBeNull()
    expect(labels(await complete('a \\\\\\al|'))).toContain('\\alpha')
  })

  it('スニペットは 2 文字以上打ったとき、数式用は数式の中だけ', async () => {
    expect(await complete('f|')).toBeNull()
    expect(labels(await complete('図は fi|'))).toEqual(['fig'])
    expect(await complete('config fr|')).toBeNull()
    expect(await complete('config|')).toBeNull()
    expect(labels(await complete('$x + fr|'))).toEqual(['frac'])
    expect(labels(await complete('|', project(), true))).toEqual(['fig'])
    // 名前の候補を出す引数の中では出さない
    expect(labels(await complete('\\ref{fi|}'))).toEqual([])
  })
})

describe('数式の中かどうか', () => {
  const math = (text: string) => {
    const { state, pos } = at(text)
    return inMath(state, pos)
  }
  it('$ と \\[ と環境', () => {
    expect(math('a $x|')).toBe(true)
    expect(math('a $x$ b|')).toBe(false)
    expect(math('\\$5 |')).toBe(false)
    expect(math('\\[ x|')).toBe(true)
    expect(math('\\[ x \\] a|')).toBe(false)
    expect(math('a \\\\[2pt] b|')).toBe(false)
    expect(math('\\begin{align*}\n a &= b \\\\\n |')).toBe(true)
    expect(math('\\begin{align}a\\end{align} |')).toBe(false)
    expect(math('\\begin{itemize}|')).toBe(false)
    expect(math('$x\n\n|')).toBe(false)
  })
})

describe('環境', () => {
  it('自作の環境が候補に出る（受け入れ条件）', async () => {
    const texts = import.meta.glob<string>('/tests/fixtures/docs/tcolorbox-env/**/*.{tex,sty}', {
      query: '?raw',
      import: 'default',
      eager: true,
    })
    const p = project()
    p.data = new Extractor().build(Object.entries(texts).map(([path, text]) => ({ path, text })))
    const names = labels(await complete('\\begin{|}', p))!
    for (const name of ['notice', 'proof', 'example', 'training', 'theorem', 'lemma', 'indented', 'itemize']) {
      expect(names.filter((n) => n === name), name).toHaveLength(1)
    }
    expect(labels(await complete('\\ref{|}', p))).toHaveLength(8)
  })

  it('確定すると \\end を入れ、カーソルを中へ移す', async () => {
    expect(await accept('\\begin{ce|}', 'center')).toBe('\\begin{center}\n    |\n\\end{center}')
    expect(await accept('\\begin{it|}', 'itemize')).toBe('\\begin{itemize}\n    \\item |\n\\end{itemize}')
    expect(await accept('  \\begin{ce|', 'center')).toBe('  \\begin{center}\n      |\n  \\end{center}')
    expect(await accept('\\begin{tabular|}', 'tabular')).toBe('\\begin{tabular}{<lcr>}\n    \n\\end{tabular}')
  })

  it('外側の環境の \\end とは区別する', async () => {
    expect(await accept('\\begin{document}\n\\begin{|}\n\\end{document}', 'center')).toBe(
      '\\begin{document}\n\\begin{center}\n    |\n\\end{center}\n\\end{document}',
    )
  })

  it('すでにある環境の名前を変えると、\\end も変わる', async () => {
    expect(await accept('\\begin{document}\n\\begin{ali|gn*}\nx\n\\end{align*}\n\\end{document}', 'gather')).toBe(
      '\\begin{document}\n\\begin{gather}|\nx\n\\end{gather}\n\\end{document}',
    )
  })

  it('\\end{ には、閉じていない一番内側の環境が出る', async () => {
    expect(labels(await complete('\\begin{a}\\begin{b}\\end{b}\\begin{c}\n\\end{|}'))).toEqual(['c'])
    const { state, pos } = at('\\begin{a}% \\begin{x}\n\\begin{b}|')
    expect(openEnvironments(state, pos)).toEqual(['a', 'b'])
  })
})

describe('命令', () => {
  it('引数の { } を入れ、続きに { があれば名前だけにする', async () => {
    expect(await accept('$\\fr|$', '\\frac')).toBe('$\\frac{<分子>}{分母}$')
    expect(await accept('\\sec|{題}', '\\section')).toBe('\\section|{題}')
    expect(await accept('\\re|', '\\ref')).toBe('\\ref{|}')
    expect(await accept('$\\al|$', '\\alpha')).toBe('$\\alpha|$')
  })

  it('文書で定義した命令は 1 つだけ出る', async () => {
    const p = project('\\newcommand{\\abs}[1]{|#1|}\\newcommand{\\R}{x}')
    const r = await complete('\\a|', p)
    expect(r!.options.filter((o) => o.label === '\\abs')).toHaveLength(1)
    expect(await accept('\\ab|', '\\abs', p)).toBe('\\abs{|}')
  })
})

describe('引数の名前', () => {
  const p = project('\\section{節}\\label{sec:a}')
  it('} が無ければ足す', async () => {
    expect(await accept('\\ref{|}', 'sec:a', p)).toBe('\\ref{sec:a|}')
    expect(await accept('\\ref{se|を参照', 'sec:a', p)).toBe('\\ref{sec:a|}を参照')
    expect(await accept('\\cref{x,se|,y}', 'sec:a', p)).toBe('\\cref{x,sec:a|,y}')
  })

  it('ファイルとパッケージ', async () => {
    expect(labels(await complete('\\input{|}'))).toEqual(['main', '章/一'])
    expect(labels(await complete('\\includegraphics{|}'))).toEqual(['図/a b.png'])
    expect(labels(await complete('\\usepackage{|}'))).toEqual(['my', 'amsmath', 'zzz'])
    expect(labels(await complete('\\documentclass{|}'))).toEqual(['jsarticle'])
  })

  it('相対パスと \\graphicspath', () => {
    expect(relativePath('C:\\文書\\図\\a.png', 'c:\\文書\\')).toBe('図/a.png')
    expect(relativePath('C:\\文書\\図\\a.png', 'C:\\文書\\本文')).toBe('../図/a.png')
    expect(relativePath('D:\\a.png', 'C:\\文書')).toBe('D:/a.png')
    expect(relativePath('/home/a/b.tex', '/home/a')).toBe('b.tex')
    expect(relativeNames(['C:\\d\\図\\a.png', 'C:\\d\\b.png'], 'graphics', 'C:\\d', ['./図/'])).toEqual(['a.png', 'b.png'])
  })
})

it('コマンド DB の形', () => {
  for (const list of [database.commands, database.environments, database.packages] as { name: string; detail: string }[][]) {
    const names = list.map((e) => e.name)
    expect(new Set(names).size).toBe(names.length)
    for (const e of list) expect(e.detail, e.name).toBeTruthy()
  }
  // 括弧の対応（スニペットの展開後）
  for (const e of [...database.commands, ...database.environments] as { name: string; args?: string }[]) {
    const plain = (e.args ?? '').replace(/\$\{\d+(?::([^{}]*))?\}/g, '$1')
    expect(plain.split('{').length, e.name).toBe(plain.split('}').length)
  }
})
