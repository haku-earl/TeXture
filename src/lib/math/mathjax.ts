// MathJax で数式を SVG にする（SPEC.md §4.5）。画面の部品を使わないので、Web Worker とテストのどちらでも動く。

import { liteAdaptor } from '@mathjax/src/js/adaptors/liteAdaptor.js'
import type { MathDocument } from '@mathjax/src/js/core/MathDocument.js'
import { STATE } from '@mathjax/src/js/core/MathItem.js'
import { RegisterHTMLHandler } from '@mathjax/src/js/handlers/html.js'
import { TeX } from '@mathjax/src/js/input/tex.js'
import '@mathjax/src/js/input/tex/ams/AmsConfiguration.js'
import '@mathjax/src/js/input/tex/amscd/AmsCdConfiguration.js'
import '@mathjax/src/js/input/tex/base/BaseConfiguration.js'
import '@mathjax/src/js/input/tex/boldsymbol/BoldsymbolConfiguration.js'
import '@mathjax/src/js/input/tex/braket/BraketConfiguration.js'
import '@mathjax/src/js/input/tex/cancel/CancelConfiguration.js'
import '@mathjax/src/js/input/tex/cases/CasesConfiguration.js'
import '@mathjax/src/js/input/tex/centernot/CenternotConfiguration.js'
import '@mathjax/src/js/input/tex/color/ColorConfiguration.js'
import '@mathjax/src/js/input/tex/empheq/EmpheqConfiguration.js'
import '@mathjax/src/js/input/tex/extpfeil/ExtpfeilConfiguration.js'
import '@mathjax/src/js/input/tex/gensymb/GensymbConfiguration.js'
import '@mathjax/src/js/input/tex/mathtools/MathtoolsConfiguration.js'
import '@mathjax/src/js/input/tex/mhchem/MhchemConfiguration.js'
import '@mathjax/src/js/input/tex/newcommand/NewcommandConfiguration.js'
import '@mathjax/src/js/input/tex/physics/PhysicsConfiguration.js'
import '@mathjax/src/js/input/tex/textcomp/TextcompConfiguration.js'
import '@mathjax/src/js/input/tex/textmacros/TextMacrosConfiguration.js'
import '@mathjax/src/js/input/tex/units/UnitsConfiguration.js'
import '@mathjax/src/js/input/tex/upgreek/UpgreekConfiguration.js'
import { mathjax } from '@mathjax/src/js/mathjax.js'
import { SVG } from '@mathjax/src/js/output/svg.js'
import { MathJaxNewcmFont } from '@mathjax/mathjax-newcm-font/js/svg.js'

/** 文書の自作の命令など */
export interface MathContext {
  /** `\newcommand{...}{...}` などの定義（書かれている順） */
  macros: string[]
  /** physics パッケージを使っている（\div などの意味が変わるので、使う文書でだけ読み込む） */
  physics: boolean
}

export type MathResult =
  | { kind: 'ok'; html: string }
  /** MathJax に無い命令・環境 */
  | { kind: 'unsupported'; name: string }
  /** 括弧の対応など。入力の途中でよく起こる */
  | { kind: 'syntax'; message: string }

const PACKAGES = [
  'base',
  'ams',
  'amscd',
  'boldsymbol',
  'braket',
  'cancel',
  'cases',
  'centernot',
  'color',
  'empheq',
  'extpfeil',
  'gensymb',
  'mathtools',
  'mhchem',
  'newcommand',
  'textcomp',
  'textmacros',
  'units',
  'upgreek',
]

/** MathJax に無い、よく使われるパッケージの命令 */
const COMMON_MACROS = [
  '\\newcommand{\\bm}[1]{\\boldsymbol{#1}}',
  '\\newcommand{\\mathbbm}[1]{\\mathbb{#1}}',
  '\\newcommand{\\mathds}[1]{\\mathbb{#1}}',
  '\\newcommand{\\ensuremath}[1]{#1}',
  '\\newcommand{\\xspace}{}',
  '\\newcommand{\\intertext}[1]{\\mathrlap{\\text{#1}}\\\\}',
]

const FONT = '/node_modules/@mathjax/mathjax-newcm-font/mjs/svg/dynamic/'
// 使う字形だけを後から読む。数式で使わない文字（キリル文字・点字など）はアプリに入れない
const glyphs = import.meta.glob([
  '/node_modules/@mathjax/mathjax-newcm-font/mjs/svg/dynamic/*.js',
  '!**/{arabic,braille,braille-d,cherokee,cyrillic,cyrillic-ss,devanagari,hebrew,phonetics,phonetics-ss}.js',
])
mathjax.asyncLoad = (name: string) => {
  const load = glyphs[FONT + name.split('/').pop()]
  return load ? load() : Promise.reject(new Error(`字形がありません: ${name}`))
}

const adaptor = liteAdaptor()
RegisterHTMLHandler(adaptor)

/** MathJax が知らない書き方を、同じ意味のものに直す */
function rewrite(tex: string): string {
  // ラベルは表示されない。番号を付けない設定では、1 つの環境に 2 つ以上あるとエラーになる
  const unlabeled = tex.replace(/\\label\s*(?:\[[^\]]*\])?\s*\{[^{}]*\}/g, '')
  // \mbox{\boldmath $x$} と \mbox{\boldmath{$x$}} → \boldsymbol{x}
  return unlabeled.replace(
    /\\(?:mbox|hbox|text)\s*\{\s*\\boldmath\s*(?:\$([^$]*)\$|\{\s*\$([^$]*)\$\s*\})\s*\}/g,
    (_, plain, braced) => `\\boldsymbol{${plain ?? braced}}`,
  )
}

const SYNTAX_MESSAGES: Record<string, string> = {
  MissingCloseBrace: '{ に対応する } がありません',
  ExtraOpenMissingClose: '{ に対応する } がありません',
  ExtraCloseMissingOpen: '} に対応する { がありません',
  MissingArgFor: '命令の引数が足りません',
  ExtraLeftMissingRight: '\\left に対応する \\right がありません',
  MissingLeftExtraRight: '\\right に対応する \\left がありません',
  EnvMissingEnd: '環境が閉じられていません',
  EnvBadEnd: '\\begin と \\end の環境名が合っていません',
  DoubleSubscripts: '下付きが 2 つ続いています',
  DoubleExponent: '上付きが 2 つ続いています',
}

function failure(error: unknown): MathResult {
  const { id = '', message = '' } = (error ?? {}) as { id?: string; message?: string }
  if (id === 'UndefinedControlSequence') return { kind: 'unsupported', name: /\\[\s\S]*$/.exec(message)?.[0] ?? message }
  if (id === 'UnknownEnv') return { kind: 'unsupported', name: `\\begin{${/'(.*)'/.exec(message)?.[1] ?? ''}}` }
  return { kind: 'syntax', message: SYNTAX_MESSAGES[id] ?? '式が途中か、読み取れない書き方です' }
}

/** 定義されている名前（`\newcommand{\R}` → `R`） */
const definedName = (macro: string) => /^\\[A-Za-z]+\*?\s*\{?\s*\\([A-Za-z]+|.)/.exec(macro)?.[1]

type Document = MathDocument<unknown, unknown, unknown>

function createDocument({ macros, physics }: MathContext): Document {
  const document: Document = mathjax.document('', {
    InputJax: new TeX({
      packages: physics ? [...PACKAGES, 'physics'] : PACKAGES,
      formatError: (_: unknown, error: Error) => {
        throw error
      },
    }),
    OutputJax: new SVG({ fontData: MathJaxNewcmFont, fontCache: 'none', linebreaks: { inline: false } }),
  })
  const names = new Set<string | undefined>()
  for (const macro of [...COMMON_MACROS, ...macros]) {
    const name = definedName(macro)
    // \providecommand は、まだ定義されていないときだけ
    if (macro.startsWith('\\providecommand') && names.has(name)) continue
    try {
      document.convert(rewrite(macro.replace(/^\\providecommand/, '\\newcommand')), { end: STATE.COMPILED })
      names.add(name)
    } catch {
      // 読めない定義は飛ばす。式で使われていたら「プレビュー不可」になる
    }
  }
  return document
}

let current: { key: string; document: Document } | null = null

export async function renderMath(tex: string, display: boolean, context: MathContext): Promise<MathResult> {
  const key = JSON.stringify(context)
  if (current?.key !== key) current = { key, document: createDocument(context) }
  try {
    const node = await current.document.convertPromise(rewrite(tex), { display })
    return { kind: 'ok', html: adaptor.innerHTML(node as Parameters<typeof adaptor.innerHTML>[0]) }
  } catch (error) {
    return failure(error)
  }
}
