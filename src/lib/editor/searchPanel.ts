// エディタ内の検索・置換のパネル（SPEC.md §4.8）。
// CodeMirror 標準のパネルは、検索する文字の \n や \t を改行やタブと読むため、\nu や \textbf を探せない。
// 書いたとおりに探すように作り直し、件数も出す。

import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  openSearchPanel,
  replaceAll,
  replaceNext,
  search,
  SearchQuery,
  selectMatches,
  setSearchQuery,
} from '@codemirror/search'
import type { EditorState, Extension } from '@codemirror/state'
import { type Command, type EditorView, type Panel, runScopeHandlers, type ViewUpdate } from '@codemirror/view'

/** これを超える件数は数えない */
const COUNT_LIMIT = 5000

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  properties: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), properties)
  node.append(...children)
  return node
}

/** 一致の始まりの位置（`COUNT_LIMIT` + 1 件まで） */
export function matchPositions(state: EditorState, query: SearchQuery): number[] {
  const found: number[] = []
  if (!query.valid) return found
  const cursor = query.getCursor(state)
  for (let next = cursor.next(); !next.done && found.length <= COUNT_LIMIT; next = cursor.next()) {
    found.push(next.value.from)
  }
  return found
}

/** 「3 / 12 件」。選択している一致が無ければ「12 件」 */
export function countText(query: SearchQuery, positions: number[], selected: number): string {
  if (!query.search) return ''
  if (!query.valid) return '正規表現に誤りがあります'
  if (positions.length === 0) return '見つかりません'
  const total = positions.length > COUNT_LIMIT ? `${COUNT_LIMIT} 件以上` : `${positions.length} 件`
  const index = positions.indexOf(selected)
  return index < 0 ? total : `${index + 1} / ${total}`
}

class SearchPanel implements Panel {
  readonly dom: HTMLElement
  #view: EditorView
  #query: SearchQuery
  #positions: number[] = []
  #find = element('input', { className: 'cm-textfield', name: 'search', placeholder: '検索', spellcheck: false })
  #replace = element('input', { className: 'cm-textfield', name: 'replace', placeholder: '置換', spellcheck: false })
  #case = element('input', { type: 'checkbox', name: 'case' })
  #word = element('input', { type: 'checkbox', name: 'word' })
  #regexp = element('input', { type: 'checkbox', name: 're' })
  #count = element('span', { className: 'cm-search-count' })

  constructor(view: EditorView) {
    this.#view = view
    this.#query = getSearchQuery(view.state)
    // CodeMirror は、検索パネルを開くときにこの属性の欄へ移る
    this.#find.setAttribute('main-field', 'true')
    this.#find.setAttribute('aria-label', '検索')
    this.#replace.setAttribute('aria-label', '置換')
    this.#count.setAttribute('role', 'status')
    const button = (label: string, title: string, run: Command) =>
      element('button', { type: 'button', className: 'cm-button', title, onclick: () => run(view) }, label)
    this.dom = element(
      'div',
      { className: 'cm-search', onkeydown: (e) => this.#keydown(e) },
      element(
        'div',
        {},
        this.#find,
        button('前へ', '前へ (Shift+Enter)', findPrevious),
        button('次へ', '次へ (Enter)', findNext),
        button('すべて選択', '一致したところをすべて選び、まとめて編集する', selectMatches),
        element('label', {}, this.#case, '大文字と小文字を区別'),
        element('label', {}, this.#word, '単語単位'),
        element('label', {}, this.#regexp, '正規表現'),
        this.#count,
      ),
      element(
        'div',
        {},
        this.#replace,
        button('置換', '置換して次へ (Enter)', replaceNext),
        button('すべて置換', 'このファイルの一致をすべて置換する', replaceAll),
      ),
      element(
        'button',
        { type: 'button', name: 'close', title: '閉じる (Esc)', onclick: () => closeSearchPanel(view) },
        '×',
      ),
    )
    for (const input of [this.#find, this.#replace, this.#case, this.#word, this.#regexp]) {
      input.addEventListener('input', () => this.#commit())
    }
    this.#showQuery()
    this.#recount()
  }

  mount() {
    this.#find.select()
  }

  update(update: ViewUpdate) {
    const query = getSearchQuery(update.state)
    const changed = !query.eq(this.#query)
    if (changed) {
      this.#query = query
      this.#showQuery()
    }
    if (changed || update.docChanged) this.#recount()
    else if (update.selectionSet) this.#showCount()
  }

  #commit() {
    const query = new SearchQuery({
      search: this.#find.value,
      replace: this.#replace.value,
      caseSensitive: this.#case.checked,
      wholeWord: this.#word.checked,
      regexp: this.#regexp.checked,
      literal: true,
    })
    if (!query.eq(this.#query)) this.#view.dispatch({ effects: setSearchQuery.of(query) })
  }

  #showQuery() {
    // 入力中の欄に書き戻すと、日本語の変換が途中で確定してしまう
    if (this.#find.value !== this.#query.search) this.#find.value = this.#query.search
    if (this.#replace.value !== this.#query.replace) this.#replace.value = this.#query.replace
    this.#case.checked = this.#query.caseSensitive
    this.#word.checked = this.#query.wholeWord
    this.#regexp.checked = this.#query.regexp
  }

  #recount() {
    this.#positions = matchPositions(this.#view.state, this.#query)
    this.#showCount()
  }

  #showCount() {
    const { from, empty } = this.#view.state.selection.main
    this.#count.textContent = countText(this.#query, this.#positions, empty ? -1 : from)
    this.#count.classList.toggle('cm-search-none', this.#query.search !== '' && this.#positions.length === 0)
  }

  #keydown(e: KeyboardEvent) {
    if (e.isComposing) return
    if (runScopeHandlers(this.#view, e, 'search-panel')) {
      e.preventDefault()
    } else if (e.key === 'Enter' && e.target === this.#find) {
      e.preventDefault()
      ;(e.shiftKey ? findPrevious : findNext)(this.#view)
    } else if (e.key === 'Enter' && e.target === this.#replace) {
      e.preventDefault()
      replaceNext(this.#view)
    }
  }
}

/** Ctrl+H: 検索パネルを開き、探す文字がもうあれば置換の欄へ移る */
export const openReplacePanel: Command = (view) => {
  openSearchPanel(view)
  if (getSearchQuery(view.state).search) view.dom.querySelector<HTMLInputElement>('.cm-search [name=replace]')?.select()
  return true
}

export function searchPanel(): Extension {
  return search({ literal: true, createPanel: (view) => new SearchPanel(view) })
}
