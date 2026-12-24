// 全角スペースと行末空白の可視化（SPEC.md §4.8）。設定の show_whitespace で切り替える。

import type { Extension } from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  highlightTrailingWhitespace,
  MatchDecorator,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view'

const fullWidthSpaceMatcher = new MatchDecorator({
  regexp: /　+/g,
  decoration: Decoration.mark({ class: 'cm-fullWidthSpace', attributes: { title: '全角スペース' } }),
})

const fullWidthSpaces = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) {
      this.decorations = fullWidthSpaceMatcher.createDeco(view)
    }
    update(update: ViewUpdate) {
      this.decorations = fullWidthSpaceMatcher.updateDeco(update, this.decorations)
    }
  },
  { decorations: (v) => v.decorations },
)

const whitespaceTheme = EditorView.theme({
  '.cm-fullWidthSpace': {
    outline: '1px dashed var(--space-line)',
    outlineOffset: '-2px',
  },
  '.cm-trailingSpace': {
    backgroundColor: 'var(--space-trailing)',
  },
})

export function whitespaceVisibility(): Extension {
  return [fullWidthSpaces, highlightTrailingWhitespace(), whitespaceTheme]
}
