// ビルドの状態（SPEC.md §4.2）。ルートファイルを決めてビルドを始め、Rust から届くログと結果を保持する。

import type { UnlistenFn } from '@tauri-apps/api/event'
import * as ipc from '../ipc'
import { basename, isEditable, pathKey, relativeTo } from '../paths'
import type { Doc, Workspace } from '../workspace.svelte'
import { finishedSummary } from './logText'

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
  /** ツールバーで選んだレシピ。null なら自動（マジックコメント → 既定のレシピ） */
  recipe = $state<string | null>(null)
  /** 選べるレシピの名前 */
  recipes = $state.raw<string[]>([])
  /** ルートファイルを選んでもらっている間の候補 */
  picking = $state.raw<Picking | null>(null)

  readonly #ws: Workspace
  readonly #onFailure: () => void
  readonly #onConfig: (loaded: ipc.LoadedConfig) => void
  #saveTimer: ReturnType<typeof setTimeout> | undefined
  #savedPath: string | null = null
  /** 手動ビルドの前の保存中（その保存ではビルドを予約しない） */
  #savingForBuild = false
  /** ビルド開始前に出すメッセージ（ルートファイルの理由など）。build-started で表示する */
  #pendingInfo: string[] = []

  /**
   * `onFailure` はビルドに失敗したとき、`onConfig` は設定ファイルを読むたびに呼ばれる
   * （設定はビルドのたびに読み直すので、エディタの設定もそこで反映する）
   */
  constructor(
    ws: Workspace,
    options: { onFailure: () => void; onConfig: (loaded: ipc.LoadedConfig) => void },
  ) {
    this.#ws = ws
    this.#onFailure = options.onFailure
    this.#onConfig = options.onConfig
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
    this.recipes = loaded.recipes.map((r) => r.name)
    if (this.recipe !== null && !this.recipes.includes(this.recipe)) this.recipe = null
    this.#onConfig(loaded)
    return loaded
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

  async cancel() {
    await ipc.cancelBuild()
  }

  /** ルートファイルの選択ダイアログで選ばれた（null はキャンセル） */
  pick(path: string | null) {
    const picking = this.picking
    this.picking = null
    picking?.resolve(path)
  }

  async #resolveRoot(active: string | null, folder: string): Promise<string | null> {
    const key = ROOT_KEY_PREFIX + pathKey(folder)
    let resolution: ipc.RootResolution
    try {
      resolution = await ipc.resolveRoot(active, folder, localStorage.getItem(key))
    } catch (e) {
      this.#fail(String(e))
      return null
    }
    switch (resolution.kind) {
      case 'found':
        this.#pendingInfo = [
          `ルートファイル: ${relativeTo(resolution.path, folder)}（${REASON_TEXT[resolution.reason]}）`,
        ]
        return resolution.path
      case 'error':
        this.#fail(resolution.message)
        return null
      case 'choose': {
        const chosen = await new Promise<string | null>((resolve) => {
          this.picking = { candidates: resolution.candidates, resolve }
        })
        if (!chosen) return null
        localStorage.setItem(key, chosen)
        this.#pendingInfo = [`ルートファイル: ${relativeTo(chosen, folder)}（選んだファイル。このフォルダについて記憶します）`]
        return chosen
      }
    }
  }

  /** ビルドを始める前の失敗（ルートファイルが決まらないなど） */
  #fail(message: string) {
    this.current = null
    this.result = null
    this.phase = 'error'
    this.log = [{ stream: 'info', text: `✖ ${message}` }]
    this.#onFailure()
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
    this.log = this.log.concat({ stream: 'info', text: finishedSummary(e) })
    if (e.status === 'failure' || e.status === 'error') this.#onFailure()
  }
}
