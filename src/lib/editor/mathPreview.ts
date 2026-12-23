// 数式インラインプレビュー（SPEC.md §4.5）。カーソルのある数式を MathJax で描いて、式の下か行末に出す。

import { type Extension, StateEffect, StateField } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  type Rect,
  showTooltip,
  type Tooltip,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view'
import type { MathResult } from '../math/mathjax'
import type { RenderMath } from '../math/renderer'
import type { CompletionProject } from './completion/project'
import { mathAt } from './mathRange'

export type MathPreviewMode = 'tooltip' | 'inline' | 'off'

/** 全ファイルで共通のもの。`mode` は設定を読み直すと変わる */
export interface MathPreviewOptions {
  mode: MathPreviewMode
  render: RenderMath
}

export interface Preview {
  /** 数式の範囲 */
  from: number
  to: number
  mode: MathPreviewMode
  /** 描いた SVG */
  html: string | null
  /** 描けなかった理由 */
  note: string | null
}

const DELAY = 150

const setPreview = StateEffect.define<Preview | null>()

/**
 * 結果から表示する内容を決める。入力の途中で描けない間は、前の表示（`previous`）を薄く残す。
 * `before` はカーソルの前の文字列。`\fr` まで打ったところなら、まだ途中とみなす
 */
export function previewContent(result: MathResult, previous: string | null, before = ''): Pick<Preview, 'html' | 'note'> {
  switch (result.kind) {
    case 'ok':
      return { html: result.html, note: null }
    case 'unsupported':
      return { html: before.endsWith(result.name) ? previous : null, note: `プレビュー不可: ${result.name}` }
    case 'syntax':
      return { html: previous, note: `プレビュー不可: ${result.message}` }
  }
}

function fill(dom: HTMLElement, preview: Preview) {
  dom.classList.toggle('cm-mathPreview-stale', preview.html !== null && preview.note !== null)
  dom.replaceChildren()
  if (preview.html) {
    const math = document.createElement('div')
    math.className = 'cm-mathPreview-math'
    // MathJax が作った SVG（文書の文字は MathJax がエスケープしている）
    math.innerHTML = preview.html
    dom.append(math)
  }
  if (preview.note) {
    const note = document.createElement('div')
    note.className = 'cm-mathPreview-note'
    note.textContent = preview.note
    dom.append(note)
  }
}

class PreviewWidget extends WidgetType {
  constructor(readonly preview: Preview) {
    super()
  }

  eq(other: PreviewWidget) {
    return other.preview.html === this.preview.html && other.preview.note === this.preview.note
  }

  toDOM() {
    const dom = document.createElement('span')
    dom.className = 'cm-mathPreview cm-mathPreview-inline'
    fill(dom, this.preview)
    return dom
  }
}

/** ツールチップを出す基準: 式の左端の下。式の終わりが画面の外なら、カーソルの行の下 */
function anchor(view: EditorView, preview: Preview): Rect | null {
  const head = view.coordsAtPos(view.state.selection.main.head)
  if (!head) return null
  const start = view.coordsAtPos(preview.from) ?? head
  const end = view.coordsAtPos(preview.to)
  const endVisible = end && end.bottom <= view.scrollDOM.getBoundingClientRect().bottom
  return {
    left: Math.min(start.left, head.left),
    right: head.right,
    top: Math.min(start.top, head.top),
    bottom: endVisible ? end.bottom : head.bottom,
  }
}

function createTooltip(view: EditorView) {
  const dom = document.createElement('div')
  dom.className = 'cm-mathPreview'
  let shown = view.state.field(previewField)
  if (shown) fill(dom, shown)
  return {
    dom,
    getCoords: (pos: number): Rect => {
      const preview = view.state.field(previewField)
      return (preview && anchor(view, preview)) ?? view.coordsAtPos(pos) ?? { left: 0, right: 0, top: -1e4, bottom: -1e4 }
    },
    update(update: ViewUpdate) {
      const next = update.state.field(previewField)
      if (next && (next.html !== shown?.html || next.note !== shown?.note)) fill(dom, next)
      shown = next
    },
  }
}

export const previewField = StateField.define<Preview | null>({
  create: () => null,
  update(preview, tr) {
    for (const effect of tr.effects) if (effect.is(setPreview)) return effect.value
    if (!preview) return null
    if (tr.docChanged) {
      preview = { ...preview, from: tr.changes.mapPos(preview.from, 1), to: tr.changes.mapPos(preview.to, -1) }
    }
    // 式の外に出たらすぐ消す
    const { head } = tr.state.selection.main
    return preview.from < preview.to && preview.from <= head && head <= preview.to ? preview : null
  },
  provide: (field) => [
    // pos は画面内にあるかどうかの判定に使われるので、カーソルの位置にする。表示する場所は getCoords で決める
    showTooltip.compute([field, 'selection'], (state): Tooltip | null =>
      state.field(field)?.mode === 'tooltip' ? { pos: state.selection.main.head, create: createTooltip } : null,
    ),
    EditorView.decorations.compute([field], (state) => {
      const preview = state.field(field)
      if (preview?.mode !== 'inline') return Decoration.none
      const lineEnd = state.doc.lineAt(preview.to).to
      return Decoration.set(Decoration.widget({ widget: new PreviewWidget(preview), side: 1 }).range(lineEnd))
    }),
  ],
})

export function mathPreview(options: MathPreviewOptions, project: CompletionProject, path: string): Extension {
  const updater = ViewPlugin.fromClass(
    class {
      timer: ReturnType<typeof setTimeout> | undefined
      /** 入力やカーソルの移動のたびに増える。描いている間に変わったら、結果を捨てる */
      generation = 0
      /** 表示中の式と条件（同じなら描き直さない） */
      drawn: string | null = null
      unsubscribe: () => void

      constructor(readonly view: EditorView) {
        // 別のファイルの \newcommand を変えたとき
        this.unsubscribe = project.onRefresh(() => this.schedule())
        this.schedule()
      }

      update(update: ViewUpdate) {
        if (update.docChanged || update.selectionSet) this.schedule()
      }

      destroy() {
        this.generation++
        clearTimeout(this.timer)
        this.unsubscribe()
      }

      schedule() {
        this.generation++
        clearTimeout(this.timer)
        this.timer = setTimeout(() => this.draw(), DELAY)
      }

      show(preview: Preview | null) {
        if (preview || this.view.state.field(previewField)) this.view.dispatch({ effects: setPreview.of(preview) })
      }

      async draw() {
        const { view } = this
        // 変換中に画面を変えると、入力が乱れることがある
        if (view.composing) return this.schedule()
        const { mode } = options
        const range = mode === 'off' ? null : mathAt(view.state, view.state.selection.main.head)
        if (!range) return this.show(null)

        // 保存していない \newcommand も使えるように
        project.sync(path, view.state.doc.toString())
        const { macros, physics } = project.data
        const key = JSON.stringify([mode, range.display, range.tex, physics, macros])
        const before = view.state.field(previewField)
        const same = before?.from === range.from
        if (same && this.drawn === key) return

        const generation = this.generation
        const result = await options.render(range.tex, range.display, { macros, physics })
        if (generation !== this.generation) return
        this.drawn = key
        const { head } = view.state.selection.main
        const content = previewContent(result, same ? before.html : null, view.state.sliceDoc(range.from, head))
        this.show({ from: range.from, to: range.to, mode, ...content })
      }
    },
  )
  return [previewField, updater]
}
