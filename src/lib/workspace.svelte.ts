// 開いているフォルダとファイルの状態（SPEC.md §4.1）。

import { EditorState, Text, Transaction, type TransactionSpec } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { ask, message, open } from '@tauri-apps/plugin-dialog'
import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import { CompletionProject } from './editor/completion/project'
import type { MathPreviewOptions } from './editor/mathPreview'
import { renderInWorker } from './math/renderer'
import { problemPosition, showProblems } from './editor/diagnostics'
import { changeAppearance, createEditorState, DEFAULT_EDITOR_OPTIONS, type EditorOptions } from './editor/setup'
import { minimalReplace } from './editor/textDiff'
import { decideExternalChange } from './externalChange'
import * as ipc from './ipc'
import { basename, dirname, isEditable, pathKey } from './paths'

const LAST_FOLDER_KEY = 'texture.lastFolder'
/** 外部変更の通知をまとめる待ち時間 [ms]（保存時に複数のイベントが来るため） */
const CHANGE_DEBOUNCE = 150
/** 自動保存: 入力が止まってから保存するまでの時間 [ms] */
const AUTO_SAVE_DELAY = 1000

const APP_TITLE = 'TeXture'

function textOf(text: string): Text {
  return Text.of(text.split('\n'))
}

async function showError(error: unknown) {
  await message(String(error), { title: APP_TITLE, kind: 'error' })
}

/** 未保存のファイルがあるときの確認。保存する / 保存しない / キャンセル */
export async function confirmUnsaved(names: string[]): Promise<'save' | 'discard' | 'cancel'> {
  const list = names.map((n) => `・${n}`).join('\n')
  const save = '保存する'
  const discard = '保存しない'
  const result = await message(`次のファイルに未保存の変更があります。保存しますか？\n\n${list}`, {
    title: APP_TITLE,
    kind: 'warning',
    buttons: { yes: save, no: discard, cancel: 'キャンセル' },
  })
  if (result === save || result === 'Yes') return 'save'
  if (result === discard || result === 'No') return 'discard'
  return 'cancel'
}

export interface DocHooks {
  onChange?: (doc: Doc) => void
  onCursorLine?: (doc: Doc) => void
  onUpdate?: (doc: Doc, edited: boolean) => void
}

/** エディタで開いているファイル1つ */
export class Doc {
  readonly path: string
  readonly name: string
  /** 未保存の変更があるか */
  dirty = $state(false)
  /** ディスク上から消えているか */
  missing = $state(false)

  eol: ipc.Eol
  bom: boolean
  /** 最後に保存（または読み込み）した内容 */
  savedDoc: Text
  /** 保存中の内容。監視イベントが保存完了より先に届いたときの判定に使う */
  savingText: string | null = null
  /** 表示していないときの状態。表示中は view.state が最新 */
  state: EditorState
  /** 表示中ならそのビュー */
  view: EditorView | null = null
  scrollTop = 0
  /** 波線を付けた問題の一覧（ファイルを問わず、ビルドの結果全体） */
  #problems: ipc.Problem[] = []
  /** 次に表示したときに画面の中央へ出す位置（表示していないときに reveal された） */
  pendingReveal: number | null = null

  /**
   * `hooks.onChange` は内容が変わるたびに（自動保存に使う）、
   * `hooks.onCursorLine` はカーソルのある行が変わるたびに（PDF の追従に使う）、
   * `hooks.onUpdate` は内容かカーソルが変わるたびに呼ばれる（TikZ プレビューに使う）
   */
  constructor(path: string, file: ipc.TextFile, options: EditorOptions = DEFAULT_EDITOR_OPTIONS, hooks: DocHooks = {}) {
    this.path = path
    this.name = basename(path)
    this.eol = file.eol
    this.bom = file.bom
    this.state = createEditorState(
      file.text,
      [
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            this.refreshDirty(update.state)
            hooks.onChange?.(this)
          }
          if (update.selectionSet || update.docChanged) {
            const line = (s: EditorState) => s.doc.lineAt(s.selection.main.head).number
            if (line(update.state) !== line(update.startState)) hooks.onCursorLine?.(this)
            hooks.onUpdate?.(this, update.docChanged)
          }
        }),
      ],
      options,
    )
    this.savedDoc = this.state.doc
  }

  /** カーソルのある行（1 から） */
  get cursorLine(): number {
    const state = this.current
    return state.doc.lineAt(state.selection.main.head).number
  }

  /**
   * 表示領域の上から `ratio`（0〜1）の高さにある行（1 から）と、その行のどこまで進んだか（0〜1。折り返した長い行のため）。
   * 表示していなければ null
   */
  positionAt(ratio: number): { line: number; fraction: number } | null {
    const view = this.view
    if (!view) return null
    const box = view.scrollDOM.getBoundingClientRect()
    const height = box.top + view.scrollDOM.clientHeight * ratio - view.documentTop
    const block = view.lineBlockAtHeight(height)
    const fraction = block.height > 0 ? (height - block.top) / block.height : 0
    return { line: view.state.doc.lineAt(block.from).number, fraction: Math.min(Math.max(0, fraction), 1) }
  }

  /** `line` 行目（1 から）の `column` 文字目（0 から）へカーソルを移し、画面の中央に出す */
  reveal(line: number, column = 0) {
    const doc = this.current.doc
    const target = doc.line(Math.min(Math.max(1, line), doc.lines))
    const pos = target.from + Math.min(Math.max(0, column), target.length)
    if (this.view) {
      this.view.dispatch({
        selection: { anchor: pos },
        effects: EditorView.scrollIntoView(pos, { y: 'center' }),
        userEvent: 'select.reveal',
      })
      this.view.focus()
    } else {
      this.state = this.state.update({ selection: { anchor: pos } }).state
      this.pendingReveal = pos
    }
  }

  /** ビルドの結果のうち、このファイルのものに波線を付ける。同じ結果なら何もしない（編集でずれた波線を戻さない） */
  showProblems(problems: ipc.Problem[]) {
    if (this.#problems === problems) return
    this.#problems = problems
    const key = pathKey(this.path)
    this.#apply(showProblems(this.current, problems.filter((p) => p.file !== null && pathKey(p.file) === key)))
  }

  /** 問題の場所へカーソルを移す */
  revealProblem(problem: ipc.Problem) {
    const position = problemPosition(this.current, problem)
    if (position === null) {
      if (problem.line !== null) this.reveal(problem.line)
      return
    }
    const line = this.current.doc.lineAt(position)
    this.reveal(line.number, position - line.from)
  }

  /** `at`（〜`to`）に `text` を書き、その中の `target` の行を見せる。戻り値はその行（1 から） */
  insert(at: number, text: string, target: string, to = at): number {
    this.#apply({ changes: { from: at, to, insert: text }, userEvent: 'input.package' })
    const from = at + text.indexOf(target)
    const line = this.current.doc.lineAt(from)
    this.reveal(line.number, from - line.from + target.length)
    return line.number
  }

  /** `from`〜`to` を選択して見せる */
  select(from: number, to: number) {
    this.#apply({ selection: { anchor: from, head: to }, userEvent: 'select.reveal' })
    if (this.view) {
      this.view.dispatch({ effects: EditorView.scrollIntoView(from, { y: 'center' }) })
      this.view.focus()
    } else {
      this.pendingReveal = from
    }
  }

  /** フォルダ全体の置換。1 回の Ctrl+Z でまとめて元に戻せる */
  replaceMatches(changes: { from: number; to: number; insert: string }[]) {
    if (changes.length > 0) this.#apply({ changes, userEvent: 'input.replace.all' })
  }

  /** 設定の変更を反映する */
  changeAppearance(options: EditorOptions) {
    this.#apply({ effects: changeAppearance(options) })
    this.view?.requestMeasure()
  }

  #apply(spec: TransactionSpec) {
    if (this.view) this.view.dispatch(spec)
    else this.state = this.state.update(spec).state
  }

  get current(): EditorState {
    return this.view?.state ?? this.state
  }

  refreshDirty(state: EditorState = this.current) {
    this.dirty = !state.doc.eq(this.savedDoc)
  }

  markSaved(doc: Text) {
    this.savedDoc = doc
    this.missing = false
    this.refreshDirty()
  }

  /** ディスクの内容で置き換える。変わった部分だけを置換し、元に戻す（Ctrl+Z）こともできる */
  replaceContent(text: string) {
    const change = minimalReplace(this.current.doc.toString(), text)
    if (change) {
      this.#apply({ changes: change, annotations: Transaction.userEvent.of('external') })
    }
    this.markSaved(this.current.doc)
  }
}

export class Workspace {
  /** 開いているフォルダ */
  root = $state<string | null>(null)
  docs = $state<Doc[]>([])
  activePath = $state<string | null>(null)
  active = $derived(this.docs.find((d) => d.path === this.activePath) ?? null)

  /** 読み込み済みのフォルダ → その直下の項目 */
  tree = new SvelteMap<string, ipc.DirEntry[]>()
  /** 展開しているフォルダ */
  expanded = new SvelteSet<string>()

  /** 補完のもとになる文書の情報 */
  readonly completion = new CompletionProject()
  readonly mathPreview: MathPreviewOptions = { mode: 'tooltip', render: renderInWorker }

  /** 保存できたときに呼ばれる（保存時ビルドに使う） */
  onSaved: ((doc: Doc) => void) | null = null
  /** カーソルのある行が変わったときに呼ばれる（PDF の追従に使う） */
  onCursorLine: ((doc: Doc) => void) | null = null
  /** 内容かカーソルが変わったときに呼ばれる（TikZ プレビューに使う） */
  onUpdate: ((doc: Doc, edited: boolean) => void) | null = null
  /** 設定ファイルの [editor]。`applyEditorOptions` で変える */
  editorOptions: EditorOptions & { autoSave: boolean } = { ...DEFAULT_EDITOR_OPTIONS, autoSave: false }

  #reloadTimers = new Map<string, ReturnType<typeof setTimeout>>()
  #reconcileTimers = new Map<string, ReturnType<typeof setTimeout>>()
  #autoSaveTimers = new Map<Doc, ReturnType<typeof setTimeout>>()
  /** 外部変更の確認ダイアログを出しているファイル */
  #prompting = new Set<string>()

  /** 設定を、開いているファイルとこれから開くファイルに反映する */
  applyEditorOptions(options: EditorOptions & { autoSave: boolean }) {
    this.editorOptions = options
    for (const doc of this.docs) doc.changeAppearance(options)
  }

  get rootName(): string {
    return this.root ? basename(this.root) : ''
  }

  hasDirty(): boolean {
    return this.docs.some((d) => d.dirty)
  }

  findDoc(path: string): Doc | undefined {
    const key = pathKey(path)
    return this.docs.find((d) => pathKey(d.path) === key)
  }

  // ---- フォルダ ----

  /** フォルダ選択ダイアログを出して開く */
  async chooseFolder() {
    const path = await open({ directory: true, title: 'フォルダを開く' })
    if (typeof path === 'string') await this.openFolder(path)
  }

  /** フォルダを開く。開いていたファイルは閉じる（未保存なら確認する）。成功したら true */
  async openFolder(path: string): Promise<boolean> {
    if (!(await this.confirmClose(this.docs))) return false
    try {
      const entries = await ipc.readDir(path)
      await ipc.watchFolder(path)
      this.docs = []
      this.activePath = null
      this.tree.clear()
      this.expanded.clear()
      this.tree.set(path, entries)
      this.root = path
      localStorage.setItem(LAST_FOLDER_KEY, path)
      return true
    } catch (e) {
      await showError(e)
      return false
    }
  }

  /** 前回開いていたフォルダを開き直す（無くなっていれば何もしない） */
  async restoreLastFolder() {
    const last = localStorage.getItem(LAST_FOLDER_KEY)
    if (!last) return
    try {
      await ipc.readDir(last)
    } catch {
      localStorage.removeItem(LAST_FOLDER_KEY)
      return
    }
    await this.openFolder(last)
  }

  async loadDir(path: string) {
    try {
      this.tree.set(path, await ipc.readDir(path))
    } catch {
      // 削除されたフォルダ
      this.tree.delete(path)
      this.expanded.delete(path)
    }
  }

  async toggleDir(path: string) {
    if (this.expanded.has(path)) {
      this.expanded.delete(path)
      return
    }
    if (!this.tree.has(path)) await this.loadDir(path)
    this.expanded.add(path)
  }

  /** 読み込み済みのフォルダをすべて読み直す */
  async refreshTree() {
    await Promise.all([...this.tree.keys()].map((dir) => this.loadDir(dir)))
  }

  // ---- ファイル ----

  /** `any` は、エディタで開ける種類でなくても開く（設定ファイル） */
  async openFile(path: string, any = false) {
    const existing = this.findDoc(path)
    if (existing) {
      this.activePath = existing.path
      return
    }
    if (!any && !isEditable(basename(path))) return
    // 補完と数式プレビューは TeX のファイルだけ
    const options = {
      ...this.editorOptions,
      mathPreview: this.mathPreview,
      completion: /\.(bib|toml)$|latexmkrc$/i.test(path) ? undefined : { project: this.completion, path },
    }
    try {
      const doc = new Doc(path, await ipc.readTextFile(path), options, {
        onChange: (d) => this.#scheduleAutoSave(d),
        onCursorLine: (d) => this.onCursorLine?.(d),
        onUpdate: (d, edited) => this.onUpdate?.(d, edited),
      })
      this.docs.push(doc)
      this.activePath = doc.path
    } catch (e) {
      await showError(e)
    }
  }

  /** ファイルを開き、`line` 行目（1 から）の `column` 文字目（0 から）を表示する（逆方向検索） */
  async reveal(path: string, line: number, column = 0) {
    await this.openFile(path)
    const doc = this.findDoc(path)
    if (doc && doc.path === this.activePath) doc.reveal(line, column)
  }

  /** 保存する。成功したら true */
  async save(doc: Doc | null = this.active): Promise<boolean> {
    if (!doc) return false
    const content = doc.current.doc
    const text = content.toString()
    doc.savingText = text
    try {
      await ipc.writeTextFile(doc.path, text, doc.eol, doc.bom)
      doc.markSaved(content)
      this.onSaved?.(doc)
      return true
    } catch (e) {
      await showError(e)
      return false
    } finally {
      doc.savingText = null
    }
  }

  /** 自動保存が有効なら、入力が止まってから保存する（IME で変換中のあいだは待つ） */
  #scheduleAutoSave(doc: Doc) {
    if (!this.editorOptions.autoSave) return
    clearTimeout(this.#autoSaveTimers.get(doc))
    this.#autoSaveTimers.set(
      doc,
      setTimeout(() => {
        this.#autoSaveTimers.delete(doc)
        if (!this.docs.includes(doc) || !doc.dirty) return
        if (doc.view?.composing) this.#scheduleAutoSave(doc)
        else this.save(doc)
      }, AUTO_SAVE_DELAY),
    )
  }

  async saveAll(docs: Doc[] = this.docs): Promise<boolean> {
    for (const doc of docs.filter((d) => d.dirty)) {
      if (!(await this.save(doc))) return false
    }
    return true
  }

  /** 未保存のファイルがあれば確認する。閉じてよければ true */
  async confirmClose(docs: Doc[]): Promise<boolean> {
    const dirty = docs.filter((d) => d.dirty)
    if (dirty.length === 0) return true
    const answer = await confirmUnsaved(dirty.map((d) => d.name))
    if (answer === 'cancel') return false
    if (answer === 'save') return this.saveAll(dirty)
    return true
  }

  async close(doc: Doc) {
    if (!(await this.confirmClose([doc]))) return
    const index = this.docs.indexOf(doc)
    if (index < 0) return
    this.docs.splice(index, 1)
    if (this.activePath === doc.path) {
      const next = this.docs[Math.min(index, this.docs.length - 1)]
      this.activePath = next?.path ?? null
    }
  }

  // ---- 外部での変更 ----

  handleFsChange(change: ipc.FsChange) {
    for (const path of change.paths) {
      if (change.kind !== 'modify') {
        // 作成・削除・名前変更 → 親フォルダの一覧を読み直す
        const parent = dirname(path)
        if (this.tree.has(parent)) this.#debounce(this.#reloadTimers, parent, () => this.loadDir(parent))
        if (change.kind === 'remove' && this.tree.has(path)) this.loadDir(path)
      }
      const doc = this.findDoc(path)
      if (doc) this.#debounce(this.#reconcileTimers, doc.path, () => this.reconcile(doc))
    }
  }

  #debounce(timers: Map<string, ReturnType<typeof setTimeout>>, key: string, run: () => void) {
    clearTimeout(timers.get(key))
    timers.set(
      key,
      setTimeout(() => {
        timers.delete(key)
        run()
      }, CHANGE_DEBOUNCE),
    )
  }

  /** ディスク上の内容とエディタの内容を突き合わせる */
  async reconcile(doc: Doc) {
    if (this.#prompting.has(doc.path) || !this.docs.includes(doc)) return
    let file: ipc.TextFile
    try {
      file = await ipc.readTextFile(doc.path)
    } catch {
      doc.missing = true
      return
    }
    doc.missing = false

    const action = decideExternalChange({
      disk: file.text,
      saved: doc.savedDoc.toString(),
      saving: doc.savingText,
      dirty: doc.dirty,
    })
    if (action === 'ignore') return
    if (action === 'reload') {
      doc.eol = file.eol
      doc.bom = file.bom
      doc.replaceContent(file.text)
      return
    }

    this.#prompting.add(doc.path)
    try {
      const reload = await ask(
        `「${doc.name}」が TeXture の外で変更されました。\nディスクの内容を読み込みますか？\n\n読み込むと、エディタ上の未保存の変更は失われます（Ctrl+Z で戻せます）。`,
        { title: APP_TITLE, kind: 'warning', okLabel: '読み込む', cancelLabel: '編集を続ける' },
      )
      // ダイアログを出している間にさらに変わっているかもしれないので読み直す
      const latest = await ipc.readTextFile(doc.path).catch(() => file)
      if (reload) {
        doc.eol = latest.eol
        doc.bom = latest.bom
        doc.replaceContent(latest.text)
      } else {
        // 編集を続ける: ディスクの内容を「保存済み」とみなし、未保存の状態を保つ
        doc.markSaved(textOf(latest.text))
      }
    } finally {
      this.#prompting.delete(doc.path)
    }
  }
}
