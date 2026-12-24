// Tauri コマンド呼び出しの型付きラッパ。Rust 側は src-tauri/src/commands/ にある。

import { Channel, invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'

export type Eol = 'lf' | 'crlf'

/** 正規化済み（BOM なし・改行 LF）のテキストと、保存時に戻すための書式 */
export interface TextFile {
  text: string
  eol: Eol
  bom: boolean
}

export interface DirEntry {
  name: string
  path: string
  isDir: boolean
}

export type ChangeKind = 'create' | 'modify' | 'remove' | 'rename' | 'other'

export interface FsChange {
  kind: ChangeKind
  paths: string[]
}

export function readDir(path: string): Promise<DirEntry[]> {
  return invoke('read_dir', { path })
}

export function readTextFile(path: string): Promise<TextFile> {
  return invoke('read_text_file', { path })
}

/** バイナリファイル（PDF）を読む */
export function readBinaryFile(path: string): Promise<ArrayBuffer> {
  return invoke('read_binary_file', { path })
}

export function writeTextFile(path: string, text: string, eol: Eol, bom: boolean): Promise<void> {
  return invoke('write_text_file', { path, text, eol, bom })
}

/** フォルダ以下の監視を始める。前に開いていたフォルダの監視は止まる */
export function watchFolder(path: string): Promise<void> {
  return invoke('watch_folder', { path })
}

export function onFsChange(handler: (change: FsChange) => void): Promise<UnlistenFn> {
  return listen<FsChange>('fs-change', (event) => handler(event.payload))
}

// ---- 設定（src-tauri/src/config.rs。キーは config.toml と同じ snake_case） ----

export interface Recipe {
  name: string
  command: string[]
}

export interface Config {
  build: {
    on_save: boolean
    default_recipe: string
    outdir: string
    auxdir: string
    latexmkrc_command: string[]
    recipe: Recipe[]
  }
  editor: {
    auto_save: boolean
    show_whitespace: boolean
    math_preview: 'tooltip' | 'inline' | 'off'
    font_family: string
    font_size: number
    theme: 'dark' | 'light'
  }
  pdf: {
    sync_on_cursor: boolean
    sync_on_scroll: boolean
  }
  tikz: {
    preamble: string
  }
}

export interface LoadedConfig {
  config: Config
  /** 組み込みと利用者のものを合わせたレシピ */
  recipes: Recipe[]
  /** 設定ファイルの場所 */
  path: string
  /** 読み込めなかった理由（既定値が使われている） */
  error: string | null
}

/** 設定を読む。設定ファイルが無ければ説明付きのひな形を作る */
export function getConfig(): Promise<LoadedConfig> {
  return invoke('get_config')
}

/** 設定ファイルの 1 項目を書き換える（コメントは残る）。戻り値は読み直した設定 */
export function setConfig(section: string, key: string, value: string | number | boolean): Promise<LoadedConfig> {
  return invoke('set_config', { section, key, value })
}

// ---- ルートファイル解決（src-tauri/src/project.rs） ----

export type RootReason = 'magicComment' | 'selfDocument' | 'onlyCandidate' | 'remembered'

export type RootResolution =
  | { kind: 'found'; path: string; reason: RootReason }
  | { kind: 'choose'; candidates: string[] }
  | { kind: 'error'; message: string }

/** ルートファイルを決める。`active` は開いている（保存した）ファイル、`remembered` は以前に選んだもの */
export function resolveRoot(
  active: string | null,
  folder: string,
  remembered: string | null,
): Promise<RootResolution> {
  return invoke('resolve_root', { active, folder, remembered })
}

/** フォルダ内のルートファイルの候補（\documentclass を含む .tex） */
export function rootCandidates(folder: string): Promise<string[]> {
  return invoke('root_candidates', { folder })
}

// ---- ビルド（src-tauri/src/build/） ----

export interface BuildStarted {
  id: number
  root: string
  recipe: string
  commandLine: string
  cwd: string
  notes: string[]
}

export interface LogLine {
  stream: 'stdout' | 'stderr'
  text: string
}

export interface BuildLog {
  id: number
  lines: LogLine[]
}

export type BuildStatus = 'success' | 'failure' | 'cancelled' | 'error'

export type ProblemSeverity = 'error' | 'warning' | 'layout'

/** ログから取り出したエラーや警告（src-tauri/src/log_parser/） */
export interface Problem {
  /** layout は体裁の問題（Overfull / Underfull） */
  severity: ProblemSeverity
  /** メッセージを出したもの（"LaTeX"、パッケージ名、"dvipdfmx" など） */
  source: string
  file: string | null
  /** 1 から数えた行 */
  line: number | null
  title: string
  hint: string | null
  /** 問題のコマンド */
  token: string | null
  /** 行の中でエラーになったところまでの文字列 */
  near: string | null
  /** 原文 */
  raw: string
  /** 辞書に無く、原文のままのもの */
  untranslated: boolean
}

export interface BuildFinished {
  id: number
  status: BuildStatus
  exitCode: number | null
  durationMs: number
  /** 出力された PDF（存在すれば） */
  pdf: string | null
  /** このビルドで PDF が更新されたか */
  pdfUpdated: boolean
  /** エラー・警告・体裁の問題の順。中止したビルドでは空 */
  problems: Problem[]
  message: string | null
}

/** ビルドを始める（実行中のビルドは止めてから）。`recipe` が null なら自動 */
export function startBuild(root: string, recipe: string | null): Promise<number> {
  return invoke('start_build', { root, recipe })
}

/** 実行中のビルドを止める。止めたものがあれば true */
export function cancelBuild(): Promise<boolean> {
  return invoke('cancel_build')
}

export function onBuildStarted(handler: (e: BuildStarted) => void): Promise<UnlistenFn> {
  return listen<BuildStarted>('build-started', (event) => handler(event.payload))
}

export function onBuildLog(handler: (e: BuildLog) => void): Promise<UnlistenFn> {
  return listen<BuildLog>('build-log', (event) => handler(event.payload))
}

export function onBuildFinished(handler: (e: BuildFinished) => void): Promise<UnlistenFn> {
  return listen<BuildFinished>('build-finished', (event) => handler(event.payload))
}

/** ルートファイルをビルドしたときの PDF の場所（設定の出力先から求める）。まだ無ければ null */
export function pdfPathFor(root: string, recipe: string | null): Promise<string | null> {
  return invoke('pdf_path_for', { root, recipe })
}

// ---- SyncTeX（src-tauri/src/synctex.rs）。座標は bp、ページの左上が原点 ----

export interface PdfRect {
  /** 1 から数えたページ番号 */
  page: number
  left: number
  top: number
  width: number
  height: number
}

export interface SourcePos {
  file: string
  /** 1 から数えた行 */
  line: number
}

/** 順方向検索: `file` の `line` 行目に対応する PDF 上の矩形（良いものから順に） */
export function synctexForward(pdf: string, file: string, line: number): Promise<PdfRect[]> {
  return invoke('synctex_forward', { pdf, file, line })
}

/** 逆方向検索: PDF 上の位置に対応するソースの位置。`root` はルートファイル */
export function synctexInverse(
  pdf: string,
  root: string,
  page: number,
  x: number,
  y: number,
): Promise<SourcePos | null> {
  return invoke('synctex_inverse', { pdf, root, page, x, y })
}

// ---- TikZ プレビュー（src-tauri/src/tikz.rs）。位置の単位は pt、上が正 ----

/** 図の中のある場所での座標系 */
export interface TikzFrame {
  /** (0,0) */
  o: [number, number]
  /** (1,0) と (0,1) */
  x: [number, number]
  y: [number, number]
  /** (1cm,0) と (0,1cm) */
  cx: [number, number]
  cy: [number, number]
}

export interface TikzGeometry {
  /** 図の範囲の左下と右上 */
  sw: [number, number]
  ne: [number, number]
  frames: Record<number, TikzFrame>
}

export type TikzOutcome =
  | { kind: 'ok'; svg: string; geometry: TikzGeometry | null }
  /** `line` は `body` の中の行（1 から）。プリアンブルの問題なら null */
  | { kind: 'error'; problems: Problem[] }
  /** 新しいプレビューが始まった */
  | { kind: 'cancelled' }

/** 図を SVG にする。実行中のプレビューは止めてから。`root` はルートファイル、`recipe` はツールバーで選んだレシピ */
export function renderTikz(
  root: string | null,
  recipe: string | null,
  preamble: string,
  body: string,
): Promise<TikzOutcome> {
  return invoke('render_tikz', { root, recipe, preamble, body })
}

export function cancelTikz(): Promise<void> {
  return invoke('cancel_tikz')
}

// ---- 補完（src-tauri/src/sources.rs、texlive.rs、snippets.rs） ----

/** ルートファイルから読み込まれる全ファイル（.tex / .bib / 自作の .sty と .cls）の中身 */
export function projectSources(root: string): Promise<{ path: string; text: string }[]> {
  return invoke('project_sources', { root })
}

/** フォルダ内の、\input や \includegraphics で使うファイル */
export function listFiles(folder: string): Promise<string[]> {
  return invoke('list_files', { folder })
}

export interface FolderTexts {
  files: { path: string; text: string }[]
  /** UTF-8 でないか大きすぎて、検索できないファイル */
  skipped: string[]
}

/** フォルダ全体の検索のための、.tex などの中身 */
export function readFolderTexts(folder: string): Promise<FolderTexts> {
  return invoke('read_folder_texts', { folder })
}

export interface InstalledPackages {
  packages: string[]
  classes: string[]
}

/** TeX Live に入っているパッケージとクラスの名前（拡張子なし）。見つからなければ空 */
export function installedPackages(): Promise<InstalledPackages> {
  return invoke('installed_packages')
}

export interface Snippet {
  prefix: string
  detail: string
  body: string
  /** 数式の中でだけ使う */
  math: boolean
}

/** スニペットと、その出どころ */
export interface SnippetEntry extends Snippet {
  /** 同梱のものにある prefix か */
  builtin: boolean
  /** 書かれている利用者のファイル。同梱のままなら null */
  file: string | null
}

export interface LoadedSnippets {
  snippets: SnippetEntry[]
  /** 読めなかったファイルと、その理由 */
  error: string | null
}

/** 同梱と利用者（%APPDATA%/TeXture/snippets/*.toml）のスニペット */
export function getSnippets(): Promise<LoadedSnippets> {
  return invoke('get_snippets')
}

/** スニペットを保存する。`original` は編集する前の prefix（新しく作るなら null） */
export function saveSnippet(original: string | null, snippet: Snippet): Promise<LoadedSnippets> {
  return invoke('save_snippet', { original, snippet })
}

/** 利用者のスニペットを消す。同梱のものを変えていたのなら、元に戻る */
export function deleteSnippet(prefix: string): Promise<LoadedSnippets> {
  return invoke('delete_snippet', { prefix })
}

// ---- パッケージ検索（src-tauri/src/packages/） ----

export interface Package {
  name: string
  /** CTAN での名前 */
  key: string
  caption: string
  description: string
  /** CTAN の分類 */
  topics: string[]
  /** TeX Live の更新番号。大きいほど新しい。TeX Live に無ければ 0 */
  revision: number
  /** \usepackage に書ける名前。先頭がおもなもの */
  styles: string[]
  classes: string[]
  /** おもな中身が文書クラスか。付属の .sty があるものも含む */
  isClass: boolean
  /** 「文書クラス」のタブに出すか */
  inClassTab: boolean
  installed: boolean
  /** まとめて配布されているときの、まとまりの名前 */
  bundle: string | null
}

export interface PackageTopic {
  key: string
  name: string
  /** CTAN の英語の説明 */
  details: string
}

export interface PackageCatalog {
  packages: Package[]
  /** 大分類。`topics` の key が空のものは「分類なし」 */
  categories: { name: string; topics: PackageTopic[] }[]
  /** TeX Live のデータベースが見つかったか */
  texlive: boolean
  /** CTAN の一覧を取得した時刻 [ms] */
  ctanUpdated: number | null
}

export interface PackageSearchResult {
  /** 検索文から読み取った言葉と、探した英語 */
  words: { text: string; terms: string[] }[]
  /** 辞書に無かった言葉 */
  unknown: string[]
  /** 一致したパッケージの名前。関連の強い順 */
  hits: string[]
  /** 上位の結果と同じ分類のパッケージ */
  similar: string[]
}

export interface UsedPackage {
  name: string
  /** それを含むパッケージ。一覧に無ければ null */
  package: string | null
  alternatives: string[]
}

export interface PackageDetail {
  version: string
  date: string
  description: string
  license: string
}

/** pkg_folders.toml の中身 */
export interface PackageFolders {
  favorites: string[]
  recent: string[]
  folder: { name: string; packages: string[] }[]
}

export function packageCatalog(): Promise<PackageCatalog> {
  return invoke('package_catalog')
}

export function searchPackages(text: string): Promise<PackageSearchResult> {
  return invoke('search_packages', { text })
}

/** `names` は \usepackage（`classes` なら \documentclass）に書かれている名前 */
export function packageAlternatives(names: string[], classes: boolean): Promise<UsedPackage[]> {
  return invoke('package_alternatives', { names, classes })
}

/** CTAN からパッケージの一覧（`topic` があれば、その分類に属するもの）を取得する */
export function updateFromCtan(topic: string | null): Promise<PackageCatalog> {
  return invoke('update_from_ctan', { topic })
}

export function packageDetail(name: string): Promise<PackageDetail> {
  return invoke('package_detail', { name })
}

export function openCtanPage(name: string): Promise<void> {
  return invoke('open_ctan_page', { name })
}

export function openManual(name: string): Promise<void> {
  return invoke('open_manual', { name })
}

export function getPackageFolders(): Promise<PackageFolders> {
  return invoke('get_package_folders')
}

export function savePackageFolders(folders: PackageFolders): Promise<void> {
  return invoke('save_package_folders', { folders })
}

export interface InstallTarget {
  /** 一覧での名前。ほかのパッケージに必要なので入れるものは null */
  requested: string | null
  /** TeX Live での名前 */
  name: string
  bytes: number
}

export interface InstallPlan {
  targets: InstallTarget[]
  unavailable: { name: string; reason: string }[]
  destination: string
  repository: string
  /** 配布の終わった年版の保管庫を使うか */
  archived: boolean
}

export interface InstallProgress {
  name: string
  /** 1 から数えた番号 */
  index: number
  total: number
}

export interface InstallResult {
  installed: InstallTarget[]
  failed: InstallTarget[]
  cancelled: boolean
  /** 失敗したときの tlmgr の出力 */
  output: string
}

/** 入れられるものを調べる。何も変えない */
export function planInstall(names: string[]): Promise<InstallPlan> {
  return invoke('plan_install', { names })
}

export function installPackages(names: string[], onProgress: (p: InstallProgress) => void): Promise<InstallResult> {
  return invoke('install_packages', { names, progress: new Channel<InstallProgress>(onProgress) })
}

export function cancelInstall(): Promise<void> {
  return invoke('cancel_install')
}
