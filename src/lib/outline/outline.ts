// アウトライン（SPEC.md §3）: 見出しと \label を、\input を辿って文書に現れる順に並べる。

import { clean, type Label, type SourceFile } from '../editor/completion/extract'
import { maskSource, readGroup, skipSpace } from '../editor/completion/mask'
import { dirname, pathKey } from '../paths'

export interface OutlineItem {
  /** 行がずれても変わらないキー（畳んだ状態を保つのに使う） */
  key: string
  kind: 'heading' | 'label'
  title: string
  /** ラベルの説明（「図」「式」など） */
  detail: string
  /** 字下げの段数 */
  depth: number
  path: string
  /** 1 から数えた行 */
  line: number
}

const LEVELS = ['part', 'chapter', 'section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph']
const PATTERN = new RegExp(
  `\\\\(?:(${LEVELS.join('|')})(?![A-Za-z@])\\*?` +
    `|(?:input|include|subfile|subfileinclude)(?![A-Za-z@])\\s*(?:\\{([^{}]*)\\}|([^\\s{}\\\\]+)))`,
  'g',
)

type Entry = { line: number } & ({ level: number; title: string } | { include: string })

/** 1 ファイルの見出しと \input */
export function fileEntries(text: string): Entry[] {
  const masked = maskSource(text)
  const entries: Entry[] = []
  let line = 1
  let next = masked.indexOf('\n')
  for (const m of masked.matchAll(PATTERN)) {
    for (; next >= 0 && next < m.index; next = masked.indexOf('\n', next + 1)) line++
    if (!m[1]) {
      entries.push({ line, include: (m[2] ?? m[3]).trim().replace(/^"|"$/g, '') })
      continue
    }
    let at = skipSpace(masked, m.index + m[0].length)
    const short = readGroup(masked, at, '[')
    if (short) at = skipSpace(masked, short.end)
    const title = readGroup(masked, at, '{')?.text
    // \newcommand の中の \section{#1} は見出しではない
    if (title === undefined || title.includes('#')) continue
    entries.push({ line, level: LEVELS.indexOf(m[1]), title: headingText(title) })
  }
  return entries
}

/** 見出しを表示用に整える。\texorpdfstring{A}{B} は、文字だけの B を使う */
function headingText(title: string): string {
  const group = String.raw`\{((?:[^{}]|\{[^{}]*\})*)\}`
  return clean(title.replace(new RegExp(String.raw`\\texorpdfstring\s*${group}\s*${group}`, 'g'), '$2')) || '（題名なし）'
}

/** `.` と `..` を取り除いたキー */
function resolveKey(folder: string, name: string): string {
  const path = /^([A-Za-z]:|[\\/])/.test(name) ? name : `${folder}/${name}`
  const parts: string[] = []
  for (const part of path.split(/[\\/]/)) {
    if (part === '..') parts.pop()
    else if (part !== '.') parts.push(part)
  }
  return pathKey(parts.join('/'))
}

type FlatItem = Omit<OutlineItem, 'key' | 'depth'> & { level: number }

export class Outliner {
  /** 中身の変わっていないファイルは読み直さない */
  #cache = new Map<string, { text: string; entries: Entry[] }>()

  #entries(file: SourceFile): Entry[] {
    const cached = this.#cache.get(file.path)
    if (cached?.text === file.text) return cached.entries
    const entries = fileEntries(file.text)
    this.#cache.set(file.path, { text: file.text, entries })
    return entries
  }

  /**
   * `files` の先頭がルートファイル。`active` がそこから読み込まれていなければ、`active` だけのアウトラインにする。
   * `labels` は全ファイルのもの
   */
  build(files: readonly SourceFile[], labels: Label[], active: string | null): OutlineItem[] {
    if (files.length === 0) return []
    const byKey = new Map(files.map((f) => [pathKey(f.path), f]))
    const labelsByFile = new Map<string, Label[]>()
    for (const label of labels) {
      const key = pathKey(label.path)
      const list = labelsByFile.get(key)
      if (list) list.push(label)
      else labelsByFile.set(key, [label])
    }

    const collect = (root: SourceFile) => {
      const base = dirname(root.path)
      const visited = new Set<string>()
      const items: FlatItem[] = []
      const visit = (file: SourceFile) => {
        const { path } = file
        visited.add(pathKey(path))
        const own = labelsByFile.get(pathKey(path)) ?? []
        let done = 0
        const labelsBefore = (line: number) => {
          for (; done < own.length && own[done].line < line; done++) {
            const { name, kind } = own[done]
            items.push({ kind: 'label', title: name, detail: kind, path, line: own[done].line, level: -1 })
          }
        }
        for (const entry of this.#entries(file)) {
          labelsBefore(entry.line)
          if ('level' in entry) {
            items.push({ kind: 'heading', title: entry.title, detail: '', path, line: entry.line, level: entry.level })
            continue
          }
          const child = [base, dirname(path)]
            .flatMap((dir) => [resolveKey(dir, `${entry.include}.tex`), resolveKey(dir, entry.include)])
            .find((key) => byKey.has(key))
          if (child !== undefined && !visited.has(child)) visit(byKey.get(child)!)
        }
        labelsBefore(Infinity)
      }
      visit(root)
      return { items, visited }
    }

    let { items, visited } = collect(files[0])
    const current = active === null ? undefined : byKey.get(pathKey(active))
    if (current && /\.tex$/i.test(current.path) && !visited.has(pathKey(current.path))) items = collect(current).items

    // 字下げは、上位の見出しがいくつあるかで決める（\section から始まる文書でも左端から並ぶ）
    const open: number[] = []
    const seen = new Map<string, number>()
    return items.map(({ level, ...item }) => {
      if (item.kind === 'heading') {
        while (open.length > 0 && open[open.length - 1] >= level) open.pop()
        open.push(level)
      }
      const name = `${item.kind}:${item.path}:${item.title}`
      const count = seen.get(name) ?? 0
      seen.set(name, count + 1)
      return { ...item, key: `${name}:${count}`, depth: item.kind === 'heading' ? open.length - 1 : open.length }
    })
  }
}

/** 畳んだ見出しの中身と、（出さない設定なら）ラベルを除く */
export function visibleItems(items: OutlineItem[], collapsed: ReadonlySet<string>, showLabels: boolean): OutlineItem[] {
  let hiddenBelow = Infinity
  return items.filter((item) => {
    if (item.depth > hiddenBelow) return false
    hiddenBelow = item.kind === 'heading' && collapsed.has(item.key) ? item.depth : Infinity
    return item.kind === 'heading' || showLabels
  })
}

/** カーソルのある節の見出し（`path` の中で `line` 以前の最後のもの） */
export function currentHeading(items: OutlineItem[], path: string | null, line: number): OutlineItem | null {
  if (path === null) return null
  const key = pathKey(path)
  return items.findLast((i) => i.kind === 'heading' && i.line <= line && pathKey(i.path) === key) ?? null
}
