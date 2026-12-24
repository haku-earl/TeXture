// アウトラインの状態。文書を読み直したときと、編集が止まったときに作り直す。

import { SvelteSet } from 'svelte/reactivity'
import type { Doc, Workspace } from '../workspace.svelte'
import { currentHeading, Outliner, type OutlineItem, visibleItems } from './outline'

const SHOW_LABELS_KEY = 'texture.outlineLabels'
/** 編集が止まってから作り直すまでの時間 [ms] */
const EDIT_DELAY = 400

export class OutlineController {
  items = $state.raw<OutlineItem[]>([])
  showLabels = $state(localStorage.getItem(SHOW_LABELS_KEY) !== 'false')
  readonly collapsed = new SvelteSet<string>()
  #cursorLine = $state(1)

  readonly visible = $derived.by(() => visibleItems(this.items, this.collapsed, this.showLabels))
  readonly current = $derived.by(() => currentHeading(this.items, this.#ws.activePath, this.#cursorLine))

  #ws: Workspace
  #outliner = new Outliner()
  #timer: ReturnType<typeof setTimeout> | undefined

  constructor(ws: Workspace) {
    this.#ws = ws
    ws.completion.onRefresh(() => this.#rebuild())
  }

  handleCursor(doc: Doc) {
    if (doc === this.#ws.active) this.#cursorLine = doc.cursorLine
  }

  /** 編集されたとき */
  handleEdit(doc: Doc) {
    clearTimeout(this.#timer)
    this.#timer = setTimeout(() => {
      if (doc !== this.#ws.active) return
      this.#ws.completion.sync(doc.path, doc.current.doc.toString())
      this.#rebuild()
    }, EDIT_DELAY)
  }

  toggle(item: OutlineItem) {
    if (!this.collapsed.delete(item.key)) this.collapsed.add(item.key)
  }

  setShowLabels(show: boolean) {
    this.showLabels = show
    localStorage.setItem(SHOW_LABELS_KEY, String(show))
  }

  open(item: OutlineItem) {
    return this.#ws.reveal(item.path, item.line)
  }

  /** 別のフォルダを開いたとき */
  clear() {
    clearTimeout(this.#timer)
    this.items = []
    this.collapsed.clear()
  }

  #rebuild() {
    const { sources, data } = this.#ws.completion
    this.items = this.#outliner.build(sources, data.labels, this.#ws.activePath)
  }
}
