// プレビュー用の文書の組み立て（SPEC.md §4.7）。
// 文書のプリアンブルから standalone に合わないものを除いて使い、図には座標を調べる命令を差し込む。

import { maskSource, readGroup, skipSpace } from '../editor/completion/mask'
import type { Picture } from '../editor/tikzDetect'

/** 図のまわりの余白 [pt] */
export const BORDER = 2

/** 出力先の指定。プレビューは dvisvgm で SVG にするので、文書の指定は使わない */
const DRIVER = /^(?:dvipdfmx?|dvips|dvisvgm|xdvi|dviout|pdftex|xetex|luatex)$/
/** 図には要らず、1 ページだけの文書では邪魔になるクラスのオプション */
const PAGE_OPTION = /^(?:twocolumn|landscape|titlepage|tate|papersize|tikz|crop|multi(?:=.*)?|border(?:=.*)?|class(?:=.*)?|preview)$/
/** 紙の大きさを変えるものと、図に要らないもの */
const UNUSED_PACKAGE = new Set(['geometry', 'standalone', 'subfiles', 'docmute', 'showkeys', 'showlabels', 'bookmark', 'pdfpages'])

/** pgf に dvisvgm 用の命令を出させる。読み込む前に決めておく必要がある */
const BEFORE = '\\def\\pgfsysdriver{pgfsys-dvisvgm.def}'

/**
 * 座標を調べてログに書き出す命令。
 * 図の範囲は、scale などの影響を受けないよう変換を戻してから求める。座標系は、(0,0) (1,0) (0,1) と 1cm 進んだ点で表す
 */
const AFTER = String.raw`\makeatletter
\@ifundefined{ver@graphics.sty}{}{\input{dvisvgm.def}}
\providecommand\geometry[1]{}
\def\TeXturePoint#1#2{{#2\typeout{TEXTURE-#1:\the\pgf@x,\the\pgf@y}}}
\def\TeXtureFrame#1{%
\TeXturePoint{FRAME:#1:O}{\pgfpointtransformed{\pgfpointxy{0}{0}}}%
\TeXturePoint{FRAME:#1:X}{\pgfpointtransformed{\pgfpointxy{1}{0}}}%
\TeXturePoint{FRAME:#1:Y}{\pgfpointtransformed{\pgfpointxy{0}{1}}}%
\TeXturePoint{FRAME:#1:CX}{\pgfpointtransformed{\pgfqpoint{1cm}{0pt}}}%
\TeXturePoint{FRAME:#1:CY}{\pgfpointtransformed{\pgfqpoint{0pt}{1cm}}}}
\def\TeXtureBBox{{\pgftransformreset
\TeXturePoint{BBOX-SW}{\pgfpointanchor{current bounding box}{south west}}%
\TeXturePoint{BBOX-NE}{\pgfpointanchor{current bounding box}{north east}}}}
\makeatother`

/** カンマ区切りを分ける。{ } の中のカンマでは分けない */
export function splitOptions(text: string): string[] {
  const items: string[] = []
  let depth = 0
  let from = 0
  for (let i = 0; i <= text.length; i++) {
    const c = text[i]
    if (c === '{') depth++
    else if (c === '}') depth--
    else if (c === undefined || (c === ',' && depth === 0)) {
      const item = text.slice(from, i).trim()
      if (item) items.push(item)
      from = i + 1
    }
  }
  return items
}

const list = (items: string[]) => (items.length > 0 ? `[${items.join(',')}]` : '')

function documentClass(options: string[], name: string): string {
  const kept = options.filter((o) => !DRIVER.test(o) && !PAGE_OPTION.test(o))
  // standalone で書かれた図だけのファイルは、そのまま読み込むクラスも引き継ぐ
  const inner = name === 'standalone' ? options.filter((o) => /^class=/.test(o)) : [`class=${name}`]
  return `\\documentclass${list([...kept, `border=${BORDER}pt`, ...inner])}{standalone}`
}

/** `\documentclass` や `\usepackage` の引数。`at` は命令の後ろの位置 */
function classArguments(masked: string, at: number) {
  const options = readGroup(masked, skipSpace(masked, at), '[')
  const names = readGroup(masked, skipSpace(masked, options?.end ?? at), '{')
  return names && { options: splitOptions(options?.text ?? ''), names: names.text, end: names.end }
}

/**
 * ルートファイルの中身から、プレビュー用のプリアンブルを作る。`root` が null なら TikZ だけを読み込む。
 * `manual` は設定で指定されたプリアンブル（空でなければ、文書のものの代わりに使う）
 */
export function buildPreamble(root: string | null, manual = ''): string {
  const masked = root === null ? '' : maskSource(root)
  const begin = /\\begin\s*\{document\}/.exec(masked)
  const end = begin?.index ?? masked.length
  /** 元の文字列の範囲と、置き換える文字列 */
  const edits: { from: number; to: number; text: string }[] = []
  let classLine = documentClass([], 'article')
  let classEnd = 0

  for (const m of masked.slice(0, end).matchAll(/\\(documentclass|usepackage|RequirePackage|tikzexternalize|geometry)(?![A-Za-z@])/g)) {
    const at = m.index + m[0].length
    if (m[1] === 'tikzexternalize' || m[1] === 'geometry') {
      const options = readGroup(masked, skipSpace(masked, at), '[')
      const group = m[1] === 'geometry' ? readGroup(masked, skipSpace(masked, at), '{') : null
      edits.push({ from: m.index, to: group?.end ?? options?.end ?? at, text: '' })
      continue
    }
    const args = classArguments(masked, at)
    if (!args) continue
    if (m[1] === 'documentclass') {
      classLine = documentClass(args.options, args.names.trim())
      classEnd = args.end
      edits.push({ from: m.index, to: args.end, text: classLine })
      continue
    }
    const names = splitOptions(args.names)
    const kept = names.filter((n) => !UNUSED_PACKAGE.has(n))
    const options = args.options.filter((o) => !DRIVER.test(o))
    if (kept.length === names.length && options.length === args.options.length) continue
    const text = kept.length > 0 ? `\\${m[1]}${list(options)}{${kept.join(',')}}` : ''
    edits.push({ from: m.index, to: args.end, text })
  }

  if (manual.trim() || root === null || classEnd === 0) {
    return [BEFORE, classLine, manual.trim() || '\\usepackage{tikz}', AFTER].join('\n')
  }
  let text = ''
  let done = 0
  for (const edit of edits) {
    text += root.slice(done, edit.from) + edit.text
    done = edit.to
  }
  return [BEFORE, text + root.slice(done, end), AFTER].join('\n')
}

/** 本文で使われる、図に関わる定義。値は、続く引数の数 */
const DEFINITIONS: Record<string, number> = {
  tikzset: 1,
  pgfplotsset: 1,
  ctikzset: 1,
  sisetup: 1,
  usetikzlibrary: 1,
  usepgfplotslibrary: 1,
  definecolor: 3,
  colorlet: 2,
  pgfmathsetmacro: 2,
  pgfmathsetlengthmacro: 2,
  pgfmathtruncatemacro: 2,
  newlength: 1,
  setlength: 2,
}
const DEFINING = new RegExp(
  `\\\\(${Object.keys(DEFINITIONS).join('|')}|newcommand|renewcommand|providecommand|DeclareMathOperator|tikzstyle|def)(?![A-Za-z@])\\*?`,
  'g',
)

/**
 * 図より前の本文にある定義（\tikzset など）を取り出す。`skip` は中を見ない範囲（ほかの図）。
 * 別々の図のために同じ名前を \newcommand していても、ぶつからない形にする
 */
export function bodyDefinitions(text: string, masked: string, from: number, to: number, skip: { from: number; to: number }[]): string[] {
  const found: string[] = []
  let done = from
  for (const m of masked.slice(0, to).matchAll(DEFINING)) {
    if (m.index < done || skip.some((s) => s.from <= m.index && m.index < s.to)) continue
    let at = m.index + m[0].length
    /** 次の引数（{...} か \name）を読む。無ければ null */
    const argument = (): string | null => {
      const start = skipSpace(masked, at)
      const end = readGroup(masked, start, '{')?.end ?? start + (/^\\(?:[A-Za-z@]+|.)/.exec(masked.slice(start, start + 100))?.[0].length ?? 0)
      if (end === start) return null
      at = end
      return text.slice(start, end)
    }
    const option = () => {
      const group = readGroup(masked, skipSpace(masked, at), '[')
      if (group) at = group.end
      return group ? text.slice(group.from - 1, group.end) : ''
    }
    const name = m[1]
    let result: string | null = null
    if (name in DEFINITIONS) {
      const args = Array.from({ length: DEFINITIONS[name] }, argument)
      if (args.every((a) => a !== null)) {
        result = `\\${name}${args.join('')}`
        if (name === 'newlength') result = `\\ifdefined${args[0]!.replace(/[{}]/g, '')}\\else${result}\\fi`
      }
    } else if (name === 'tikzstyle') {
      const target = argument()
      const equals = /^\s*\+?=\s*/.exec(masked.slice(at, at + 20))?.[0]
      if (target && equals) {
        at += equals.length
        result = `\\tikzstyle${target}${equals.trim()}${option()}`
      }
    } else if (name === 'def') {
      const head = /^\s*\\[A-Za-z@]+[^{}\n]*(?=\{)/.exec(masked.slice(at, at + 200))?.[0]
      if (head) {
        at += head.length
        const body = argument()
        if (body) result = `\\def${head}${body}`
      }
    } else {
      const command = argument()?.replace(/[{}\s]/g, '')
      const args = option() + option()
      const body = argument()
      if (command && body) {
        result =
          name === 'DeclareMathOperator'
            ? `\\providecommand{${command}}{}\\renewcommand{${command}}{\\operatorname{${body.slice(1, -1)}}}`
            : `\\providecommand{${command}}{}\\renewcommand{${command}}${args}${body}`
      }
    }
    if (result === null) continue
    found.push(result)
    done = at
  }
  return found
}

/** 図の各座標系の終わりに、位置を書き出す命令を差し込む。行は増やさない */
export function instrument(text: string, picture: Picture): string {
  const marks = picture.scopes
    .map((scope, id) => ({ at: scope.to, text: `\\TeXtureFrame{${id}}${id === 0 ? '\\TeXtureBBox' : ''}` }))
    .sort((a, b) => a.at - b.at)
  let out = ''
  let done = picture.from
  for (const mark of marks) {
    out += text.slice(done, mark.at) + mark.text
    done = mark.at
  }
  return out + text.slice(done, picture.to)
}
