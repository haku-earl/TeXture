// PDF プレビューと SyncTeX の操作（SPEC.md §4.3）。
// どの PDF を表示するかを決め、ビルド後の再読込・順方向検索・逆方向検索を行う。表示そのものは viewer.ts。

import type { BuildController } from '../build/build.svelte'
import * as ipc from '../ipc'
import { basename, dirname, isEditable, samePath } from '../paths'
import type { Doc, Workspace } from '../workspace.svelte'
import { locateLine } from './forwardMatch'
import { findLandmarks, scrollTarget, type Landmarks } from './scrollSync'
import { flattenLine, inputsNear, refineSourcePosition, resolveInput } from './sourceMatch'
import { ANCHOR_RATIO, type InverseTarget, type PdfView, type ViewState } from './viewer'

/** 知らせを出しておく時間 [ms] */
const NOTICE_DURATION = 4000
/** カーソルの追従: 行が変わってから順方向検索するまでの時間 [ms] */
const FOLLOW_DELAY = 300
/** 逆方向検索でエディタへ飛んだ直後は、カーソルの追従で PDF を動かさない [ms] */
const FOLLOW_PAUSE_AFTER_INVERSE = 1000

export class PdfController {
  /** 表示している PDF */
  path = $state<string | null>(null)
  /** その PDF のルートファイル */
  root = $state<string | null>(null)
  /** ページ・拡大率（ペインのツールバーに出す） */
  view = $state.raw<ViewState | null>(null)
  /** PDF を表示できないときの理由 */
  error = $state<string | null>(null)
  /** しばらく出しておく知らせ（SyncTeX で見つからないなど） */
  notice = $state<string | null>(null)
  /** 設定 pdf.sync_on_cursor: カーソルの行が変わるたびに順方向検索する */
  syncOnCursor = false
  /** 設定 pdf.sync_on_scroll: エディタのスクロールに PDF を追従させる */
  syncOnScroll = false

  readonly #ws: Workspace
  readonly #build: BuildController
  /** PDF タブを前に出す */
  readonly #onShow: () => void
  #pdfView: PdfView | null = null
  /** 読み込み中の PDF（順方向検索はこれを待ってからハイライトする） */
  #loading: Promise<boolean> = Promise.resolve(false)
  #noticeTimer: ReturnType<typeof setTimeout> | undefined
  #followTimer: ReturnType<typeof setTimeout> | undefined
  #followPausedUntil = 0
  /** 最後に調べたファイルとそのルートファイル（スクロールのたびに調べ直さないため） */
  #rootOf: { path: string; root: string } | null = null
  /** スクロールの追従: 位置を求める必要があるファイル（求めている間に続けてスクロールしたら最後のものだけ使う） */
  #scrolled: Doc | null = null
  #following = false
  /** スクロールの追従で求めた、ソースの行の PDF での位置。PDF を読み直したら捨てる */
  #positions = new Map<string, ipc.PdfRect[]>()
  /** 最後に調べた内容（書き換わるまで調べ直さない）と、その図の範囲など */
  #landmarks: { text: Doc['savedDoc']; marks: Landmarks } | null = null

  constructor(ws: Workspace, build: BuildController, options: { onShow: () => void }) {
    this.#ws = ws
    this.#build = build
    this.#onShow = options.onShow
  }

  /** ビューアができた（または消えた）とき。表示する PDF が決まっていれば読み込む */
  attach(view: PdfView | null) {
    this.#pdfView = view
    if (view && this.path) this.#load(false)
  }

  /** フォルダを開き直したとき */
  reset() {
    this.path = null
    this.root = null
    this.error = null
    this.view = null
    this.#rootOf = null
    this.#positions = new Map()
    this.#pdfView?.clear()
  }

  /** ビルドが終わったとき: PDF が更新されていれば、位置と拡大率を保って読み直す */
  handleBuildFinished(e: ipc.BuildFinished, root: string) {
    if (!e.pdf) return
    if (e.pdfUpdated || !this.path || !samePath(this.path, e.pdf)) this.#show(root, e.pdf)
    // ビルドのときにルートファイルを選んだ場合など、開いているファイルのルートファイルが変わっていることがある
    if (this.#ws.activePath) this.followActive(this.#ws.activePath)
  }

  /** 開いているファイルが変わったとき: そのルートファイルの PDF がまだ表示されていなければ表示する */
  async followActive(path: string) {
    try {
      const root = await this.#build.findRoot(path, false)
      if (root) this.#rootOf = { path, root }
      if (!root || (this.root && samePath(root, this.root))) return
      const pdf = await ipc.pdfPathFor(root, this.#build.recipe)
      if (pdf && path === this.#ws.activePath) this.#show(root, pdf)
    } catch {
      // ルートファイルが決まらないだけなら何もしない（ビルドや順方向検索のときに知らせる）
    }
  }

  /** カーソルの行が変わったとき（設定で追従が有効なら、少し待ってから順方向検索する） */
  handleCursorLine(doc: Doc) {
    if (!this.syncOnCursor || doc !== this.#ws.active) return
    clearTimeout(this.#followTimer)
    this.#followTimer = setTimeout(() => {
      this.#followTimer = undefined
      if (Date.now() >= this.#followPausedUntil && doc === this.#ws.active) {
        this.forwardSearch(doc, true)
      }
    }, FOLLOW_DELAY)
  }

  /** エディタがスクロールしたとき（設定で追従が有効なら、PDF も対応する位置へスクロールする） */
  async handleEditorScroll(doc: Doc) {
    if (!this.syncOnScroll) return
    this.#scrolled = doc
    if (this.#following) return
    this.#following = true
    try {
      // synctex の結果を待つ間のスクロールはまとめ、最後の位置に必ず合わせる
      while (this.#scrolled) {
        const next = this.#scrolled
        this.#scrolled = null
        await this.#alignTo(next)
      }
    } finally {
      this.#following = false
    }
  }

  /** エディタで上から ANCHOR_RATIO の高さにある行を、PDF でも同じ高さに出す */
  async #alignTo(doc: Doc) {
    // カーソルの追従が控えているとき（矢印キーで画面が動いたなど）は、そちらに任せる
    if (doc !== this.#ws.active || this.#followTimer !== undefined || Date.now() < this.#followPausedUntil) return
    const pdf = this.path
    // 表示中の PDF に含まれるファイルだけ（別の PDF への切り替えは followActive が行う）
    if (!pdf || !this.root || this.#rootOf?.path !== doc.path || !samePath(this.#rootOf.root, this.root)) return
    const position = doc.positionAt(ANCHOR_RATIO)
    const text = doc.current.doc
    if (this.#landmarks?.text !== text) this.#landmarks = { text, marks: findLandmarks(text.toJSON()) }
    const target = position && scrollTarget(this.#landmarks.marks, position.line, position.fraction)
    if (!target) return
    const { line, fraction, picture } = target
    const key = `${doc.path}\n${line}\n${text.line(line).text}`
    const positions = this.#positions
    let rects = positions.get(key)
    if (!rects) {
      // この PDF に含まれないファイルなどでは追従しないだけで、知らせは出さない
      const boxes = await ipc.synctexForward(pdf, doc.path, line).catch(() => [])
      await this.#loading
      if (boxes.length === 0) rects = []
      else if (picture) rects = [boxes.reduce((a, b) => (b.height > a.height ? b : a))]
      else rects = await this.#lineRects(doc, line, boxes)
      positions.set(key, rects)
      // 待っている間に PDF を読み直した
      if (positions !== this.#positions) return
    }
    this.#pdfView?.align(rects, fraction)
  }

  /**
   * 順方向検索（Ctrl+Alt+J）: カーソルの行に対応する PDF の位置を表示する。
   * `quiet` ならダイアログや知らせを出さない（カーソルの追従）
   */
  async forwardSearch(doc: Doc | null = this.#ws.active, quiet = false) {
    if (!doc) return
    const line = doc.cursorLine
    try {
      const root = await this.#build.findRoot(doc.path, !quiet)
      if (!root) return
      this.#rootOf = { path: doc.path, root }
      let pdf = this.path
      if (!pdf || !this.root || !samePath(this.root, root)) {
        pdf = await ipc.pdfPathFor(root, this.#build.recipe)
        if (!pdf) {
          if (!quiet) this.#notify('PDF がまだありません。先にビルドしてください（Ctrl+Alt+B）')
          return
        }
        this.#show(root, pdf)
      }
      if (!quiet) this.#onShow()
      const rects = await ipc.synctexForward(pdf, doc.path, line)
      await this.#loading
      if (!this.#pdfView?.loaded) return
      if (rects.length === 0) {
        if (!quiet) this.#notify(`${doc.name} の ${line} 行目に対応する位置が PDF にありません`)
        return
      }
      await this.#pdfView.reveal(await this.#lineRects(doc, line, rects))
    } catch (e) {
      if (!quiet) this.#notify(errorText(e))
    }
  }

  /**
   * 順方向検索でハイライトする矩形。synctex の箱（多く返されたものが先頭）の近くでソースの行の文字列を探し、
   * その行が組まれた範囲にする（2 行にまたがれば 2 つ）。見つからなければ synctex の最初の箱
   */
  async #lineRects(doc: Doc, line: number, rects: ipc.PdfRect[]): Promise<ipc.PdfRect[]> {
    const page = rects[0].page
    const text = doc.current.doc
    if (!this.#pdfView || line > text.lines) return [rects[0]]
    const chars = await this.#pdfView.pageChars(page)
    const anchors = rects.filter((r) => r.page === page)
    const found = locateLine(chars, flattenLine(text.line(line).text).text, anchors)
    return found ? found.map((r) => ({ page, ...r })) : [rects[0]]
  }

  /** 逆方向検索（PDF を Ctrl+クリック）: 対応するソースの行を開く */
  async inverseSearch(target: InverseTarget) {
    const pdf = this.path
    const root = this.root
    if (!pdf || !root) return
    try {
      const pos = await ipc.synctexInverse(pdf, root, target.page, target.x, target.y)
      if (!pos) {
        this.#notify('この位置に対応するソースが見つかりません')
        return
      }
      const found = await this.#refine(pos, target, dirname(root))
      if (!isEditable(basename(found.file))) {
        // 目次や参考文献など、自動で作られるファイル（.toc .bbl など）から組まれた部分
        this.#notify(`この部分は ${basename(found.file)}（自動で作られるファイル）から組まれています`)
        return
      }
      this.#followPausedUntil = Date.now() + FOLLOW_PAUSE_AFTER_INVERSE
      await this.#ws.reveal(found.file, found.line, found.column)
      this.#followPausedUntil = Date.now() + FOLLOW_PAUSE_AFTER_INVERSE
    } catch (e) {
      this.#notify(errorText(e))
    }
  }

  setView(state: ViewState) {
    this.view = state
  }

  /** `root` の PDF `path` を表示する。同じ PDF なら位置と拡大率を保って読み直す */
  #show(root: string, path: string) {
    const same = this.path !== null && samePath(this.path, path)
    this.root = root
    this.path = path
    this.#load(same)
  }

  #load(keepView: boolean): Promise<boolean> {
    const view = this.#pdfView
    const path = this.path
    if (!view || !path) return this.#loading
    this.#positions = new Map()
    this.#loading = (async () => {
      try {
        const data = await ipc.readBinaryFile(path)
        const shown = await view.load(data, keepView)
        if (shown) this.error = null
        return shown
      } catch (e) {
        if (path === this.path) this.error = `PDF を表示できません: ${errorText(e)}`
        return false
      }
    })()
    return this.#loading
  }

  /**
   * synctex の結果を、クリックした位置の前後の文字列で補正する（和文の段落では段落の終わりの行が返りがちなため）。
   * 返ったファイルで見つからなければ、その行より上で \input されたファイルの末尾を探す
   * （分割したファイルの最後の段落は、親ファイルの \end{document} などの行で閉じられるため）
   */
  async #refine(pos: ipc.SourcePos, target: InverseTarget, rootDir: string) {
    const fallback = { file: pos.file, line: pos.line, column: 0 }
    const lines = await this.#sourceLines(pos.file)
    if (!lines || (!target.before && !target.after)) return fallback
    const hit = refineSourcePosition(lines, pos.line, target.before, target.after)
    if (hit) return { file: pos.file, ...hit }
    for (const name of inputsNear(lines, pos.line)) {
      const file = resolveInput(rootDir, name)
      const sub = await this.#sourceLines(file)
      const subHit = sub && refineSourcePosition(sub, sub.length, target.before, target.after)
      if (subHit) return { file, ...subHit }
    }
    return fallback
  }

  /** ソースの行（開いていれば編集中の内容） */
  async #sourceLines(path: string): Promise<string[] | null> {
    const doc = this.#ws.findDoc(path)
    if (doc) return doc.current.doc.toJSON()
    try {
      return (await ipc.readTextFile(path)).text.split('\n')
    } catch {
      return null
    }
  }

  #notify(text: string) {
    this.notice = text
    clearTimeout(this.#noticeTimer)
    this.#noticeTimer = setTimeout(() => (this.notice = null), NOTICE_DURATION)
  }
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}
