// 図形の命令を書き足す場所を決める（SPEC.md §4.7 の 7）。書きかけの命令や \foreach の途中には入れない。
// `masked` は maskSource でコメントなどを除いたもの。

import { readGroup, skipSpace } from './completion/mask'
import type { Picture } from './tikzDetect'

/** `;` で終わる命令 */
const PATH =
  /\\(?:draw|path|fill|filldraw|shade|shadedraw|clip|pattern|node|coordinate|matrix|graph|pic|spy|useasboundingbox|addplot)(?![A-Za-z])/y

function matchAt(pattern: RegExp, text: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at
  return pattern.exec(text)
}

/** `at` から始まる 1 つの命令の終わり。閉じていなければ null */
function commandEnd(masked: string, at: number, limit: number): number | null {
  if (matchAt(/\\foreach(?![A-Za-z])/y, masked, at)) {
    // \foreach \x [オプション] in {並び} の後ろが、繰り返す中身
    const list = matchAt(/\sin\s*(?=[{\\])/g, masked, at)
    if (!list || list.index >= limit) return null
    const from = list.index + list[0].length
    const name = matchAt(/\\[A-Za-z]+/y, masked, from)
    const after = name ? from + name[0].length : readGroup(masked, from, '{')?.end
    if (after === undefined) return null
    const body = skipSpace(masked, after)
    return body < limit ? commandEnd(masked, body, limit) : null
  }
  if (masked[at] === '{') return readGroup(masked, at, '{')?.end ?? null
  if (matchAt(/\\begin\s*\{/y, masked, at)) {
    let depth = 0
    for (const m of masked.slice(at, limit).matchAll(/\\(begin|end)\s*\{[^{}\n]*\}/g)) {
      depth += m[1] === 'begin' ? 1 : -1
      if (depth === 0) {
        // \end{axis}; のように書くこともある
        const end = at + m.index + m[0].length
        return masked[end] === ';' ? end + 1 : end
      }
    }
    return null
  }
  const isPath = matchAt(PATH, masked, at) !== null
  for (let i = at; i < limit; i++) {
    const c = masked[i]
    if (c === ';') return i + 1
    if (c === '{') {
      const group = readGroup(masked, i, '{')
      if (!group) return null
      i = group.end - 1
    } else if (c === '\\') {
      // 終わる前に、次の命令が始まっている
      if (isPath && i > at && (matchAt(PATH, masked, i) || matchAt(/\\(?:begin|foreach)(?![A-Za-z])/y, masked, i))) return null
      i++
    } else if (c === '\n' && !isPath) {
      // \tikzset{...} や \def など。次の行に続いていなければ、行の終わりまで
      const next = skipSpace(masked, i)
      if (next >= limit || masked[next] === '\\' || /\n\s*\n/.test(masked.slice(i, next))) return i
    }
  }
  return isPath ? null : limit
}

export interface Insertion {
  from: number
  to: number
  text: string
  /** 入れた後のカーソルの位置 */
  cursor: number
}

/**
 * カーソル `pos` のある命令の次の行に `command` を書き足す。`frame` はカーソルのある scope の番号。
 * `;` で終わっていない命令があって場所が決まらなければ null
 */
export function insertCommand(
  text: string,
  masked: string,
  picture: Picture,
  frame: number,
  pos: number,
  command: string,
  unit: string,
): Insertion | null {
  const scope = picture.scopes[frame]
  const lineStart = (at: number) => (at === 0 ? 0 : text.lastIndexOf('\n', at - 1) + 1)
  const lineEnd = (at: number) => {
    const newline = text.indexOf('\n', at)
    return newline < 0 ? text.length : newline
  }
  const indentAt = (at: number) => /^[ \t]*/.exec(text.slice(lineStart(at), lineEnd(at)))![0]

  /** 前の命令の終わり */
  let previous = scope.from
  let indent: string | null = null
  /** カーソルのある命令の終わり。命令の間にいるなら null */
  let after: number | null = null
  for (;;) {
    const at = skipSpace(masked, previous)
    if (at >= scope.to) break
    // 前の命令のすぐ後ろか、次の命令より前の行にいる
    if (pos === previous || lineStart(at) > pos) {
      indent ??= indentAt(at)
      break
    }
    const end = commandEnd(masked, at, scope.to)
    if (end === null) return null
    indent = indentAt(at)
    previous = end
    if (pos <= end) {
      after = end
      break
    }
  }
  indent ??= indentAt(picture.from) + unit

  const start = lineStart(pos)
  const stop = lineEnd(pos)
  if (after === null && start >= previous && stop <= scope.to && !text.slice(start, stop).trim()) {
    // 空の行なら、その行に書く
    const own = text.slice(start, stop) || indent
    return { from: start, to: stop, text: own + command, cursor: start + own.length + command.length }
  }
  const from = after ?? pos
  const end = lineEnd(from)
  const insert = `\n${indent}${command}`
  if (end <= scope.to && !masked.slice(from, end).trim()) return { from: end, to: end, text: insert, cursor: end + insert.length }
  // 同じ行に続きがあれば、続きを次の行に送る
  const rest = from + /^[ \t]*/.exec(text.slice(from))![0].length
  const restIndent = rest >= scope.to ? indentAt(from) : indent
  return { from, to: rest, text: `${insert}\n${restIndent}`, cursor: from + insert.length }
}
