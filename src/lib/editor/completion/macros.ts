// 自作の命令の定義を、MathJax が読める形で取り出す（SPEC.md §4.5）。

import { readGroup, skipSpace } from './mask'

const DEFINING =
  /\\(newcommand|renewcommand|providecommand|DeclareRobustCommand|DeclareMathOperator|DeclarePairedDelimiterX?|def|edef|gdef|xdef|let|(?:New|Renew|Provide|Declare)DocumentCommand|newenvironment|renewenvironment)(?![A-Za-z@])(\*?)/g

/** `{\name}` または `\name`。`\,` のような記号の命令も。@ を含む内部用の命令は除く */
const NAME = /\s*(?:\{\s*(\\(?:[A-Za-z]+|[^A-Za-z@\s]))\s*\}|(\\(?:[A-Za-z]+(?![A-Za-z@])|[^A-Za-z@\s])))/y

/** xparse の引数の指定（`O{x} m m`）を `[数][既定値]` にする。MathJax の \newcommand で表せなければ null */
function classicArguments(spec: string): string | null {
  let rest = spec.trim()
  let optional: string | null = null
  if (rest.startsWith('o')) {
    optional = ''
    rest = rest.slice(1)
  } else if (rest.startsWith('O')) {
    const group = readGroup(rest, skipSpace(rest, 1), '{')
    if (!group) return null
    optional = group.text
    rest = rest.slice(group.end)
  }
  const mandatory = rest.replace(/[\s+]/g, '')
  if (/[^m]/.test(mandatory)) return null
  const count = mandatory.length + (optional === null ? 0 : 1)
  return count === 0 ? '' : `[${count}]${optional === null ? '' : `[${optional}]`}`
}

/** 定義を、書かれている順に取り出す */
export function extractMacros(masked: string): string[] {
  const macros: string[] = []
  for (const m of masked.matchAll(DEFINING)) {
    const [whole, kind, star] = m
    let at = m.index + whole.length
    /** 次の `{...}` か `[...]` を括弧ごと読む。無ければ空 */
    const read = (open: '{' | '[') => {
      const group = readGroup(masked, skipSpace(masked, at), open)
      if (!group) return ''
      at = group.end
      return masked.slice(group.from - 1, group.end)
    }

    if (kind.endsWith('environment')) {
      const name = read('{')
      const args = read('[') + read('[')
      const begin = read('{')
      const end = read('{')
      if (name && end) macros.push(`\\newenvironment${name}${args}${begin}${end}`)
      continue
    }
    NAME.lastIndex = at
    const found = NAME.exec(masked)
    const name = found?.[1] ?? found?.[2]
    if (!name) continue
    at = NAME.lastIndex

    if (kind === 'let') {
      const target = /^\s*=?\s*(\\(?:[A-Za-z]+(?![A-Za-z@])|[^A-Za-z@\s])|[^\s\\{}])/.exec(masked.slice(at, at + 100))?.[1]
      if (target) macros.push(`\\let${name}=${target}`)
    } else if (/^[egx]?def$/.test(kind)) {
      const params = /^[^{}\n]*(?=\{)/.exec(masked.slice(at, at + 100))?.[0]
      if (params === undefined) continue
      at += params.length
      const body = read('{')
      if (body) macros.push(`\\def${name}${params}${body}`)
    } else if (kind === 'DeclareMathOperator') {
      const body = read('{')
      if (body) macros.push(`\\DeclareMathOperator${star}{${name}}${body}`)
    } else if (kind.startsWith('DeclarePairedDelimiter')) {
      const count = read('[')
      const left = read('{')
      const right = read('{')
      const body = kind.endsWith('X') ? read('{') : ''
      if (right) macros.push(`\\${kind}{${name}}${count}${left}${right}${body}`)
    } else {
      const xparse = kind.endsWith('DocumentCommand')
      const args = xparse ? classicArguments(read('{').slice(1, -1)) : read('[') + read('[')
      const body = read('{')
      // 引数の有無で中身が変わるものは表せない
      if (args === null || !body || (xparse && /\\If(NoValue|Value|Boolean)/.test(body))) continue
      const command = /^provide/i.test(kind) ? '\\providecommand' : '\\newcommand'
      macros.push(`${command}{${name}}${args}${body}`)
    }
  }
  return macros
}

export function usesPhysics(masked: string): boolean {
  return /\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{[^{}]*\bphysics\b[^{}]*\}/.test(masked)
}
