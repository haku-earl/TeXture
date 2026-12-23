// 候補の一覧の組み立て。

import { type Completion, snippet, startCompletion } from '@codemirror/autocomplete'
import type { EditorView } from '@codemirror/view'
import database from '../../../../src-tauri/resources/commands.json'
import type { Snippet } from '../../ipc'
import { basename, relativePath } from '../../paths'
import { existingEnd } from './context'
import type { Definition, ProjectData } from './extract'

interface Entry {
  name: string
  args?: string
  body?: string
  detail: string
  package?: string
  math?: boolean
}

const COMMANDS = database.commands as Entry[]
const ENVIRONMENTS = database.environments as Entry[]
const PACKAGE_DETAILS = new Map(database.packages.map((p) => [p.name, p.detail]))

/** 引数の中で続けて候補を出す命令の、空の引数（`\ref{${1}}` など） */
const EMPTY_ARGUMENT = '{${1}}'

const detailOf = (entry: Entry) => (entry.package ? `${entry.detail}　[${entry.package}]` : entry.detail)

/** 命令の候補。確定すると引数の `{ }` も入れる（すでに `{` が続いていれば名前だけ） */
export function commandCompletion(entry: Entry, boost = 0): Completion {
  const label = `\\${entry.name}`
  const { args } = entry
  const base: Completion = { label, detail: detailOf(entry), type: 'command', boost }
  if (!args) return base
  return {
    ...base,
    apply(view, completion, from, to) {
      if (view.state.sliceDoc(to, to + 1) === '{') snippet(label)(view, completion, from, to)
      else {
        snippet(label + args)(view, completion, from, to)
        if (args === EMPTY_ARGUMENT) startCompletion(view)
      }
    },
  }
}

/** よく使うので、`\` を打っただけのときに上に出す命令 */
const FREQUENT = new Set(['begin', 'item', 'section', 'subsection', 'ref', 'cite', 'label', 'textbf', 'input', 'includegraphics', 'usepackage'])

/** 数式の中と外で、合うほうを上に出す（どちらも候補には出る） */
function databaseCommands(math: boolean): Completion[] {
  return COMMANDS.map((entry) => {
    const fits = (entry.math ?? false) === math
    const frequent = !math && FREQUENT.has(entry.name)
    const symbol = !/^[A-Za-z]/.test(entry.name)
    return commandCompletion(entry, symbol ? -20 : frequent ? 10 : fits ? 0 : -10)
  })
}
const DATABASE_COMMANDS = { math: databaseCommands(true), text: databaseCommands(false) }

const DOCUMENT_BOOST = 15

function fromDocument(definition: Definition, known: Entry | undefined): Entry {
  const { name, args } = definition
  return { name, args: args || undefined, detail: definition.detail || known?.detail || '文書で定義' }
}

export function commandCompletions(data: ProjectData, math: boolean): Completion[] {
  const defined = new Set(data.commands.map((c) => `\\${c.name}`))
  return [
    ...data.commands.map((c) => commandCompletion(fromDocument(c, undefined), DOCUMENT_BOOST)),
    ...(math ? DATABASE_COMMANDS.math : DATABASE_COMMANDS.text).filter((c) => !defined.has(c.label)),
  ]
}

/** 字下げしない環境 */
const FLAT = new Set(['document', 'verbatim', 'lstlisting', 'minted', 'comment'])

/** 環境の中身のスニペット（`\begin{` の後に続くもの） */
export function environmentTemplate(entry: Entry): string {
  const indent = FLAT.has(entry.name) ? '' : '\t'
  return `${entry.name}}${entry.args ?? ''}\n${indent}${entry.body ?? '${0}'}\n\\end{${entry.name}}`
}

/** 入力中の名前の残りと、続く `}`（自動で入ったもの）の後ろの位置 */
function nameEnd(view: EditorView, at: number): number {
  const rest = /^[^\s{}[\]\\$%&,]*\}?/.exec(view.state.sliceDoc(at, view.state.doc.lineAt(at).to))![0]
  // 閉じていないときは、続く文章を名前とみなして消さない
  return rest.endsWith('}') ? at + rest.length : at
}

function environmentCompletion(entry: Entry, boost = 0): Completion {
  const template = environmentTemplate(entry)
  return {
    label: entry.name,
    detail: detailOf(entry),
    type: 'environment',
    boost,
    apply(view, completion, from, to) {
      const { state } = view
      const end = nameEnd(view, to)
      const begin = state.sliceDoc(0, from).lastIndexOf('\\begin')
      const close = existingEnd(state, begin, end)
      if (!close) {
        snippet(template)(view, completion, from, end)
        return
      }
      // すでにある環境の名前を変えるとき: \end の名前も合わせる
      const insert = `${entry.name}}`
      view.dispatch({
        changes: [
          { from, to: end, insert },
          { from: close.from, to: close.to, insert: entry.name },
        ],
        selection: { anchor: from + insert.length },
        userEvent: 'input.complete',
      })
    },
  }
}

const DATABASE_ENVIRONMENTS = ENVIRONMENTS.map((e) => environmentCompletion(e))

export function environmentCompletions(data: ProjectData): Completion[] {
  const defined = new Set(data.environments.map((e) => e.name))
  return [
    ...data.environments.map((e) =>
      environmentCompletion(
        fromDocument(
          e,
          ENVIRONMENTS.find((k) => k.name === e.name),
        ),
        DOCUMENT_BOOST,
      ),
    ),
    ...DATABASE_ENVIRONMENTS.filter((e) => !defined.has(e.label)),
  ]
}

/** 引数に名前を入れる。`}` が無ければ足す（続きの文章があると、括弧は自動で閉じないため） */
export function applyName(view: EditorView, completion: Completion, from: number, to: number) {
  const { state } = view
  const line = state.doc.lineAt(to)
  const closed = /^[^{}\\]*\}/.test(state.sliceDoc(to, line.to))
  view.dispatch({
    changes: { from, to, insert: completion.label + (closed ? '' : '}') },
    selection: { anchor: from + completion.label.length },
    userEvent: 'input.complete',
    scrollIntoView: true,
  })
}

/** 文書に出てくる順に並べるための文字列 */
const inOrder = (index: number) => String(index).padStart(6, '0')

export function labelCompletions(data: ProjectData): Completion[] {
  return data.labels.map((l, i) => ({
    label: l.name,
    detail: [l.kind, l.context].filter(Boolean).join('　'),
    info: `${basename(l.path)} の ${l.line} 行目`,
    type: 'label',
    sortText: inOrder(i),
    apply: applyName,
  }))
}

export function citationCompletions(data: ProjectData): Completion[] {
  return data.citations.map((c) => ({ label: c.key, detail: c.detail, type: 'citation', apply: applyName }))
}

export function packageCompletions(names: string[], local: string[]): Completion[] {
  return [
    ...local.map((name) => ({ label: name, detail: 'このフォルダのファイル', type: 'package', boost: DOCUMENT_BOOST, apply: applyName })),
    ...names.map((name) => {
      const detail = PACKAGE_DETAILS.get(name)
      return { label: name, detail, type: 'package', boost: detail ? 10 : 0, apply: applyName }
    }),
  ]
}

const EXTENSIONS = {
  tex: /\.(tex|tikz|pgf)$/i,
  graphics: /\.(pdf|png|jpe?g|eps)$/i,
  bib: /\.bib$/i,
  package: /\.sty$/i,
  class: /\.cls$/i,
}

/**
 * `base` からの相対パスの候補。\input などでは拡張子 .tex を省く。
 * \graphicspath のフォルダにある画像は、そこからの相対にする
 */
export function relativeNames(
  files: string[],
  kind: keyof typeof EXTENSIONS,
  base: string,
  graphicsPaths: string[] = [],
): string[] {
  const texNames = new Set(files.filter((f) => /\.tex$/i.test(f)).map((f) => relativePath(f, base).replace(/\.tex$/i, '')))
  const prefixes = graphicsPaths.map((p) => `${p.replace(/^\.\//, '').replace(/\/+$/, '')}/`)
  return files
    .filter((f) => EXTENSIONS[kind].test(f))
    .map((f) => relativePath(f, base))
    // 自分の文書の出力（main.tex → main.pdf）は貼らない
    .filter((name) => !(kind === 'graphics' && /\.pdf$/i.test(name) && texNames.has(name.replace(/\.pdf$/i, ''))))
    .map((name) => {
      if (kind === 'graphics') {
        const prefix = prefixes.find((p) => name.startsWith(p))
        return prefix ? name.slice(prefix.length) : name
      }
      return kind === 'tex' ? name.replace(/\.tex$/i, '') : name.replace(EXTENSIONS[kind], '')
    })
}

export function fileCompletions(names: string[]): Completion[] {
  return names.map((label) => ({ label, type: 'file', apply: applyName }))
}

export function snippetCompletions(snippets: Snippet[], typed: string, math: boolean): Completion[] {
  return snippets
    .filter((s) => s.prefix.startsWith(typed) && (!s.math || math))
    .map((s) => ({ label: s.prefix, detail: s.detail, info: s.body.replace(/\$\{\d+(?::([^{}]*))?\}/g, '$1'), type: 'snippet', apply: snippet(s.body) }))
}
