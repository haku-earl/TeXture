// 全角スペースと行末空白の可視化（SPEC.md §4.8）。設定での切替は config 導入時に追加する。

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
    outline: '1px dashed rgba(224, 175, 104, 0.6)',
    outlineOffset: '-2px',
  },
  '.cm-trailingSpace': {
    backgroundColor: 'rgba(247, 118, 142, 0.25)',
  },
})

export function whitespaceVisibility(): Extension {
  return [fullWidthSpaces, highlightTrailingWhitespace(), whitespaceTheme]
}
