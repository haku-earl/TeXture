// 文書で定義された命令・環境・ラベル・文献を取り出す（SPEC.md §4.4）。
// TeX を実行せずに文字列として読むので、普通の書き方のものだけを見つける。

import { type Citation, parseBib } from './bib'
import { extractMacros, usesPhysics } from './macros'
import { maskSource, readGroup, skipSpace } from './mask'

export interface SourceFile {
  path: string
  text: string
}

export interface Definition {
  name: string
  /** 引数のスニペット（`{${1}}` など）。無ければ空 */
  args: string
  /** 定理の表示名など */
  detail: string
}

export interface Label {
  name: string
  /** 節・図・式 など。分からなければ空 */
  kind: string
  /** 見出し・キャプション・数式の一部など */
  context: string
  path: string
  /** 1 から数えた行 */
  line: number
}

export interface ProjectData {
  commands: Definition[]
  environments: Definition[]
  labels: Label[]
  citations: Citation[]
  /** \graphicspath のフォルダ */
  graphicsPaths: string[]
  /** 数式プレビューに渡す命令の定義（書かれている順） */
  macros: string[]
  /** physics パッケージを読み込んでいる */
  physics: boolean
}

export const EMPTY_DATA: ProjectData = {
  commands: [],
  environments: [],
  labels: [],
  citations: [],
  graphicsPaths: [],
  macros: [],
  physics: false,
}

/** `n` 個の `{ }` のスニペット */
function argumentTemplate(n: number, first = 1): string {
  return Array.from({ length: Math.max(0, n) }, (_, i) => `{\${${first + i}}}`).join('')
}

/** xparse の引数の指定（`O{} m o m`）→ 必須の引数の数 */
export function mandatoryCount(spec: string): number {
  let count = 0
  for (let i = 0; i < spec.length; i++) {
    const c = spec[i]
    if (c === 'm' || c === 'v') count++
    else if (c === 'r') i += 2
    // 既定値などの { } は飛ばす
    else if (c === '{') i = (readGroup(spec, i, '{')?.end ?? spec.length) - 1
  }
  return count
}

/** 命令の引数を順に読む */
class Reader {
  constructor(
    readonly text: string,
    public at: number,
  ) {}

  group(): string | null {
    return this.#read('{')
  }

  optional(): string | null {
    return this.#read('[')
  }

  /** `{\name}` または `\name` */
  command(): string | null {
    const at = skipSpace(this.text, this.at)
    const m = /^(?:\{\s*)?\\([A-Za-z@]+)\s*/.exec(this.text.slice(at, at + 200))
    if (!m) return null
    this.at = at + m[0].length
    if (m[0].startsWith('{')) {
      if (this.text[this.at] !== '}') return null
      this.at++
    }
    return m[1]
  }

  #read(open: '{' | '['): string | null {
    const group = readGroup(this.text, skipSpace(this.text, this.at), open)
    if (!group) return null
    this.at = group.end
    return group.text.trim()
  }
}

/** `[2][既定値]` を読んで、必須の引数の数を返す */
function classicCount(r: Reader): number {
  const count = Number(r.optional() ?? 0) || 0
  return r.optional() !== null ? count - 1 : count
}

interface Definitions {
  commands: Definition[]
  environments: Definition[]
  graphicsPaths: string[]
  /** \newtcbtheorem の環境名 → ラベルの接頭辞 */
  theoremPrefixes: [string, string][]
}

const DEFINING =
  /\\(newcommand|renewcommand|providecommand|DeclareRobustCommand|DeclareMathOperator|DeclarePairedDelimiterX?|def|edef|gdef|xdef|let|newlength|(?:New|Renew|Provide|Declare)DocumentCommand|newenvironment|renewenvironment|(?:New|Renew|Provide|Declare)DocumentEnvironment|(?:re)?newtcolorbox|(?:New|Renew|Provide|Declare)TColorBox|(?:re)?newtcbox|(?:New|Renew|Provide|Declare)TCBox|(?:re)?newtcbtheorem|(?:New|Renew|Provide|Declare)TcbTheorem|newtheorem|declaretheorem|newmdenv|newmdtheoremenv|newlist|newfloat|graphicspath)(?![A-Za-z@])\*?/g

export function extractDefinitions(masked: string): Definitions {
  const found: Definitions = { commands: [], environments: [], graphicsPaths: [], theoremPrefixes: [] }
  const usable = (name: string | null): name is string => !!name && !/[#\\@{}]/.test(name)
  const command = (name: string | null, args = '', detail = '') => {
    if (usable(name)) found.commands.push({ name, args, detail })
  }
  const environment = (name: string | null, args = '', detail = '') => {
    if (usable(name)) found.environments.push({ name, args, detail })
  }

  for (const m of masked.matchAll(DEFINING)) {
    const r = new Reader(masked, m.index + m[0].length)
    const kind = m[1]
    if (/^(newcommand|renewcommand|providecommand|DeclareRobustCommand)$/.test(kind)) {
      const name = r.command()
      command(name, argumentTemplate(classicCount(r)))
    } else if (/^[egx]?def$/.test(kind)) {
      const name = r.command()
      // \def\x#1#2{...}。区切りの付いた引数（#1.#2;）は形が分からないので付けない
      const params = /^((?:#\d)*)\s*\{/.exec(masked.slice(r.at, r.at + 50))
      command(name, argumentTemplate((params?.[1].length ?? 0) / 2))
    } else if (kind === 'DeclareMathOperator') {
      const name = r.command()
      command(name, '', r.group() ?? '')
    } else if (kind.startsWith('DeclarePairedDelimiter')) {
      command(r.command(), '{${1}}')
    } else if (kind === 'let' || kind === 'newlength') {
      command(r.command())
    } else if (kind.endsWith('DocumentCommand') || kind.endsWith('TCBox')) {
      if (kind.endsWith('TCBox')) r.optional()
      const name = r.command()
      command(name, argumentTemplate(mandatoryCount(r.group() ?? '')))
    } else if (kind.endsWith('newtcbox')) {
      r.optional()
      const name = r.command()
      // [n] は中身のほかの引数の数
      command(name, argumentTemplate(classicCount(r) + 1))
    } else if (kind === 'newenvironment' || kind === 'renewenvironment') {
      const name = r.group()
      environment(name, argumentTemplate(classicCount(r)))
    } else if (kind.endsWith('DocumentEnvironment')) {
      const name = r.group()
      environment(name, argumentTemplate(mandatoryCount(r.group() ?? '')))
    } else if (kind.endsWith('newtcolorbox')) {
      r.optional()
      const name = r.group()
      environment(name, argumentTemplate(classicCount(r)))
    } else if (kind.endsWith('TColorBox')) {
      r.optional()
      const name = r.group()
      environment(name, argumentTemplate(mandatoryCount(r.group() ?? '')))
    } else if (/tcbtheorem$/i.test(kind)) {
      r.optional()
      const name = r.group()
      const display = r.group() ?? ''
      r.group()
      const prefix = r.group()
      environment(name, '{${1:見出し}}{${2:ラベル}}', display)
      if (usable(name) && prefix) found.theoremPrefixes.push([name, prefix])
    } else if (kind === 'newtheorem' || kind === 'newmdtheoremenv') {
      if (kind === 'newmdtheoremenv') r.optional()
      const name = r.group()
      r.optional()
      environment(name, '', r.group() ?? '')
    } else if (kind === 'declaretheorem') {
      const before = r.optional()
      const names = r.group()
      const options = `${before ?? ''},${r.optional() ?? ''}`
      const display = /(?:^|,)\s*(?:name|title)\s*=\s*(\{[^{}]*\}|[^,]*)/.exec(options)?.[1] ?? ''
      names?.split(',').forEach((n) => environment(n.trim(), '', display.replace(/[{}]/g, '').trim()))
    } else if (kind === 'newmdenv') {
      r.optional()
      environment(r.group())
    } else if (kind === 'newlist' || kind === 'newfloat') {
      environment(r.group())
    } else if (kind === 'graphicspath') {
      const list = r.group() ?? ''
      found.graphicsPaths.push(...[...list.matchAll(/\{([^{}]*)\}/g)].map((p) => p[1].trim()).filter(Boolean))
    }
  }
  return found
}

// ---- ラベル ----

const HEADING_KIND: Record<string, string> = {
  part: '部',
  chapter: '章',
  section: '節',
  subsection: '小節',
  subsubsection: '小々節',
  paragraph: '段落',
  subparagraph: '段落',
}

const MATH_ENVIRONMENT =
  /^(equation|align|alignat|flalign|gather|multline|eqnarray|displaymath|math|split|aligned|gathered|dmath|IEEEeqnarray)\*?$/

export const isMathEnvironment = (name: string) => MATH_ENVIRONMENT.test(name)

function floatKind(name: string): string | null {
  if (/(figure|Cfigure)\*?$/.test(name)) return '図'
  if (/table\*?$/.test(name)) return '表'
  if (/^(listing|lstlisting)$/.test(name)) return 'コード'
  if (/^algorithm\*?$/.test(name)) return 'アルゴリズム'
  return null
}

/** 中にあっても、ラベルの説明には使わない環境 */
const TRANSPARENT = /^(document|center|flushleft|flushright|minipage|multicols|subequations|landscape|abstract|spacing|frame|columns?)\*?$/

const MAX_CONTEXT = 60

/** 表示用に整える: ラベルや番号の指定を除き、空白をまとめ、長ければ切る */
export function clean(text: string): string {
  const line = text
    .replace(/\\label\s*(\[[^\]]*\])?\s*\{[^}]*\}/g, ' ')
    .replace(/\\(nonumber|notag|centering|displaystyle)(?![A-Za-z])/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const chars = [...line]
  return chars.length > MAX_CONTEXT ? `${chars.slice(0, MAX_CONTEXT).join('')}…` : line
}

interface OpenEnvironment {
  name: string
  /** `\begin{name}` の直後 */
  from: number
  /** 対応する `\end{name}` の位置（無ければ文末） */
  to: number
}

/** すべての環境の範囲（始まりの順） */
function environmentRanges(masked: string): OpenEnvironment[] {
  const all: OpenEnvironment[] = []
  const open: OpenEnvironment[] = []
  for (const m of masked.matchAll(/\\(begin|end)\s*\{([^{}\n]*)\}/g)) {
    if (m[1] === 'begin') {
      const env = { name: m[2], from: m.index + m[0].length, to: masked.length }
      all.push(env)
      open.push(env)
      continue
    }
    const index = open.findLastIndex((e) => e.name === m[2])
    if (index < 0) continue
    open[index].to = m.index
    open.length = index
  }
  return all
}

/** 数式の行（`\\` で区切られた範囲）のうち `at` を含むもの */
function mathRow(masked: string, env: OpenEnvironment, at: number): string {
  const body = masked.slice(env.from, env.to)
  const breaks = [...body.matchAll(/\\[\s\S]/g)].filter((m) => m[0] === '\\\\').map((m) => m.index)
  const pos = at - env.from
  const start = breaks.findLast((b) => b < pos)
  const end = breaks.find((b) => b >= pos)
  const row = body.slice(start === undefined ? 0 : start + 2, end)
  // ラベルだけの行（末尾の \\ の後に \label を書いたとき）は、式全体を使う
  return clean(row) ? row : body
}

/** 図表の環境の中のキャプション。複数あれば、ラベルの直前のもの */
function captionFor(masked: string, env: OpenEnvironment, at: number): string | null {
  const captions = [...masked.slice(env.from, env.to).matchAll(/\\(?:sub)?caption(?:of\s*\{[^{}]*\})?\*?\s*/g)].map(
    (m) => env.from + m.index + m[0].length,
  )
  const nearest = captions.findLast((c) => c <= at) ?? captions[0]
  if (nearest === undefined) return null
  const r = new Reader(masked, nearest)
  r.optional()
  return r.group()
}

/** `at` から次の空行・環境の終わり・次の項目までの文章 */
function textAfter(masked: string, at: number): string {
  const rest = masked.slice(at, at + 400)
  const end = rest.search(/\n[ \t]*\n|\\(?:end|item|begin|(?:sub)*section|chapter)(?![A-Za-z])/)
  return end < 0 ? rest : rest.slice(0, end)
}

/** `theoremPrefixes` は、全ファイルの \newtcbtheorem から集めた 環境名 → 接頭辞 */
export function extractLabels(masked: string, path: string, theoremPrefixes: Map<string, string>, displayNames: Map<string, string>): Label[] {
  const envs = environmentRanges(masked)
  const headings = [
    ...masked.matchAll(/\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph)(?![A-Za-z])\*?/g),
  ].flatMap((m) => {
    const r = new Reader(masked, m.index + m[0].length)
    r.optional()
    const title = r.group()
    return title === null ? [] : [{ kind: HEADING_KIND[m[1]], title, from: m.index, end: r.at }]
  })
  const lineStarts = [0]
  for (let i = masked.indexOf('\n'); i >= 0; i = masked.indexOf('\n', i + 1)) lineStarts.push(i + 1)
  const lineAt = (at: number) => {
    let low = 0
    let high = lineStarts.length
    while (high - low > 1) {
      const mid = (low + high) >> 1
      if (lineStarts[mid] <= at) low = mid
      else high = mid
    }
    return low + 1
  }

  const describe = (at: number, end: number): { kind: string; context: string } => {
    const heading = headings.findLast((h) => h.from < at)
    // \section{...}\label{...}（間に文章が無い）と \section{...\label{...}}
    if (heading && (heading.end > at || clean(masked.slice(heading.end, at)) === '')) {
      return { kind: heading.kind, context: clean(heading.title) }
    }
    const around = envs.filter((e) => e.from <= at && at < e.to).reverse()
    for (const env of around) {
      const float = floatKind(env.name)
      if (float) return { kind: float, context: clean(captionFor(masked, env, at) ?? '') }
      if (isMathEnvironment(env.name)) return { kind: '式', context: clean(mathRow(masked, env, at)) }
      if (/^(enumerate|itemize|description)/.test(env.name)) {
        const item = masked.lastIndexOf('\\item', at)
        if (item >= env.from) return { kind: '項目', context: clean(textAfter(masked, item + 5)) }
      } else if (!TRANSPARENT.test(env.name)) {
        // 定理など: [題名] があればそれ、無ければ書き出し
        const r = new Reader(masked, env.from)
        const title = r.optional()
        return {
          kind: displayNames.get(env.name) || env.name,
          context: clean(title && !title.includes('=') ? title : textAfter(masked, r.at)),
        }
      }
    }
    // それ以外: 同じ行の文章、無ければ続きの文章、それも無ければどの節の中か
    const line = lineAt(at)
    const own = clean(masked.slice(lineStarts[line - 1], lineStarts[line] ?? masked.length))
    const context = own || clean(textAfter(masked, end))
    return { kind: '', context: context || (heading ? `「${clean(heading.title)}」の中` : '') }
  }

  const labels: (Label & { at: number })[] = []
  const add = (name: string, at: number, about: { kind: string; context: string }) => {
    if (name && !/[#\\{}]/.test(name)) labels.push({ name, ...about, path, line: lineAt(at), at })
  }

  for (const m of masked.matchAll(/\\label(?![A-Za-z@])\s*(?:\[[^\]]*\])?\s*\{([^{}]*)\}/g)) {
    add(m[1].trim(), m.index, describe(m.index, m.index + m[0].length))
  }
  for (const env of envs) {
    const r = new Reader(masked, env.from)
    const options = r.optional()
    // \begin{lstlisting}[label=...] や tcolorbox の label=
    if (options) addOption(options, env.from, floatKind(env.name) ?? displayNames.get(env.name) ?? '')
    const prefix = theoremPrefixes.get(env.name)
    if (prefix) {
      // \begin{theo}[設定]{見出し}{ラベル} → 接頭辞:ラベル
      const title = r.group()
      const marker = title === null ? null : r.group()
      if (marker) add(`${prefix}:${marker}`, env.from, { kind: displayNames.get(env.name) ?? '', context: clean(title ?? '') })
    }
  }
  for (const m of masked.matchAll(/\\lstinputlisting\s*\[([^\]]*)\]/g)) addOption(m[1], m.index, 'コード')

  function addOption(options: string, at: number, kind: string) {
    const value = (key: string) =>
      new RegExp(`(?:^|,)\\s*${key}\\s*=\\s*(?:\\{([^{}]*)\\}|([^,{}]*))`).exec(options)?.slice(1).find((v) => v !== undefined)
    const name = value('label')?.trim()
    if (name) add(name, at, { kind, context: clean(value('caption') ?? value('title') ?? '') })
  }

  return labels.sort((a, b) => a.at - b.at).map(({ at: _, ...label }) => label)
}

/** 文書内の文献一覧（\bibitem） */
function extractBibitems(masked: string): Citation[] {
  return [...masked.matchAll(/\\bibitem(?![A-Za-z])/g)].flatMap((m) => {
    const r = new Reader(masked, m.index + m[0].length)
    r.optional()
    const key = r.group()
    if (!key || /[#\\]/.test(key)) return []
    const rest = masked.slice(r.at, r.at + 400)
    const end = rest.search(/\\bibitem|\\end\{|\n[ \t]*\n/)
    return [{ key, detail: clean((end < 0 ? rest : rest.slice(0, end)).replace(/\\newblock/g, ' ')) }]
  })
}

// ---- 全ファイルのまとめ ----

interface FileCache {
  text: string
  masked: string
  definitions: Definitions
  macros: string[]
  physics: boolean
  citations: Citation[]
  /** 定理の接頭辞と表示名が同じなら使い回せる */
  labelKey?: string
  labels?: Label[]
}

/** 名前が同じものは後のものを残す */
function unique<T>(items: T[], name: (item: T) => string): T[] {
  return [...new Map(items.map((item) => [name(item), item])).values()]
}

/** 文書全体の定義をまとめる。変わっていないファイルは前の結果を使う */
export class Extractor {
  #cache = new Map<string, FileCache>()

  build(files: SourceFile[]): ProjectData {
    const next = new Map<string, FileCache>()
    for (const { path, text } of files) {
      const old = this.#cache.get(path)
      next.set(path, old?.text === text ? old : this.#read(path, text))
    }
    this.#cache = next

    const all = [...next.values()]
    const environments = unique(all.flatMap((f) => f.definitions.environments), (d) => d.name)
    const prefixes = new Map(all.flatMap((f) => f.definitions.theoremPrefixes))
    const displayNames = new Map([
      ['proof', '証明'],
      ...environments.filter((e) => e.detail).map((e): [string, string] => [e.name, e.detail]),
    ])
    const labelKey = JSON.stringify([[...prefixes], [...displayNames]])
    const labels = [...next].flatMap(([path, file]) => {
      if (file.labelKey !== labelKey) {
        file.labels = extractLabels(file.masked, path, prefixes, displayNames)
        file.labelKey = labelKey
      }
      return file.labels ?? []
    })
    return {
      commands: unique(all.flatMap((f) => f.definitions.commands), (d) => d.name),
      environments,
      labels: unique(labels, (l) => l.name),
      citations: unique(all.flatMap((f) => f.citations), (c) => c.key),
      graphicsPaths: [...new Set(all.flatMap((f) => f.definitions.graphicsPaths))],
      macros: all.flatMap((f) => f.macros),
      physics: all.some((f) => f.physics),
    }
  }

  #read(path: string, text: string): FileCache {
    if (/\.bib$/i.test(path)) {
      return { text, masked: '', definitions: extractDefinitions(''), macros: [], physics: false, citations: parseBib(text) }
    }
    const masked = maskSource(text)
    return {
      text,
      masked,
      definitions: extractDefinitions(masked),
      macros: extractMacros(masked),
      physics: usesPhysics(masked),
      citations: extractBibitems(masked),
    }
  }
}
