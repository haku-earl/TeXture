// ビルドの状態（SPEC.md §4.2）。ルートファイルを決めてビルドを始め、Rust から届くログと結果を保持する。

import type { UnlistenFn } from '@tauri-apps/api/event'
import * as ipc from '../ipc'
import { basename, isEditable, pathKey, relativeTo } from '../paths'
import type { Doc, Workspace } from '../workspace.svelte'
import { finishedSummary, untranslatedSummary } from './logText'

/** フォルダごとに、利用者が選んだルートファイルを覚えておくキー */
const ROOT_KEY_PREFIX = 'texture.rootFile:'
/** 保存によるビルドをまとめる待ち時間 [ms]（「すべて保存」で何度も始まらないように） */
const SAVE_BUILD_DELAY = 100
/** ログに残す最大行数 */
const MAX_LOG_LINES = 20000

export type BuildPhase = 'idle' | 'running' | 'success' | 'failure' | 'cancelled' | 'error'

export interface LogEntry {
  /** info は TeXture 自身のメッセージ */
  stream: 'stdout' | 'stderr' | 'info'
  text: string
}

const REASON_TEXT: Record<ipc.RootReason, string> = {
  magicComment: 'マジックコメント % !TEX root による',
  selfDocument: '\\documentclass を含むため',
  onlyCandidate: 'フォルダ内で \\documentclass を含む唯一のファイル',
  remembered: '以前に選んだファイル',
}

export interface BuildControllerOptions {
  /** ビルドに失敗したとき */
  onFailure: () => void
  /** 設定ファイルを読むたび（設定はビルドのたびに読み直すので、エディタの設定もそこで反映する） */
  onConfig: (loaded: ipc.LoadedConfig) => void
  /** ビルドが終わったとき（中止を含む）。`root` はビルドしたルートファイル */
  onFinished: (e: ipc.BuildFinished, root: string) => void
}

/** ルートファイルが決まった（理由付き）か、決まらなかった理由 */
type Found = { path: string; reason: string } | { error: string }

interface Picking {
  candidates: string[]
  resolve: (path: string | null) => void
}

export class BuildController {
  phase = $state<BuildPhase>('idle')
  /** 実行中、または直近のビルド */
  current = $state.raw<ipc.BuildStarted | null>(null)
  result = $state.raw<ipc.BuildFinished | null>(null)
  log = $state.raw<LogEntry[]>([])
  /** 直近に終わったビルドのエラーと警告（ビルド中は前のものを残す） */
  problems = $state.raw<ipc.Problem[]>([])
  /** ツールバーで選んだレシピ。null なら自動（マジックコメント → 既定のレシピ） */
  recipe = $state<string | null>(null)
  /** 選べるレシピの名前 */
  recipes = $state.raw<string[]>([])
  /** ルートファイルを選んでもらっている間の候補 */
  picking = $state.raw<Picking | null>(null)

  readonly #ws: Workspace
  readonly #options: BuildControllerOptions
  #saveTimer: ReturnType<typeof setTimeout> | undefined
  #savedPath: string | null = null
  /** 手動ビルドの前の保存中（その保存ではビルドを予約しない） */
  #savingForBuild = false
  /** ビルド開始前に出すメッセージ（ルートファイルの理由など）。build-started で表示する */
  #pendingInfo: string[] = []

  constructor(ws: Workspace, options: BuildControllerOptions) {
    this.#ws = ws
    this.#options = options
  }

  get running(): boolean {
    return this.phase === 'running'
  }

  /** Rust からのイベントの受信を始める。戻り値で止める */
  listen(): () => void {
    const unlisten: Promise<UnlistenFn>[] = [
      ipc.onBuildStarted((e) => this.#handleStarted(e)),
      ipc.onBuildLog((e) => this.#handleLog(e)),
      ipc.onBuildFinished((e) => this.#handleFinished(e)),
    ]
    return () => unlisten.forEach((p) => p.then((f) => f()))
  }

  /** 設定を読み直し、ツールバーのレシピ一覧を更新する */
  async loadConfig(): Promise<ipc.LoadedConfig> {
    const loaded = await ipc.getConfig()
    this.setRecipes(loaded)
    this.#options.onConfig(loaded)
    return loaded
  }

  setRecipes(loaded: ipc.LoadedConfig) {
    this.recipes = loaded.recipes.map((r) => r.name)
    if (this.recipe !== null && !this.recipes.includes(this.recipe)) this.recipe = null
  }

  /** ファイルが保存されたとき。設定で保存時ビルドが有効なら、少し待ってからビルドする */
  async handleSaved(doc: Doc) {
    if (this.#savingForBuild || !isEditable(basename(doc.path))) return
    const { config } = await this.loadConfig()
    if (!config.build.on_save) return
    this.#savedPath = doc.path
    clearTimeout(this.#saveTimer)
    this.#saveTimer = setTimeout(() => this.build(this.#savedPath), SAVE_BUILD_DELAY)
  }

  /** 手動ビルド（Ctrl+Alt+B）。未保存のファイルを保存してからビルドする */
  async buildManually() {
    if (!this.#ws.root) return
    this.#savingForBuild = true
    try {
      if (!(await this.#ws.saveAll())) return
    } finally {
      this.#savingForBuild = false
    }
    await this.build(this.#ws.activePath)
  }

  /** `active` を手がかりにルートファイルを決めてビルドする */
  async build(active: string | null) {
    clearTimeout(this.#saveTimer)
    const folder = this.#ws.root
    if (!folder) return
    const root = await this.#resolveRoot(active, folder)
    if (!root) return
    try {
      await this.loadConfig()
      await ipc.startBuild(root, this.recipe)
    } catch (e) {
      this.#fail(String(e))
    }
  }

  /** このフォルダについて選んでもらい、記憶したルートファイル */
  rememberedRoot(folder: string): string | null {
    return localStorage.getItem(ROOT_KEY_PREFIX + pathKey(folder))
  }

  rememberRoot(folder: string, path: string | null) {
    const key = ROOT_KEY_PREFIX + pathKey(folder)
    if (path === null) localStorage.removeItem(key)
    else localStorage.setItem(key, path)
  }

  /** フォルダを開き直したとき */
  clearProblems() {
    this.problems = []
  }

  async cancel() {
    await ipc.cancelBuild()
  }

  /** ルートファイルの選択ダイアログで選ばれた（null はキャンセル） */
  pick(path: string | null) {
    const picking = this.picking
    this.picking = null
    picking?.resolve(path)
  }

  /**
   * `active` のルートファイルを決める（SyncTeX で使う）。決まらなければ理由を投げる。
   * `prompt` が false なら、選んでもらう必要があるときは null（ダイアログを出さない）。選ぶのをやめたときも null
   */
  async findRoot(active: string, prompt: boolean): Promise<string | null> {
    const folder = this.#ws.root
    if (!folder) return null
    const found = await this.#findRoot(active, folder, prompt)
    if (found && 'error' in found) throw new Error(found.error)
    return found?.path ?? null
  }

  /** ビルドするルートファイルを決める。決まらなければビルドログに理由を出して null */
  async #resolveRoot(active: string | null, folder: string): Promise<string | null> {
    let found: Found | null
    try {
      found = await this.#findRoot(active, folder, true)
    } catch (e) {
      found = { error: String(e) }
    }
    if (!found) return null
    if ('error' in found) {
      this.#fail(found.error)
      return null
    }
    this.#pendingInfo = [`ルートファイル: ${relativeTo(found.path, folder)}（${found.reason}）`]
    return found.path
  }

  async #findRoot(active: string | null, folder: string, prompt: boolean): Promise<Found | null> {
    const resolution = await ipc.resolveRoot(active, folder, this.rememberedRoot(folder))
    switch (resolution.kind) {
      case 'found':
        return { path: resolution.path, reason: REASON_TEXT[resolution.reason] }
      case 'error':
        return { error: resolution.message }
      case 'choose': {
        if (!prompt) return null
        const chosen = await new Promise<string | null>((resolve) => {
          this.picking = { candidates: resolution.candidates, resolve }
        })
        if (!chosen) return null
        this.rememberRoot(folder, chosen)
        return { path: chosen, reason: '選んだファイル。このフォルダについて記憶します' }
      }
    }
  }

  /** ビルドを始める前の失敗（ルートファイルが決まらないなど） */
  #fail(message: string) {
    this.current = null
    this.result = null
    this.phase = 'error'
    this.problems = []
    this.log = [{ stream: 'info', text: `✖ ${message}` }]
    this.#options.onFailure()
  }

  #handleStarted(e: ipc.BuildStarted) {
    if (this.current && e.id < this.current.id) return
    this.current = e
    this.result = null
    this.phase = 'running'
    const info = [...this.#pendingInfo, `レシピ: ${e.recipe}`, ...e.notes, `▶ ${e.commandLine}`, `  （フォルダ: ${e.cwd}）`]
    this.#pendingInfo = []
    this.log = info.map((text) => ({ stream: 'info', text }))
  }

  #handleLog(e: ipc.BuildLog) {
    if (e.id !== this.current?.id) return
    let next = this.log.concat(e.lines)
    if (next.length > MAX_LOG_LINES) next = next.slice(next.length - MAX_LOG_LINES)
    this.log = next
  }

  #handleFinished(e: ipc.BuildFinished) {
    if (e.id !== this.current?.id) return
    this.result = e
    this.phase = e.status
    if (e.status !== 'cancelled') this.problems = e.problems
    const info = [untranslatedSummary(e.problems), finishedSummary(e)].filter((text) => text !== null)
    this.log = this.log.concat(info.map((text) => ({ stream: 'info', text })))
    if (e.status === 'failure' || e.status === 'error') this.#options.onFailure()
    this.#options.onFinished(e, this.current.root)
  }
}
