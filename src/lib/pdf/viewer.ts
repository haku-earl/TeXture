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

/** PDF を解析するワーカー。読み直すたびに作り直さないよう、アプリの間ずっと使い回す */
let worker: pdfjs.PDFWorker | null = null

/** PDF.js が実行時に読むファイル（vite.config.ts の pdfjsResources が /pdfjs/ に置く） */
const RESOURCES = '/pdfjs/'
/** 初めて開くときの拡大率 */
const DEFAULT_SCALE = 'page-width'
/** 拡大率の名前（ペインの大きさが変わったら計算し直す） */
const PRESET_SCALES = new Set(['page-width', 'page-fit', 'auto', 'page-actual'])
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
    })
    this.#linkService.setViewer(this.#viewer)

    const report = () => this.#events.onState(this.state)
    eventBus.on('pagechanging', report)
    eventBus.on('scalechanging', report)
    eventBus.on('pagesinit', report)

    container.addEventListener('click', this.#handleClick, { capture: true })
    container.addEventListener('wheel', this.#handleWheel, { passive: false })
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
    // 最初の矩形が表示領域の上から 1/3 の位置に来るようにする
    const top = pageBox.top - containerBox.top + div.clientTop + r.top
    this.#container.scrollTop += top - this.#container.clientHeight / 3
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

  destroy() {
    this.#loadId++
    this.#resizeObserver.disconnect()
    cancelAnimationFrame(this.#resizeFrame)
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
    if (!e.ctrlKey) return
    e.preventDefault()
    if (e.deltaY !== 0) this.zoom(e.deltaY < 0 ? 1 : -1, [e.clientX, e.clientY])
  }

  /** ペインの大きさが変わったら、「幅に合わせる」などの拡大率を計算し直す */
  #handleResize() {
    cancelAnimationFrame(this.#resizeFrame)
    this.#resizeFrame = requestAnimationFrame(() => {
      const value = this.#viewer.currentScaleValue
      if (this.loaded && PRESET_SCALES.has(value)) this.#viewer.currentScaleValue = value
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
