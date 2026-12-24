// PDF.js のビューア（SPEC.md §4.3）。pdfjs-dist の PDFViewer（ページの遅延描画・テキスト層・リンク）を包み、
// 位置を保った再読込、SyncTeX のハイライト、Ctrl+クリックの位置の取得を足したもの。

import * as pdfjs from 'pdfjs-dist'
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import 'pdfjs-dist/web/pdf_viewer.css'
import type { PdfRect } from '../ipc'
import { synctexRectToView, viewToSynctex, type Transform, type ViewBox } from './coords'
import { pageChars, type PageChar, type TextItemLike } from './forwardMatch'

pdfjs.GlobalWorkerOptions.workerSrc = workerSrc

// pdf_viewer.mjs は globalThis.pdfjsLib（pdfjs-dist を読み込むと設定される）を使うので、その後に読み込む
const viewerLib = import('pdfjs-dist/web/pdf_viewer.mjs')

/** 等倍の画面でも、この倍率で描いてから縮めて表示する（小さい文字の細い線が欠けないように） */
const SUPERSAMPLE = 2
/** 1 ページの画像の画素数の上限。超える拡大率では、PDF.js が見えている範囲だけを細かく描く */
const MAX_CANVAS_PIXELS = 2 ** 24
// PDF.js は描く細かさをここから得る（変えるための設定は無い）。高精細の画面では、画面の画素に合わせるだけで足りる
Object.defineProperty(pdfjs.OutputScale, 'pixelRatio', {
  configurable: true,
  get: () => (window.devicePixelRatio < 2 ? window.devicePixelRatio * SUPERSAMPLE : window.devicePixelRatio),
})

/** PDF を解析するワーカー。読み直すたびに作り直さないよう、アプリの間ずっと使い回す */
let worker: pdfjs.PDFWorker | null = null

/** PDF.js が実行時に読むファイル（vite.config.ts の pdfjsResources が /pdfjs/ に置く） */
const RESOURCES = '/pdfjs/'
/** 初めて開くときの拡大率 */
const DEFAULT_SCALE = 'page-width'
/** 拡大率の名前（ペインの大きさが変わったら計算し直す） */
const PRESET_SCALES = new Set(['page-width', 'page-fit', 'auto', 'page-actual'])
/** ソースに対応する位置を、表示領域の上からどの高さに出すか（0〜1）。スクロールの追従ではエディタ側もこの高さの行を使う */
export const ANCHOR_RATIO = 1 / 3
/** スクロールの追従で行き先に近づく速さ（残りの距離が約 1/3 になるまでの時間 [ms]） */
const GLIDE_TIME = 60
/** 前後の文字列として取り出す長さ（逆方向検索の補正に使う） */
const CONTEXT_LENGTH = 20

/** Ctrl+クリックした位置（逆方向検索に使う） */
export interface InverseTarget {
  page: number
  /** synctex の座標（bp、ページの左上が原点） */
  x: number
  y: number
  /** クリックした位置の前後の文字列（テキスト層から。文字の上でなければ空） */
  before: string
  after: string
}

export interface ViewState {
  page: number
  pages: number
  /** 実際の拡大率（1 = 100%） */
  scale: number
  /** 'page-width' などの名前、または数値の文字列 */
  scaleValue: string
}

export interface PdfViewEvents {
  onInverse: (target: InverseTarget) => void
  onState: (state: ViewState) => void
}

type ViewerLib = Awaited<typeof viewerLib>
type Viewer = InstanceType<ViewerLib['PDFViewer']>
type LinkService = InstanceType<ViewerLib['PDFLinkService']>

interface PageViewLike {
  div: HTMLDivElement
  viewport: { transform: number[]; viewBox: number[]; width: number; height: number }
  pdfPage: pdfjs.PDFPageProxy | null
  setPdfPage(page: pdfjs.PDFPageProxy): void
}

export class PdfView {
  readonly #container: HTMLDivElement
  readonly #events: PdfViewEvents
  readonly #viewer: Viewer
  readonly #linkService: LinkService
  #document: pdfjs.PDFDocumentProxy | null = null
  /** ページの文字（順方向検索の補正に使う）。読み直したら捨てる */
  #chars = new Map<number, Promise<PageChar[]>>()
  #loadId = 0
  #resizeFrame = 0
  /** スクロールの追従の行き先と、動かしている requestAnimationFrame（動いていなければ 0） */
  #glideTarget = 0
  #glideFrame = 0
  /** 隠れている間（TikZ タブの表示中）に求められた位置。表示されたら合わせる */
  #pendingAlign: { rects: readonly PdfRect[]; fraction: number } | null = null
  readonly #resizeObserver: ResizeObserver

  private constructor(container: HTMLDivElement, lib: ViewerLib, events: PdfViewEvents) {
    this.#container = container
    this.#events = events
    const eventBus = new lib.EventBus()
    this.#linkService = new lib.PDFLinkService({ eventBus })
    // 外部リンク（URL）はアプリの画面が移動してしまうので開かない（ツールチップに URL が出る）
    this.#linkService.externalLinkEnabled = false
    this.#viewer = new lib.PDFViewer({
      container,
      viewer: container.firstElementChild as HTMLDivElement,
      eventBus,
      linkService: this.#linkService,
      maxCanvasPixels: MAX_CANVAS_PIXELS,
    })
    this.#linkService.setViewer(this.#viewer)

    const report = () => this.#events.onState(this.state)
    eventBus.on('pagechanging', report)
    eventBus.on('scalechanging', report)
    eventBus.on('pagesinit', report)

    container.addEventListener('click', this.#handleClick, { capture: true })
    container.addEventListener('wheel', this.#handleWheel, { passive: false })
    container.addEventListener('pointerdown', this.#stopGlide)
    this.#resizeObserver = new ResizeObserver(() => this.#handleResize())
    this.#resizeObserver.observe(container)
  }

  /** `container` は position: absolute で、子に空の div（ページを入れるところ）を1つ持つこと */
  static async create(container: HTMLDivElement, events: PdfViewEvents): Promise<PdfView> {
    return new PdfView(container, await viewerLib, events)
  }

  get state(): ViewState {
    return {
      page: this.#viewer.currentPageNumber,
      pages: this.#viewer.pagesCount,
      scale: this.#viewer.currentScale,
      scaleValue: this.#viewer.currentScaleValue,
    }
  }

  /** TikZ タブを表示している間は隠れていて、大きさが無い */
  get #hidden(): boolean {
    return this.#container.clientWidth === 0
  }

  get loaded(): boolean {
    return this.#document !== null
  }

  /**
   * PDF を表示する。`keepView` ならスクロール位置と拡大率を保つ（再ビルド後の再読込）。
   * 読み込み中に次の load が呼ばれたら、古いほうは捨てる（false を返す）
   */
  async load(data: ArrayBuffer, keepView: boolean): Promise<boolean> {
    const id = ++this.#loadId
    worker ??= new pdfjs.PDFWorker()
    const task = pdfjs.getDocument({
      data,
      worker,
      cMapUrl: `${RESOURCES}cmaps/`,
      standardFontDataUrl: `${RESOURCES}standard_fonts/`,
      wasmUrl: `${RESOURCES}wasm/`,
      iccUrl: `${RESOURCES}iccs/`,
    })
    const document = await task.promise
    if (id !== this.#loadId) {
      await document.loadingTask.destroy()
      return false
    }
    const saved =
      keepView && this.#document
        ? {
            scale: this.#viewer.currentScaleValue,
            top: this.#container.scrollTop,
            left: this.#container.scrollLeft,
          }
        : null
    const old = this.#document
    this.#document = document
    this.#stopGlide()
    this.#pendingAlign = null
    this.#chars.clear()

    const pagesInit = new Promise<void>((resolve) =>
      this.#viewer.eventBus.on('pagesinit', () => resolve(), { once: true }),
    )
    this.#viewer.setDocument(document)
    this.#linkService.setDocument(document)
    await pagesInit
    if (id === this.#loadId) {
      this.#viewer.currentScaleValue = saved?.scale ?? DEFAULT_SCALE
      if (saved) {
        this.#container.scrollTop = saved.top
        this.#container.scrollLeft = saved.left
      }
    }
    await old?.loadingTask.destroy()
    return id === this.#loadId
  }

  /** 何も表示しない */
  async clear() {
    this.#loadId++
    const old = this.#document
    this.#document = null
    this.#stopGlide()
    this.#pendingAlign = null
    this.#chars.clear()
    this.#viewer.setDocument(null as unknown as pdfjs.PDFDocumentProxy)
    this.#linkService.setDocument(null)
    await old?.loadingTask.destroy()
  }

  /** 拡大率を変える（'page-width' などの名前か、数値の文字列） */
  setScale(value: string) {
    if (this.loaded) this.#viewer.currentScaleValue = value
  }

  /** 段階的に拡大（正）・縮小（負）する */
  zoom(steps: number, origin?: [number, number]) {
    if (this.loaded) this.#viewer.updateScale({ steps, origin, drawingDelay: 400 })
  }

  /** ページ `page`（1 から）の文字と位置（synctex の座標） */
  pageChars(page: number): Promise<PageChar[]> {
    const document = this.#document
    if (!document || page < 1 || page > document.numPages) return Promise.resolve([])
    let chars = this.#chars.get(page)
    if (!chars) {
      chars = (async () => {
        const pdfPage = await document.getPage(page)
        const content = await pdfPage.getTextContent()
        const items = content.items.filter((item): item is TextItemLike & typeof item => 'str' in item)
        return pageChars(items, pdfPage.view as unknown as ViewBox)
      })().catch(() => [])
      this.#chars.set(page, chars)
    }
    return chars
  }

  /**
   * 順方向検索の結果を表示する: 最初の矩形が見えるようにスクロールし、すべての矩形を半透明でハイライトする（1.5 秒で消える）。
   * 矩形はすべて同じページにあること
   */
  async reveal(rects: readonly PdfRect[]) {
    const first = rects[0]
    const pageView = first && this.#pageView(first.page)
    if (!pageView || !this.#document) return
    if (this.#hidden) {
      this.#pendingAlign = { rects, fraction: 0 }
      return
    }
    // まだ読み込んでいないページは、初めて表示されたときに PDF.js が中身を消して作り直す（setPdfPage → reset）。
    // ハイライトが消えないよう、先に読み込んでおく（PDFViewer が見えたページに行うのと同じ処理）
    if (!pageView.pdfPage) {
      const page = await this.#document.getPage(first.page)
      if (!pageView.pdfPage) pageView.setPdfPage(page)
    }
    const { transform, viewBox, width, height } = pageView.viewport
    const toView = (rect: PdfRect) =>
      synctexRectToView(transform as unknown as Transform, viewBox as unknown as ViewBox, rect)
    const r = toView(first)
    const div = pageView.div
    const pageBox = div.getBoundingClientRect()
    const containerBox = this.#container.getBoundingClientRect()
    this.#stopGlide()
    this.#container.scrollTop = this.#scrollTopFor(pageView, r.top)
    const left = pageBox.left - containerBox.left + div.clientLeft + r.left
    if (left < 0 || left + r.width > this.#container.clientWidth) {
      this.#container.scrollLeft += left - 16
    }

    for (const rect of rects) {
      const v = toView(rect)
      const mark = document.createElement('div')
      mark.className = 'synctex-highlight'
      // 拡大率が変わっても位置がずれないよう、ページに対する割合で置く
      Object.assign(mark.style, {
        left: `${(v.left / width) * 100}%`,
        top: `${(v.top / height) * 100}%`,
        width: `${(v.width / width) * 100}%`,
        height: `${(v.height / height) * 100}%`,
      })
      mark.addEventListener('animationend', () => mark.remove())
      div.append(mark)
    }
  }

  /**
   * エディタのスクロールに合わせる: `rects`（同じページ）の上端から `fraction`（0〜1）進んだところが、
   * 表示領域の ANCHOR_RATIO の高さに来るようにスクロールする（ハイライトは出さない）
   */
  align(rects: readonly PdfRect[], fraction: number) {
    const pageView = rects.length > 0 ? this.#pageView(rects[0].page) : null
    if (!pageView) return
    if (this.#hidden) {
      this.#pendingAlign = { rects, fraction }
      return
    }
    const { transform, viewBox } = pageView.viewport
    const views = rects.map((rect) =>
      synctexRectToView(transform as unknown as Transform, viewBox as unknown as ViewBox, rect),
    )
    const top = Math.min(...views.map((v) => v.top))
    const bottom = Math.max(...views.map((v) => v.top + v.height))
    this.#glideTo(this.#scrollTopFor(pageView, top + (bottom - top) * fraction))
  }

  /**
   * `top` まで滑らかにスクロールする。動いている間に呼ばれたら、止まらずに行き先だけを変える
   * （scrollTo の behavior: 'smooth' は、行き先を変えるたびに動き出しからやり直しになり、連続したスクロールで止まって見える）
   */
  #glideTo(top: number) {
    this.#glideTarget = Math.min(Math.max(0, top), this.#container.scrollHeight - this.#container.clientHeight)
    if (this.#glideFrame) return
    let current = this.#container.scrollTop
    let last = performance.now()
    const step = (now: number) => {
      const rest = this.#glideTarget - current
      if (Math.abs(rest) < 1) {
        this.#container.scrollTop = this.#glideTarget
        this.#glideFrame = 0
        return
      }
      current += rest * (1 - Math.exp(-Math.max(0, now - last) / GLIDE_TIME))
      last = now
      this.#container.scrollTop = current
      this.#glideFrame = requestAnimationFrame(step)
    }
    this.#glideFrame = requestAnimationFrame(step)
  }

  #stopGlide = () => {
    cancelAnimationFrame(this.#glideFrame)
    this.#glideFrame = 0
  }

  /** ページの上端から `y` px のところが、表示領域の ANCHOR_RATIO の高さに来るスクロール位置 */
  #scrollTopFor(pageView: PageViewLike, y: number): number {
    const pageTop = pageView.div.getBoundingClientRect().top - this.#container.getBoundingClientRect().top
    const offset = pageTop + pageView.div.clientTop + y
    return this.#container.scrollTop + offset - this.#container.clientHeight * ANCHOR_RATIO
  }

  destroy() {
    this.#loadId++
    this.#resizeObserver.disconnect()
    cancelAnimationFrame(this.#resizeFrame)
    this.#stopGlide()
    this.#container.removeEventListener('pointerdown', this.#stopGlide)
    this.#container.removeEventListener('click', this.#handleClick, { capture: true })
    this.#container.removeEventListener('wheel', this.#handleWheel)
    this.#document?.loadingTask.destroy()
    this.#document = null
  }

  #pageView(page: number): PageViewLike | null {
    if (!this.loaded || page < 1 || page > this.#viewer.pagesCount) return null
    return this.#viewer.getPageView(page - 1) as PageViewLike
  }

  /** Ctrl+クリック: 逆方向検索。リンクの上でもリンクは開かない */
  #handleClick = (e: MouseEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.button !== 0) return
    const pageDiv = (e.target as Element).closest<HTMLElement>('.page[data-page-number]')
    if (!pageDiv) return
    e.preventDefault()
    e.stopPropagation()
    const page = Number(pageDiv.dataset.pageNumber)
    const pageView = this.#pageView(page)
    if (!pageView) return
    const box = pageDiv.getBoundingClientRect()
    const p = viewToSynctex(
      pageView.viewport.transform as unknown as Transform,
      pageView.viewport.viewBox as unknown as ViewBox,
      { x: e.clientX - box.left - pageDiv.clientLeft, y: e.clientY - box.top - pageDiv.clientTop },
    )
    this.#events.onInverse({ page, x: p.x, y: p.y, ...textAround(e, pageDiv) })
  }

  /** Ctrl+ホイール: マウスの位置を中心に拡大・縮小 */
  #handleWheel = (e: WheelEvent) => {
    this.#stopGlide()
    if (!e.ctrlKey) return
    e.preventDefault()
    if (e.deltaY !== 0) this.zoom(e.deltaY < 0 ? 1 : -1, [e.clientX, e.clientY])
  }

  /** ペインの大きさが変わったら、「幅に合わせる」などの拡大率を計算し直す */
  #handleResize() {
    cancelAnimationFrame(this.#resizeFrame)
    this.#resizeFrame = requestAnimationFrame(() => {
      // TikZ タブを表示している間は大きさが 0 になる。ここで計算し直すと、戻したときに位置が失われる
      if (this.#hidden) return
      const value = this.#viewer.currentScaleValue
      if (this.loaded && PRESET_SCALES.has(value)) this.#viewer.currentScaleValue = value
      const pending = this.#pendingAlign
      this.#pendingAlign = null
      if (pending) this.align(pending.rects, pending.fraction)
    })
  }
}

/** クリックした位置の前後の文字列をテキスト層から取り出す。文字の上でなければ空 */
function textAround(e: MouseEvent, pageDiv: HTMLElement): { before: string; after: string } {
  const none = { before: '', after: '' }
  const layer = pageDiv.querySelector('.textLayer')
  const position = document.caretPositionFromPoint?.(e.clientX, e.clientY)
  const node = position?.offsetNode
  if (!layer || !node || node.nodeType !== Node.TEXT_NODE || !layer.contains(node)) return none
  // 文字の無いところでは近くの文字の位置が返るので、その文字の箱の中かを確かめる
  const box = node.parentElement?.getBoundingClientRect()
  const margin = 2
  if (
    !box ||
    e.clientX < box.left - margin ||
    e.clientX > box.right + margin ||
    e.clientY < box.top - margin ||
    e.clientY > box.bottom + margin
  ) {
    return none
  }
  let text = ''
  let at = -1
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n === node) at = text.length + position.offset
    text += (n as Text).data
  }
  if (at < 0) return none
  return {
    before: text.slice(Math.max(0, at - CONTEXT_LENGTH), at),
    after: text.slice(at, at + CONTEXT_LENGTH),
  }
}
