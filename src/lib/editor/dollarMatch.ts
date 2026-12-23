// `$` / `$$` の対応表示（SPEC.md §4.8）。
// 対応付けは TeX と同じく段落（空行）単位で行う。コメントとエスケープ（\$）は無視する。

import { type EditorState, type Extension, RangeSetBuilder } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'

export interface MathDelimiter {
  from: number
  to: number
  display: boolean
}

export interface DollarPair {
  open: MathDelimiter
  /** 閉じが見つからなければ null */
  close: MathDelimiter | null
}

/** 空白だけの行か（i は行頭の位置） */
function isBlankLineAt(text: string, i: number): boolean {
  let j = i
  while (j < text.length && (text[j] === ' ' || text[j] === '\t' || text[j] === '\r')) j++
  return j >= text.length || text[j] === '\n'
}

/**
 * テキスト中の `$`・`$$` を対応付ける。位置は `offset` を足した値で返す。
 * - `\$` や `\\` などのエスケープ、`%` 以降のコメントは無視する
 * - 空行（段落の区切り）で未対応の開きは打ち切る
 * - インライン数式中の `$$` は「閉じ + 開き」として扱う（TeX の挙動と同じ）
 */
export function scanDollars(text: string, offset = 0): DollarPair[] {
  const pairs: DollarPair[] = []
  let open: MathDelimiter | null = null
  let i = 0

  const delimiter = (from: number, length: number): MathDelimiter => ({
    from: from + offset,
    to: from + length + offset,
    display: length === 2,
  })

  while (i < text.length) {
    const ch = text[i]
    if (ch === '\\') {
      i += 2
    } else if (ch === '%') {
      const newline = text.indexOf('\n', i)
      i = newline < 0 ? text.length : newline
    } else if (ch === '\n') {
      if (open && isBlankLineAt(text, i + 1)) {
        pairs.push({ open, close: null })
        open = null
      }
      i++
    } else if (ch === '$') {
      const double = text[i + 1] === '$'
      if (!open) {
        open = delimiter(i, double ? 2 : 1)
        i += double ? 2 : 1
      } else if (open.display) {
        if (double) {
          pairs.push({ open, close: delimiter(i, 2) })
          open = null
          i += 2
        } else {
          // ディスプレイ数式中の単独の $ は TeX ではエラー。対応付けには使わない
          i++
        }
      } else {
        pairs.push({ open, close: delimiter(i, 1) })
        open = null
        i++
      }
    } else {
      i++
    }
  }
  if (open) pairs.push({ open, close: null })
  return pairs
}

/** カーソル位置 `pos` に接している区切りを含む組を探す */
export function findPairAt(pairs: DollarPair[], pos: number): DollarPair | null {
  const touches = (d: MathDelimiter | null) => d !== null && d.from <= pos && pos <= d.to
  return pairs.find((p) => touches(p.open) || touches(p.close)) ?? null
}

/** 対応付けを調べる範囲の上限（行数）。巨大な段落で重くならないようにする */
const MAX_SCAN_LINES = 500

/** pos を含む段落（空行で区切られた範囲）を返す */
export function paragraphAround(state: EditorState, pos: number): { from: number; to: number } {
  const doc = state.doc
  const line = doc.lineAt(pos)
  let first = line.number
  let last = line.number
  while (first > 1 && line.number - first < MAX_SCAN_LINES && doc.line(first - 1).text.trim() !== '') first--
  while (last < doc.lines && last - line.number < MAX_SCAN_LINES && doc.line(last + 1).text.trim() !== '') last++
  return { from: doc.line(first).from, to: doc.line(last).to }
}

const matchMark = Decoration.mark({ class: 'cm-matchingBracket' })
const unmatchedMark = Decoration.mark({ class: 'cm-nonmatchingBracket' })

function buildDecorations(state: EditorState): DecorationSet {
  const selection = state.selection.main
  if (!selection.empty) return Decoration.none
  const pos = selection.head
  const paragraph = paragraphAround(state, pos)
  const text = state.doc.sliceString(paragraph.from, paragraph.to)
  const pair = findPairAt(scanDollars(text, paragraph.from), pos)
  if (!pair) return Decoration.none

  const builder = new RangeSetBuilder<Decoration>()
  if (pair.close) {
    builder.add(pair.open.from, pair.open.to, matchMark)
    builder.add(pair.close.from, pair.close.to, matchMark)
  } else {
    builder.add(pair.open.from, pair.open.to, unmatchedMark)
  }
  return builder.finish()
}

/** カーソルが `$` に接しているとき、対応する `$` を強調する */
export function dollarMatching(): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet
      constructor(view: EditorView) {
        this.decorations = buildDecorations(view.state)
      }
      update(update: ViewUpdate) {
        if (update.view.composing) {
          // IME 変換中は装飾を作り直さない（変換中の文字の近くを触ると入力が乱れることがある）
          this.decorations = this.decorations.map(update.changes)
        } else if (update.docChanged || update.selectionSet) {
          this.decorations = buildDecorations(update.state)
        }
      }
    },
    { decorations: (v) => v.decorations },
  )
}
