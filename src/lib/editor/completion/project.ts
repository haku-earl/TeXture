// 補完の候補のもとになる、文書とこのパソコンの情報。
// 文書全体の読み直しは、保存したときとファイルを切り替えたときに行う。
// 編集中のファイルだけは、候補を出すたびに今の内容を読む（CLAUDE.md §6）。

import * as ipc from '../../ipc'
import { dirname, pathKey } from '../../paths'
import { EMPTY_DATA, Extractor, type ProjectData, type SourceFile } from './extract'

export class CompletionProject {
  data: ProjectData = EMPTY_DATA
  snippets: ipc.Snippet[] = []
  /** 開いているフォルダ（ファイル名の候補を探す範囲） */
  folder: string | null = null
  /** ルートファイルのフォルダ（\input などの相対パスの基準） */
  base: string | null = null

  #extractor = new Extractor()
  /** 最後に読んだ全ファイル */
  #files: SourceFile[] = []
  #installed: Promise<ipc.InstalledPackages> | null = null
  #generation = 0
  #listeners = new Set<() => void>()

  /**
   * 文書の定義を読み直す。`root` はルートファイル（決まらなければ null で、`active` だけを読む）、
   * `open` は開いているファイルの今の内容（未保存でもこちらを使う）
   */
  async refresh(folder: string, root: string | null, active: SourceFile, open: SourceFile[]) {
    const generation = ++this.#generation
    const files = root ? await ipc.projectSources(root) : []
    // 待っている間に次の読み直しが始まった
    if (generation !== this.#generation) return
    const edited = new Map(open.map((f) => [pathKey(f.path), f.text]))
    const merged = files.map((f) => ({ path: f.path, text: edited.get(pathKey(f.path)) ?? f.text }))
    // まだどこからも \input していないファイルを編集している
    if (!files.some((f) => pathKey(f.path) === pathKey(active.path))) merged.push(active)
    this.#files = merged
    this.data = this.#extractor.build(merged)
    // 初めて \usepackage{ を打ったときに待たせないよう、先に調べておく
    void this.installed()
    this.folder = folder
    this.base = dirname(root ?? active.path)
    for (const listener of this.#listeners) listener()
  }

  /** 最後に読んだ全ファイルの中身 */
  get sources(): readonly SourceFile[] {
    return this.#files
  }

  /** 文書全体を読み直したときに呼ぶ。戻り値を呼ぶとやめる */
  onRefresh(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  /** 編集中のファイルの今の内容を反映する。ほかのファイルは前に読んだ結果を使う */
  sync(path: string, text: string) {
    const file = this.#files.find((f) => pathKey(f.path) === pathKey(path))
    // まだ文書全体を読んでいない（すぐ後に refresh が読む）
    if (!file || file.text === text) return
    this.#files = this.#files.map((f) => (f === file ? { path: f.path, text } : f))
    this.data = this.#extractor.build(this.#files)
  }

  clear() {
    this.#generation++
    this.#files = []
    this.data = EMPTY_DATA
    this.folder = null
    this.base = null
  }

  /** TeX Live のパッケージとクラス。初回だけ調べる */
  installed(): Promise<ipc.InstalledPackages> {
    this.#installed ??= ipc.installedPackages().then(
      (found) => {
        // TeX Live が見つからなかったら、次にまた調べる
        if (found.packages.length === 0) this.#installed = null
        return found
      },
      () => {
        this.#installed = null
        return { packages: [], classes: [] }
      },
    )
    return this.#installed
  }

  /** パッケージを入れたので、次に使うときに調べ直す */
  forgetInstalled() {
    this.#installed = null
  }

  async files(): Promise<string[]> {
    return this.folder ? ipc.listFiles(this.folder).catch(() => []) : []
  }
}
