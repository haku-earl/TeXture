// パッケージ検索パネルの状態（SPEC.md §4.9）。

import { ask, message } from '@tauri-apps/plugin-dialog'
import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import type { BuildController } from '../build/build.svelte'
import { changeClass, insertUsepackage, usedClass, usedPackages } from '../editor/usepackage'
import * as ipc from '../ipc'
import { basename } from '../paths'
import type { Workspace } from '../workspace.svelte'
import {
  arrange,
  checkFolderName,
  chooseInsertion,
  countTopics,
  describeSkipped,
  inTopic,
  type Kind,
  ofKind,
  rename,
  type Scope,
  type Skipped,
  type Sort,
  toggle,
  withRecent,
} from './list'

/** 入力が止まってから検索するまでの時間 [ms] */
const SEARCH_DELAY = 200

/** 編集が止まってから、使用中のパッケージを読み直すまでの時間 [ms] */
const USED_DELAY = 500

/** 読むのに時間のかかる知らせを出しておく時間 [ms] */
const LONG_NOTICE = 30000

const APP_TITLE = 'TeXture'

/** インストールの画面の状態 */
export type InstallState =
  | { phase: 'checking' }
  | { phase: 'confirm'; names: string[]; plan: ipc.InstallPlan }
  | { phase: 'running'; progress: ipc.InstallProgress | null; cancelling: boolean }
  | { phase: 'done'; result: ipc.InstallResult; unavailable: ipc.InstallPlan['unavailable'] }
  | { phase: 'error'; text: string }

/** 文書で使っているパッケージの代わり */
export interface Alternatives {
  used: ipc.UsedPackage[]
}

export class PackagesController {
  catalog = $state.raw<ipc.PackageCatalog | null>(null)
  error = $state<string | null>(null)
  folders = $state.raw<ipc.PackageFolders>({ favorites: [], recent: [], folder: [] })
  /** フォルダのファイルが読めなかった理由。直すまで保存しない（利用者の書いたものを消さないため） */
  foldersError = $state<string | null>(null)

  /** 開いているタブ */
  kind = $state<Kind>('package')
  text = $state('')
  scope = $state.raw<Scope | null>(null)
  sort = $state<Sort>('relevance')
  installedOnly = $state(false)
  result = $state.raw<ipc.PackageSearchResult | null>(null)
  /** 「今の文書から探す」の結果。null なら表示していない */
  alternatives = $state.raw<Alternatives | null>(null)
  /** CTAN と通信している */
  fetching = $state(false)
  /** 一時的な知らせ（挿入した場所など） */
  notice = $state<{ text: string; failed: boolean } | null>(null)

  /** インストールの画面。null なら出していない */
  install = $state.raw<InstallState | null>(null)

  /** ツリーで開いている大分類 */
  readonly expanded = new SvelteSet<string>()
  /** CTAN で調べた詳細 */
  readonly details = new SvelteMap<string, ipc.PackageDetail>()

  readonly byName = $derived(new Map((this.catalog?.packages ?? []).map((p) => [p.name, p])))
  /** このタブでの、分類ごとの件数 */
  readonly counts = $derived(countTopics(ofKind(this.catalog?.packages ?? [], this.kind)))
  /** この文書で使っているパッケージの名前（\usepackage に書かれているもの） */
  used = $state.raw<string[]>([])
  /** この文書の文書クラス */
  usedClasses = $state.raw<string[]>([])
  /** \usepackage に書く名前から、パッケージを引く */
  readonly #byStyle = $derived.by(() => {
    const map = new Map<string, ipc.Package>()
    for (const p of this.catalog?.packages ?? []) for (const s of p.styles) if (!map.has(s)) map.set(s, p)
    return map
  })
  readonly #byClass = $derived.by(() => {
    const map = new Map<string, ipc.Package>()
    for (const p of this.catalog?.packages ?? []) for (const c of p.classes) if (!map.has(c)) map.set(c, p)
    return map
  })

  /** 開いているフォルダの中身（両方のタブの分） */
  readonly scoped = $derived.by((): ipc.Package[] | null => {
    const scope = this.scope
    if (!scope) return null
    switch (scope.kind) {
      case 'topic':
        return inTopic(this.catalog?.packages ?? [], scope.key)
      case 'favorites':
        return this.#resolve(this.folders.favorites)
      case 'recent':
        return this.#resolve(this.folders.recent)
      case 'used':
        return [...new Set([...this.#resolve(this.used), ...this.#resolveClasses()])]
      case 'folder':
        return this.#resolve(this.folders.folder.find((f) => f.name === scope.name)?.packages ?? [])
    }
  })

  /** 一覧に出すもの（両方のタブの分）。検索もフォルダも無ければ null（ツリーを出す） */
  readonly #listed = $derived.by((): ipc.Package[] | null => {
    if (this.searching) {
      if (!this.result) return []
      const within = this.scoped && new Set(this.scoped.map((p) => p.name))
      const hits = this.#resolve(this.result.hits).filter((p) => !within || within.has(p.name))
      return arrange(hits, this.sort, this.installedOnly)
    }
    return this.scoped && arrange(this.scoped, this.sort, this.installedOnly)
  })

  readonly shown = $derived(this.#listed && ofKind(this.#listed, this.kind))
  /** 一覧を出しているときの、タブごとの件数 */
  readonly tabCounts = $derived(
    this.#listed && { package: ofKind(this.#listed, 'package').length, class: ofKind(this.#listed, 'class').length },
  )

  readonly similar = $derived(
    this.result ? arrange(ofKind(this.#resolve(this.result.similar), this.kind), 'relevance', this.installedOnly) : [],
  )

  get searching(): boolean {
    return this.text.trim() !== ''
  }

  #ws: Workspace
  #build: BuildController
  #loading: Promise<void> | null = null
  #timer: ReturnType<typeof setTimeout> | undefined
  #generation = 0
  #cancelling = false
  #usedTimer: ReturnType<typeof setTimeout> | undefined
  #noticeTimer: ReturnType<typeof setTimeout> | undefined
  /** フォルダの保存は順番に行う */
  #saving: Promise<void> = Promise.resolve()

  constructor(ws: Workspace, build: BuildController) {
    this.#ws = ws
    this.#build = build
  }

  #resolve(names: string[]): ipc.Package[] {
    const found = names.map((n) => this.byName.get(n) ?? this.#byStyle.get(n)).filter((p) => p !== undefined)
    return [...new Set(found)]
  }

  #resolveClasses(): ipc.Package[] {
    return this.usedClasses.map((c) => this.#byClass.get(c)).filter((p) => p !== undefined)
  }

  /** ツリーに出す、このタブでの件数 */
  countOf(names: string[]): number {
    return ofKind(this.#resolve(names), this.kind).length
  }

  setKind(kind: Kind) {
    if (kind === this.kind) return
    this.kind = kind
    if (this.alternatives) void this.findAlternatives()
  }

  /** パネルを開いたときに呼ぶ。一覧は初回だけ作る */
  open() {
    this.refreshUsed()
    void this.#loadFolders()
    if (this.catalog?.texlive) return
    this.#loading ??= ipc
      .packageCatalog()
      .then(
        (catalog) => {
          this.catalog = catalog
          this.error = null
        },
        (e) => {
          this.error = String(e)
        },
      )
      .finally(() => (this.#loading = null))
  }

  async #loadFolders() {
    try {
      this.folders = await ipc.getPackageFolders()
      this.foldersError = null
    } catch (e) {
      this.foldersError = String(e)
    }
  }

  /** 文書の \usepackage を読み直す */
  refreshUsed() {
    const active = this.#ws.active
    if (active) this.#ws.completion.sync(active.path, active.current.doc.toString())
    const sources = this.#ws.completion.sources.filter((f) => /\.tex$/i.test(f.path))
    this.used = [...new Set(sources.flatMap((f) => usedPackages(f.text)))]
    this.usedClasses = sources.map((f) => usedClass(f.text)).filter((c) => c !== null)
  }

  /** 文書が編集された。「使用中」の表示を直す（パネルを一度も開いていなければ何もしない） */
  handleEdit() {
    if (!this.catalog) return
    clearTimeout(this.#usedTimer)
    this.#usedTimer = setTimeout(() => this.refreshUsed(), USED_DELAY)
  }

  /** 検索欄の内容が変わった */
  search(text: string) {
    this.text = text
    this.alternatives = null
    clearTimeout(this.#timer)
    const generation = ++this.#generation
    if (!this.searching) {
      this.result = null
      return
    }
    this.#timer = setTimeout(async () => {
      try {
        const result = await ipc.searchPackages(text)
        if (generation === this.#generation) this.result = result
      } catch (e) {
        if (generation === this.#generation) this.#notify(String(e), true)
      }
    }, SEARCH_DELAY)
  }

  openScope(scope: Scope | null) {
    if (scope?.kind === 'used') this.refreshUsed()
    this.scope = scope
    this.alternatives = null
    if (scope === null) this.search('')
  }

  /** 検索をやめて、ツリーに戻る */
  reset() {
    this.openScope(null)
  }

  async findAlternatives() {
    this.refreshUsed()
    this.search('')
    this.scope = null
    const kind = this.kind
    const names = kind === 'class' ? this.usedClasses : this.used
    try {
      const used = await ipc.packageAlternatives(names, kind === 'class')
      // 待っている間にタブが替わったら、そちらの結果に任せる
      if (kind === this.kind) this.alternatives = { used }
    } catch (e) {
      this.#notify(String(e), true)
    }
  }

  /** CTAN から一覧（`topic` があればその分類）を取得する */
  async update(topic: string | null) {
    if (this.fetching) return
    this.fetching = true
    try {
      const before = this.catalog?.packages.length ?? 0
      const size = () => (topic === null ? 0 : inTopic(this.catalog?.packages ?? [], topic).length)
      const countBefore = size()
      this.catalog = await ipc.updateFromCtan(topic)
      const added =
        topic === null ? this.catalog.packages.length - before : size() - countBefore
      this.#notify(added > 0 ? `CTAN から ${added} 件が加わりました` : '新しいパッケージはありませんでした', false)
      if (this.searching) this.search(this.text)
    } catch (e) {
      this.#notify(String(e), true)
    } finally {
      this.fetching = false
    }
  }

  async loadDetail(name: string) {
    if (this.fetching) return
    this.fetching = true
    try {
      this.details.set(name, await ipc.packageDetail(name))
    } catch (e) {
      this.#notify(String(e), true)
    } finally {
      this.fetching = false
    }
  }

  openManual(name: string) {
    this.#notify(`${name} のマニュアルを探しています…`, false)
    ipc.openManual(name).then(
      () => (this.notice = null),
      (e) => this.#notify(String(e), true),
    )
  }

  openCtanPage(name: string) {
    ipc.openCtanPage(name).catch((e) => this.#notify(String(e), true))
  }

  /** ルートファイルのプリアンブルに \usepackage{style} を書き足す */
  insert(name: string, style: string) {
    this.refreshUsed()
    if (this.#ws.active && this.used.includes(style)) {
      this.#notify(`${style} は、もう読み込まれています`, false)
      return
    }
    return this.#write([{ name, style }], [])
  }

  /** 開いているフォルダのパッケージを、まとめて書き足す */
  insertAll() {
    this.refreshUsed()
    const { items, skipped } = chooseInsertion(this.scoped ?? [], this.used)
    if (items.length === 0) {
      this.#notify(`挿入するものがありません（${describeSkipped(skipped)}）`, true)
      return
    }
    return this.#write(
      items.map((p) => ({ name: p.name, style: p.styles[0] })),
      skipped,
    )
  }

  async #write(items: { name: string; style: string }[], skipped: Skipped[]) {
    const active = this.#ws.active
    if (!active) {
      this.#notify('先に、挿入する文書を開いてください', true)
      return
    }
    try {
      const root = await this.#rootFile(active.path, active.current.doc.toString())
      if (!root) return
      await this.#ws.openFile(root)
      const doc = this.#ws.findDoc(root)
      if (!doc) return
      const edit = insertUsepackage(
        doc.current.doc.toString(),
        items.map((i) => i.style),
      )
      if (edit === 'used') {
        this.#notify(`${items.map((i) => i.style).join('、')} は、もう読み込まれています`, false)
        return
      }
      if (edit === 'noPreamble') {
        this.#notify(`${basename(root)} に \\documentclass が見つからないので、挿入できません`, true)
        return
      }
      const line = doc.insert(edit.from, edit.insert, `\\usepackage{${edit.names[0]}}`)
      const count = edit.names.length
      const place = count === 1 ? `${line} 行目に挿入しました` : `${line}〜${line + count - 1} 行目に ${count} 件を挿入しました`
      this.#notify(
        `${basename(root)} の ${place}（Ctrl+Z で戻せます）${skipped.length > 0 ? `\n飛ばしたもの — ${describeSkipped(skipped)}` : ''}`,
        false,
        skipped.length > 0 ? LONG_NOTICE : undefined,
      )
      this.refreshUsed()
      this.#store(items.reduceRight((folders, i) => withRecent(folders, i.name), this.folders))
    } catch (e) {
      this.#notify(String(e), true)
    }
  }

  /** ルートファイルの文書クラスを `className` に替える */
  async setClass(name: string, className: string) {
    const active = this.#ws.active
    if (!active) {
      this.#notify('先に、文書クラスを替える文書を開いてください', true)
      return
    }
    try {
      const root = await this.#rootFile(active.path, active.current.doc.toString())
      if (!root) return
      await this.#ws.openFile(root)
      const doc = this.#ws.findDoc(root)
      if (!doc) return
      const edit = changeClass(doc.current.doc.toString(), className)
      if (edit === 'used') {
        this.#notify(`${basename(root)} の文書クラスは、もう ${className} です`, false)
        return
      }
      if (edit === 'unreadable') {
        this.#notify(`${basename(root)} の \\documentclass を読み取れないので、替えられません`, true)
        return
      }
      const line = doc.insert(edit.from, edit.insert, className, edit.to)
      const place = `${basename(root)} の ${line} 行目`
      this.#notify(
        edit.before === null
          ? `${place}に \\documentclass[${edit.options}]{${className}} を書き足しました（Ctrl+Z で戻せます）`
          : `${place}の文書クラスを ${edit.before} から ${className} に替えました（Ctrl+Z で戻せます）` +
              (edit.options ? `\nオプション [${edit.options}] はそのままです。${className} に無いものがあれば直してください` : ''),
        false,
        edit.options ? LONG_NOTICE : undefined,
      )
      this.refreshUsed()
      this.#store(withRecent(this.folders, name))
    } catch (e) {
      this.#notify(String(e), true)
    }
  }

  /** 文書クラスや \usepackage を書くファイル。まだどこにも \documentclass が無ければ、開いている文書 */
  async #rootFile(path: string, text: string): Promise<string | null> {
    // 保存していない \documentclass もあるので、開いている文書を先に見る
    if (usedClass(text) !== null) return path
    try {
      return await this.#build.findRoot(path, true)
    } catch (e) {
      // % !TEX root の指定が間違っているときは、別のファイルに書かない
      if (!/\.tex$/i.test(path) || /^\s*%\s*!\s*TEX\s+root/im.test(text)) throw e
      return path
    }
  }

  // ---- インストール ----

  /** 入れられるものを調べて、確認の画面を出す */
  async planInstall(names: string[]) {
    if (this.install) return
    this.install = { phase: 'checking' }
    try {
      this.install = { phase: 'confirm', names, plan: await ipc.planInstall(names) }
    } catch (e) {
      this.install = this.#cancelling ? null : { phase: 'error', text: String(e) }
    } finally {
      this.#cancelling = false
    }
  }

  /** 確認の画面で「インストール」が押された */
  async runInstall() {
    if (this.install?.phase !== 'confirm') return
    const { names, plan } = this.install
    this.install = { phase: 'running', progress: null, cancelling: false }
    try {
      const result = await ipc.installPackages(names, (progress) => {
        if (this.install?.phase === 'running') this.install = { ...this.install, progress }
      })
      this.catalog = await ipc.packageCatalog()
      this.#ws.completion.forgetInstalled()
      const renamed = new Map(
        result.installed.flatMap((t) => (t.requested && t.requested !== t.name ? [[t.requested, t.name] as const] : [])),
      )
      if (renamed.size > 0) this.#store(rename(this.folders, renamed))
      if (this.searching) this.search(this.text)
      this.install = { phase: 'done', result, unavailable: plan.unavailable }
    } catch (e) {
      this.install = { phase: 'error', text: String(e) }
    }
  }

  /** 調べるのをやめる。インストール中なら、今のパッケージが終わったところで止める */
  cancelInstall() {
    if (this.install?.phase === 'checking') this.#cancelling = true
    else if (this.install?.phase === 'running') this.install = { ...this.install, cancelling: true }
    ipc.cancelInstall().catch((e) => this.#notify(String(e), true))
  }

  closeInstall() {
    this.install = null
  }

  // ---- お気に入りと自分用フォルダ ----

  toggleFavorite(name: string) {
    this.#store({ ...this.folders, favorites: toggle(this.folders.favorites, name) })
  }

  toggleInFolder(folder: string, name: string) {
    this.#store({
      ...this.folders,
      folder: this.folders.folder.map((f) => (f.name === folder ? { ...f, packages: toggle(f.packages, name) } : f)),
    })
  }

  /** 新しいフォルダを作る（`current` があれば名前を変える）。できなければ理由を出して false */
  saveFolder(name: string, current?: string): boolean {
    const checked = checkFolderName(this.folders, name, current)
    if ('error' in checked) {
      this.#notify(checked.error, true)
      return false
    }
    const folder =
      current === undefined
        ? [...this.folders.folder, { name: checked.name, packages: [] }]
        : this.folders.folder.map((f) => (f.name === current ? { ...f, name: checked.name } : f))
    return this.#store({ ...this.folders, folder })
  }

  async deleteFolder(name: string) {
    const target = this.folders.folder.find((f) => f.name === name)
    if (!target) return
    if (target.packages.length > 0) {
      const ok = await ask(`フォルダ「${name}」（${target.packages.length} 件）を削除しますか？`, {
        title: APP_TITLE,
        kind: 'warning',
      })
      if (!ok) return
    }
    this.#store({ ...this.folders, folder: this.folders.folder.filter((f) => f.name !== name) })
  }

  #store(folders: ipc.PackageFolders): boolean {
    if (this.foldersError) {
      void message(`${this.foldersError}\n\nファイルを直すまで、お気に入りとフォルダは変更できません。`, {
        title: APP_TITLE,
        kind: 'warning',
      })
      return false
    }
    this.folders = folders
    this.#saving = this.#saving
      .then(() => ipc.savePackageFolders(folders))
      .catch((e) => this.#notify(String(e), true))
    return true
  }

  #notify(text: string, failed: boolean, duration = failed ? 10000 : 5000) {
    clearTimeout(this.#noticeTimer)
    this.notice = { text, failed }
    this.#noticeTimer = setTimeout(() => (this.notice = null), duration)
  }
}
