// プリアンブルの \usepackage の読み取りと書き足し（SPEC.md §4.9）。

import { maskSource, readGroup, skipSpace } from './completion/mask'

const LOAD = /\\(documentclass|LoadClass|usepackage|RequirePackage)(?![A-Za-z@])/g

interface Loaded {
  command: string
  names: string[]
  from: number
  end: number
  /** { } の中身の範囲 */
  inner: { from: number; to: number }
  /** [ ] の中身。無ければ空 */
  options: string
}

/** 読み込みの命令。`masked` は maskSource でコメントなどを除いたもの */
function loads(masked: string): Loaded[] {
  const found: Loaded[] = []
  for (const m of masked.matchAll(LOAD)) {
    const at = m.index + m[0].length
    const options = readGroup(masked, skipSpace(masked, at), '[')
    const names = readGroup(masked, skipSpace(masked, options?.end ?? at), '{')
    if (!names) continue
    // \usepackage{tikz}[2020/01/01] の日付
    const date = readGroup(masked, skipSpace(masked, names.end), '[')
    found.push({
      command: m[1],
      names: names.text.split(',').map((n) => n.trim()).filter((n) => /^[^\s\\#{}]+$/.test(n)),
      from: m.index,
      end: date?.end ?? names.end,
      inner: { from: names.from, to: names.end - 1 },
      options: options?.text.trim() ?? '',
    })
  }
  return found
}

/** 読み込んでいるパッケージの名前（書かれている順、重複なし） */
export function usedPackages(text: string): string[] {
  const packages = loads(maskSource(text)).filter((l) => l.command === 'usepackage' || l.command === 'RequirePackage')
  return [...new Set(packages.flatMap((l) => l.names))]
}

/** `at` の前で閉じていない `{` があるか（命令の定義の中など） */
function isInsideGroup(masked: string, at: number): boolean {
  let depth = 0
  for (let i = 0; i < at; i++) {
    if (masked[i] === '\\') i++
    else if (masked[i] === '{') depth++
    else if (masked[i] === '}') depth--
  }
  return depth > 0
}

export interface PackageInsertion {
  from: number
  insert: string
  /** 書き足す名前。すでに読み込んでいたものは除いてある */
  names: string[]
}

/**
 * `names` の `\usepackage{…}` を 1 行に 1 つずつ書き足す場所。最後の \usepackage（無ければ \documentclass）の次の行にする。
 * すべてすでに読み込んでいれば 'used'、\documentclass が無ければ 'noPreamble'
 */
export function insertUsepackage(text: string, names: string[]): PackageInsertion | 'used' | 'noPreamble' {
  const masked = maskSource(text)
  const begin = /\\begin\s*\{document\}/.exec(masked)
  const preamble = loads(masked).filter((l) => l.from < (begin?.index ?? masked.length))
  const used = new Set(preamble.filter((l) => l.command !== 'documentclass').flatMap((l) => l.names))
  const added = [...new Set(names)].filter((n) => !used.has(n))
  if (added.length === 0) return 'used'
  if (!preamble.some((l) => l.command === 'documentclass')) return 'noPreamble'
  const last = preamble.findLast((l) => !isInsideGroup(masked, l.from))
  if (!last) return 'noPreamble'
  const lines = added.map((name) => `\\usepackage{${name}}`).join('\n')
  const newline = text.indexOf('\n', last.end)
  const lineEnd = newline < 0 ? text.length : newline
  // 後ろがコメントだけなら、その行の次に入れる。命令が続いていれば、その前に入れて次の行へ送る
  if (!masked.slice(last.end, lineEnd).trim()) return { from: lineEnd, insert: `\n${lines}`, names: added }
  return { from: last.end, insert: `\n${lines}\n`, names: added }
}

/** `\\documentclass` に書かれている名前。無ければ null */
export function usedClass(text: string): string | null {
  return loads(maskSource(text)).find((l) => l.command === 'documentclass')?.names[0] ?? null
}

export interface ClassChange {
  from: number
  to: number
  insert: string
  /** 前のクラス。`\\documentclass` が無かったときは null */
  before: string | null
  /** 残したオプション（無かったときは、書き足したもの） */
  options: string
}

/** `\\documentclass` が無い文書に書き足すときのオプション */
const DEFAULT_OPTIONS = 'uplatex,dvipdfmx'

/**
 * 文書クラスを `name` に替える。オプションは残す。`\\documentclass` が無ければ先頭に書き足す。
 * すでに同じクラスなら 'used'、命令の中身を読み取れなければ 'unreadable'
 */
export function changeClass(text: string, name: string): ClassChange | 'used' | 'unreadable' {
  const masked = maskSource(text)
  const current = loads(masked).find((l) => l.command === 'documentclass')
  if (!current) {
    if (/\\documentclass(?![A-Za-z@])/.test(masked)) return 'unreadable'
    return { from: 0, to: 0, insert: `\\documentclass[${DEFAULT_OPTIONS}]{${name}}\n`, before: null, options: DEFAULT_OPTIONS }
  }
  if (current.names.length !== 1) return 'unreadable'
  if (current.names[0] === name) return 'used'
  return { ...current.inner, insert: name, before: current.names[0], options: current.options }
}
