// フォルダ全体の検索と置換（SPEC.md §4.8）。
// 開いているファイルはエディタの今の内容を対象にし、置換もエディタの上で行う（保存するまでファイルは変わらない）。
// 開いていないファイルは直接書き換えるので、確認を取り、直前の 1 回は元に戻せるようにする。

import { ask } from '@tauri-apps/plugin-dialog'
import * as ipc from '../ipc'
import { basename, pathKey, relativeTo } from '../paths'
import type { Workspace } from '../workspace.svelte'
import { applyChanges, findAll, type Match, type Query, replacements, toRegExp } from './find'

const TYPE_DELAY = 250
const EDIT_DELAY = 800
/** 一覧に出す数 */
const SHOWN = 1000

export interface FileResult {
  path: string
  /** フォルダからの相対パス */
  name: string
  count: number
  matches: Match[]
}

interface Written {
  path: string
  before: ipc.TextFile
  after: string
}

export class SearchController {
  query = $state<Query>({ text: '', caseSensitive: false, wholeWord: false, regexp: false })
  replacement = $state('')
  results = $state.raw<FileResult[]>([])
  total = $state(0)
  /** 文字コードなどのために探せなかったファイル */
  skipped = $state.raw<string[]>([])
  error = $state<string | null>(null)
  /** 直前の置換の結果 */
  notice = $state<string | null>(null)
  /** 元に戻せる、直前に書き換えたファイル */
  written = $state.raw<Written[]>([])
  busy = $state(false)
  searching = $state(false)
  /** 増えるたびに、検索の欄へ移る */
  focusRequests = $state(0)

  readonly shown = $derived(this.results.reduce((n, r) => n + r.matches.length, 0))

  #ws: Workspace
  #timer: ReturnType<typeof setTimeout> | undefined
  #generation = 0

  constructor(ws: Workspace) {
    this.#ws = ws
  }

  /** 検索の欄へ移る。`text` があれば（エディタで選択していた文字）それを探す */
  focus(text: string) {
    if (text && !text.includes('\n')) {
      this.query.text = text
      this.schedule(0)
    }
    this.focusRequests++
  }

  /** 条件が変わったとき */
  schedule(delay = TYPE_DELAY) {
    clearTimeout(this.#timer)
    this.#timer = setTimeout(() => this.run(), delay)
  }

  /** エディタかファイルの内容が変わったとき。結果を出していれば探し直す */
  handleEdit() {
    if (this.query.text && !this.busy) this.schedule(EDIT_DELAY)
  }

  /** 別のフォルダを開いたとき */
  clear() {
    this.#generation++
    clearTimeout(this.#timer)
    this.#show([], [])
    this.notice = null
    this.written = []
    this.searching = false
  }

  #show(results: FileResult[], skipped: string[]) {
    this.results = results
    this.total = results.reduce((n, r) => n + r.count, 0)
    this.skipped = skipped
  }

  #pattern(): RegExp | null {
    this.error = null
    if (!this.query.text) return null
    try {
      return toRegExp(this.query)
    } catch {
      this.error = '正規表現に誤りがあります'
      return null
    }
  }

  /** フォルダの全ファイル。開いているものはエディタの内容 */
  async #texts(folder: string): Promise<ipc.FolderTexts> {
    const { files, skipped } = await ipc.readFolderTexts(folder)
    return {
      files: files.map((f) => ({ path: f.path, text: this.#ws.findDoc(f.path)?.current.doc.toString() ?? f.text })),
      skipped,
    }
  }

  async run() {
    clearTimeout(this.#timer)
    const generation = ++this.#generation
    const folder = this.#ws.root
    const pattern = this.#pattern()
    if (!folder || !pattern) {
      this.searching = false
      this.#show([], [])
      return
    }
    this.searching = true
    try {
      const { files, skipped } = await this.#texts(folder)
      if (generation !== this.#generation) return
      let room = SHOWN
      const results: FileResult[] = []
      for (const { path, text } of files) {
        const { count, matches } = findAll(text, pattern, room)
        if (count === 0) continue
        room -= matches.length
        results.push({ path, name: relativeTo(path, folder), count, matches })
      }
      this.#show(results, skipped)
    } catch (e) {
      if (generation === this.#generation) this.error = String(e)
    } finally {
      if (generation === this.#generation) this.searching = false
    }
  }

  /** 一致したところを開いて選択する。その後の編集で位置がずれていたら、行だけを見せる */
  async open(path: string, match: Match): Promise<boolean> {
    await this.#ws.openFile(path)
    const doc = this.#ws.findDoc(path)
    if (!doc) return false
    if (this.#isAt(doc.current.doc.toString(), match)) {
      doc.select(match.from, match.to)
      return true
    }
    doc.reveal(match.line)
    return false
  }

  /** 前に見つけた位置に、今も一致があるか */
  #isAt(text: string, match: Match): boolean {
    const pattern = this.#pattern()
    return pattern !== null && replacements(text, pattern, '', false, match.from).some((c) => c.to === match.to)
  }

  /** 1 件だけ置換する。ファイルを開いて、エディタの上で行う */
  async replaceOne(path: string, match: Match) {
    const pattern = this.#pattern()
    if (this.busy || !pattern || !(await this.open(path, match))) return
    const doc = this.#ws.findDoc(path)
    if (!doc) return
    const text = doc.current.doc.toString()
    doc.replaceMatches(replacements(text, pattern, this.replacement, this.query.regexp, match.from))
    this.notice = '1 件を置換しました（まだ保存していません。Ctrl+Z で戻せます）'
    await this.run()
  }

  /** すべて（`only` があれば、そのファイルだけ）置換する */
  async replaceAll(only?: string) {
    const folder = this.#ws.root
    const pattern = this.#pattern()
    if (this.busy || !folder || !pattern) return
    this.busy = true
    this.notice = null
    try {
      const template = this.replacement
      const { regexp } = this.query
      const targets = (await this.#texts(folder)).files
        .filter((f) => only === undefined || pathKey(f.path) === pathKey(only))
        .map((f) => ({ path: f.path, count: replacements(f.text, pattern, template, regexp).length }))
        .filter((f) => f.count > 0)
      if (targets.length === 0 || !(await this.#confirm(targets))) return

      let count = 0
      let edited = 0
      const written: Written[] = []
      const failed: string[] = []
      for (const { path } of targets) {
        // 確認している間に変わっているかもしれないので、今の内容から計算し直す
        const doc = this.#ws.findDoc(path)
        if (doc) {
          const changes = replacements(doc.current.doc.toString(), pattern, template, regexp)
          doc.replaceMatches(changes)
          count += changes.length
          edited++
          continue
        }
        try {
          const before = await ipc.readTextFile(path)
          const changes = replacements(before.text, pattern, template, regexp)
          const after = applyChanges(before.text, changes)
          await ipc.writeTextFile(path, after, before.eol, before.bom)
          written.push({ path, before, after })
          count += changes.length
        } catch {
          failed.push(basename(path))
        }
      }
      if (written.length > 0) this.written = written
      this.notice = [
        `${count} 件を置換しました。`,
        edited > 0 ? `開いている ${edited} ファイルは、まだ保存していません（Ctrl+Z で戻せます）。` : '',
        failed.length > 0 ? `書き換えられませんでした: ${failed.join('、')}` : '',
      ].join('')
    } catch (e) {
      this.error = String(e)
    } finally {
      this.busy = false
      await this.run()
    }
  }

  #confirm(targets: { path: string; count: number }[]): Promise<boolean> {
    const count = targets.reduce((n, t) => n + t.count, 0)
    const direct = targets.filter((t) => !this.#ws.findDoc(t.path))
    const to = this.replacement ? `「${this.replacement}」に置換` : '削除'
    const lines = [`${targets.length} ファイルの ${count} 件を${to}しますか？`]
    if (direct.length > 0) {
      const names = direct.slice(0, 8).map((t) => `・${basename(t.path)}（${t.count} 件）`)
      if (direct.length > names.length) names.push(`・ほか ${direct.length - names.length} ファイル`)
      lines.push('', '次の、開いていないファイルは直接書き換えます:', ...names)
    }
    return ask(lines.join('\n'), { title: 'TeXture', kind: 'warning', okLabel: '置換する', cancelLabel: 'キャンセル' })
  }

  /** 直前の置換で書き換えたファイルを元に戻す。その後に変わったファイルには触らない */
  async undo() {
    if (this.busy) return
    this.busy = true
    const kept: string[] = []
    let restored = 0
    for (const { path, before, after } of this.written) {
      try {
        const now = await ipc.readTextFile(path)
        if (now.text !== after || this.#ws.findDoc(path)?.dirty) throw new Error('changed')
        await ipc.writeTextFile(path, before.text, before.eol, before.bom)
        restored++
      } catch {
        kept.push(basename(path))
      }
    }
    this.written = []
    this.notice = [
      `${restored} ファイルを元に戻しました。`,
      kept.length > 0 ? `置換の後に変わったため、そのままにしました: ${kept.join('、')}` : '',
    ].join('')
    this.busy = false
    await this.run()
  }
}
