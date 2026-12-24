// TikZ パネルの状態（SPEC.md §4.7）。カーソルのある図をコンパイルし、クリックした座標を挿入する。

import { isolateHistory } from '@codemirror/commands'
import { indentUnit } from '@codemirror/language'
import type { Text } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import type { BuildController } from '../build/build.svelte'
import { maskSource } from '../editor/completion/mask'
import {
  coordinateAt,
  findPictures,
  frameAt,
  hasOwnTransform,
  parenthesesAround,
  type Picture,
  pictureAt,
} from '../editor/tikzDetect'
import { insertCommand } from '../editor/tikzInsert'
import * as ipc from '../ipc'
import type { Doc, Workspace } from '../workspace.svelte'
import {
  type Affine,
  apply,
  type Box,
  displayArea,
  formatCoordinate,
  locate,
  type Point,
  PT_PER_CM,
  snap,
  stepsFor,
  texToView,
  userToView,
  viewBoxOf,
  withArea,
} from './geometry'
import { fitScale, formatRatio, formatScale, type Measured, readScale, type ScaleOption } from './scale'
import { drawCommand, type Outline, outlineOf, polylinePath, type ShapeKind, shapePath, type ShapeSettings } from './shapes'
import { bodyDefinitions, buildPreamble, instrument } from './source'

/** 編集が止まってからコンパイルするまでの時間 [ms] */
const EDIT_DELAY = 500
/** 別の図へカーソルを移したとき */
const MOVE_DELAY = 150
/** 覚えておく結果の数（図の間を行き来したとき、すぐ表示する） */
const CACHE_SIZE = 20

const SETTINGS_KEY = 'texture.tikz'

/** グリッドと刻みの選択肢 [cm] */
export const STEPS: { value: number; label: string }[] = [
  { value: 1, label: '1cm' },
  { value: 0.5, label: '0.5cm' },
  { value: 0.1, label: '1mm' },
]

/** 表示中の図 */
export interface Drawing {
  /** 表示範囲を広げた SVG の URL */
  url: string
  area: Box
  /** TikZ の原点の、SVG での位置。描き直しても、ここが動かないように表示する */
  origin: Point
  /** TeX の位置 → SVG。対応が分からなければ null */
  tex: Affine | null
  frames: Record<number, ipc.TikzFrame>
  /** scope の数。編集で変わったら、番号と座標系が対応しない */
  scopes: number
  /** どの図か（ファイルと、その中の順番） */
  owner: string
  /** コンパイルした文書 */
  doc: Text
  /** コンパイルしたときの scale と図の幅。scale を変えられない図や、幅が分からない図では null */
  measured: Measured | null
}

/** 「幅に合わせる」の途中。文字の大きさは変わらないので、描き直して測りながら近づける */
interface Fitting {
  owner: string
  auto: boolean
  /** 始める前の scale */
  start: number
  previous: Measured | null
  count: number
}
/** 描き直す回数の上限 */
const MAX_FITS = 4

/** カーソルのある図 */
interface Found {
  doc: Doc
  text: string
  masked: string
  pictures: Picture[]
  picture: Picture
  head: number
  owner: string
}

/** カーソルのある場所の座標系 */
interface Place {
  view: Affine
  frame: ipc.TikzFrame
}

interface Settings extends ShapeSettings {
  /** グリッドの間隔 [cm]。0 なら出さない */
  grid: number
  /** 座標の刻み [cm] */
  snap: number
  /** 実寸で書くときの、座標の 1 の長さ */
  unit: 'mm' | 'cm'
  /** 図の幅の目標 [cm] */
  width: number
  /** 目標の幅を超えた図を、自動で縮める */
  auto: boolean
  /** 描いた図形に付ける、\draw[...] の中身 */
  options: string
}

const DEFAULT_SETTINGS: Settings = {
  grid: 1,
  snap: 0.5,
  unit: 'mm',
  width: 12,
  auto: false,
  shape: 'line',
  rectangle: 'corners',
  circle: 'center',
  options: '',
}

function loadSettings(): Settings {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export class TikzController {
  drawing = $state.raw<Drawing | null>(null)
  busy = $state(false)
  /** 表示中の図がコンパイルできなかった理由。`line` はファイルの行 */
  problems = $state.raw<ipc.Problem[]>([])
  /** TeX を起動できないなど */
  failure = $state<string | null>(null)
  /** カーソルが図の中にあるか */
  inside = $state(false)
  /** カーソルのある場所の座標系。null なら座標も図形も入れられず、`blocked` がその理由 */
  place = $state.raw<Place | null>(null)
  /** 座標を入れられるか。命令そのものに shift などがあれば、次の行に足す図形だけを描ける */
  pickable = $state(false)
  blocked = $state<string | null>(null)
  /** カーソルのある座標の、SVG での位置 */
  marker = $state.raw<Point | null>(null)
  settings = $state<Settings>(loadSettings())
  /** カーソルのある図の scale。null なら変えられず、`scaleNote` がその理由 */
  scale = $state.raw<number | null>(null)
  scaleNote = $state<string | null>(null)
  /** 設定ファイルの [tikz] preamble */
  preamble = ''

  readonly #ws: Workspace
  readonly #build: BuildController
  #visible = false
  #timer: ReturnType<typeof setTimeout> | undefined
  /** 図の中身が同じなら、もう一度コンパイルしない */
  #current: string | null = null
  #cache = new Map<string, ipc.TikzOutcome>()
  #generation = 0
  /** 最後に調べた文書と、その中の図 */
  #parsed: { doc: Text; text: string; masked: string; pictures: Picture[] } | null = null
  #owner: string | null = null
  #fitting: Fitting | null = null
  /** 自動で変える前の scale（図ごと）。利用者がこの値に戻したら、その図の自動調整をやめる */
  #autoFrom = new Map<string, Set<number>>()
  /** 自動調整をやめた図と、その理由 */
  #paused = new Map<string, string>()

  constructor(ws: Workspace, build: BuildController) {
    this.#ws = ws
    this.#build = build
  }

  /** パネルが表示されたか、隠れたか。隠れている間はコンパイルしない */
  setVisible(visible: boolean) {
    this.#visible = visible
    if (visible) this.refresh()
    else this.#stop()
  }

  saveSettings() {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings))
  }

  /** 設定、または図が読み込むファイル（.sty や画像）が変わった */
  invalidate() {
    this.#cache.clear()
    this.#current = null
    this.refresh()
  }

  setPreamble(preamble: string) {
    if (this.preamble === preamble) return
    this.preamble = preamble
    this.invalidate()
  }

  /** フォルダを開き直した */
  reset() {
    this.#stop()
    this.#cache.clear()
    this.#show(null)
    this.#owner = null
    this.inside = false
    this.#fitting = null
    this.#resumeAuto()
    this.#updateCursor(null)
  }

  #stop() {
    clearTimeout(this.#timer)
    this.#generation++
    this.#current = null
    if (this.busy) void ipc.cancelTikz()
    this.busy = false
  }

  /** ファイルの切り替え、編集、カーソルの移動があった */
  refresh(edited = false) {
    if (!this.#visible) return
    const doc = this.#ws.active
    const found = doc && this.#locate(doc)
    this.inside = !!found
    this.#updateCursor(found)
    if (!found) {
      // ほかのファイル（ルートファイルなど）を編集して戻ってきたら、調べ直す
      this.#owner = null
      return
    }
    const moved = found.owner !== this.#owner
    this.#owner = found.owner
    if (!edited && !moved && this.#current !== null) return
    clearTimeout(this.#timer)
    this.#timer = setTimeout(() => this.#render(), edited ? EDIT_DELAY : MOVE_DELAY)
  }

  /** カーソルのある図。無ければ null */
  #locate(doc: Doc): Found | null {
    if (/\.bib$|latexmkrc$/i.test(doc.path)) return null
    const content = doc.current.doc
    if (this.#parsed?.doc !== content) {
      const text = content.toString()
      const masked = maskSource(text)
      this.#parsed = { doc: content, text, masked, pictures: findPictures(masked) }
    }
    const { text, masked, pictures } = this.#parsed
    const { head } = doc.current.selection.main
    const picture = pictureAt(pictures, head)
    if (!picture) return null
    return { doc, text, masked, pictures, picture, head, owner: `${doc.path}\n${pictures.indexOf(picture)}` }
  }

  #updateCursor(found: Found | null) {
    this.place = null
    this.pickable = false
    this.marker = null
    this.blocked = null
    const drawing = this.drawing
    const scale = found && this.#scaleOf(found)
    this.scale = scale && typeof scale !== 'string' ? scale.value : null
    const paused = found ? this.#paused.get(found.owner) : undefined
    this.scaleNote = typeof scale === 'string' ? scale : (paused ?? null)
    if (!found) {
      this.blocked = 'カーソルを tikzpicture の中に置いてください'
      return
    }
    // 別の図を表示している間（コンパイル中）は、理由を出さずに待つ
    if (!drawing || drawing.owner !== found.owner) return
    const { picture, masked, head } = found
    const id = frameAt(picture, head)
    if (id === null) {
      this.blocked = picture.axes.some((a) => a.from <= head && head <= a.to)
        ? 'axis の中では座標や図形を入力できません'
        : 'カーソルを図の中身（\\begin{tikzpicture} の次の行など）に置いてください'
      return
    }
    if (!drawing.tex) {
      this.blocked = 'この図では座標の対応が分かりません'
      return
    }
    const frame = drawing.frames[id]
    if (!frame || drawing.scopes !== picture.scopes.length) return
    this.place = { view: userToView(drawing.tex, frame), frame }
    if (hasOwnTransform(masked, picture, head)) {
      this.blocked = 'この命令には shift や rotate などがあるので、座標を入力できません（ドラッグで図形は描けます）'
      return
    }
    this.pickable = true
    const line = found.doc.current.doc.lineAt(head)
    const coordinate = coordinateAt(masked.slice(line.from, line.to), head - line.from)
    if (coordinate) this.marker = locate(drawing.tex, frame, coordinate)
  }

  async #render() {
    const doc = this.#ws.active
    if (!this.#visible || !doc) return
    const generation = ++this.#generation
    const root = await this.#build.findRoot(doc.path, false).catch(() => null)
    const rootText = root && (await this.#read(root))
    if (generation !== this.#generation) return
    // 待っている間に変わっているかもしれないので、今の内容を使う
    const found = this.#ws.active && this.#locate(this.#ws.active)
    if (!found) return
    const { text, masked, pictures, picture, owner } = found

    // ルートファイルなら、プリアンブルの定義はもう入っている
    const start = /\\begin\s*\{document\}/.exec(masked)
    // 行の終わりは空白になって図をずらすので、% で消す
    const definitions = bodyDefinitions(text, masked, start ? start.index : 0, picture.from, pictures)
      .map((d) => d + '%\n')
      .join('')
    const offset = definitions.split('\n').length - 1
    const preamble = buildPreamble(rootText, this.preamble)
    const body = definitions + instrument(text, picture)
    const key = JSON.stringify([root, this.#build.recipe, preamble, body])
    // 同じ内容を表示しているか、コンパイルしている
    if (key === this.#current) return
    this.#current = key

    let outcome = this.#cache.get(key)
    if (outcome) {
      if (this.busy) void ipc.cancelTikz()
    } else {
      this.busy = true
      try {
        outcome = await ipc.renderTikz(root, this.#build.recipe, preamble, body)
      } catch (e) {
        if (this.#current !== key) return
        this.busy = false
        this.#current = null
        this.failure = String(e)
        return
      }
      // 次のコンパイルが始まっている
      if (this.#current !== key || outcome.kind === 'cancelled') return
      this.#cache.set(key, outcome)
      if (this.#cache.size > CACHE_SIZE) this.#cache.delete(this.#cache.keys().next().value!)
    }
    this.busy = false
    this.failure = null
    if (outcome.kind === 'ok') {
      this.problems = []
      this.#show(outcome, found)
    } else if (outcome.kind === 'error') {
      // 別の図の絵を残しても紛らわしい
      if (this.drawing && this.drawing.owner !== owner) this.#show(null)
      const first = text.slice(0, picture.from).split('\n').length
      this.problems = outcome.problems.map((p) => {
        const line = p.line === null || p.line <= offset ? null : first + p.line - offset - 1
        return { ...p, line, file: line === null ? null : found.doc.path }
      })
    }
    if (outcome.kind === 'ok') this.#fitDrawing()
    else if (this.#fitting) this.#giveUpFit(this.#fitting, 'この縮尺では図を描けないため、元の scale に戻しました')
    const now = this.#ws.active
    this.#updateCursor(now && this.#locate(now))
  }

  /** ファイルの中身。開いていれば、保存していない内容 */
  async #read(path: string): Promise<string | null> {
    const open = this.#ws.findDoc(path)
    if (open) return open.current.doc.toString()
    return ipc.readTextFile(path).then(
      (file) => file.text,
      () => null,
    )
  }

  #show(outcome: Extract<ipc.TikzOutcome, { kind: 'ok' }> | null, found?: Found) {
    const old = this.drawing
    const view = outcome && viewBoxOf(outcome.svg)
    if (outcome && view && found) {
      const area = displayArea(view)
      const { geometry } = outcome
      const tex = geometry && texToView(view, geometry)
      const base = geometry?.frames[0]
      const scale = this.#scaleOf(found)
      const width = geometry ? (geometry.ne[0] - geometry.sw[0]) / PT_PER_CM : 0
      this.drawing = {
        // <img> で表示すれば、図に埋め込まれたスクリプトが動くことは無い
        url: URL.createObjectURL(new Blob([withArea(outcome.svg, area)], { type: 'image/svg+xml' })),
        area,
        origin: tex && base ? apply(tex, base.o) : [view.x, view.y + view.height],
        tex,
        frames: outcome.geometry?.frames ?? {},
        scopes: found.picture.scopes.length,
        owner: found.owner,
        doc: found.doc.current.doc,
        measured: typeof scale !== 'string' && width > 0 ? { scale: scale.value, width } : null,
      }
    } else {
      this.drawing = null
      this.problems = []
      this.failure = null
    }
    if (old) URL.revokeObjectURL(old.url)
  }

  // ---- 縮尺 ----

  #scaleOf(found: Found): ScaleOption | string {
    return readScale(found.masked, found.picture)
  }

  /** カーソルのある図の scale を書き換える */
  setScale(value: number) {
    this.#fitting = null
    if (this.#owner && !this.settings.auto) this.#paused.delete(this.#owner)
    this.#writeScale(value)
  }

  #writeScale(value: number): boolean {
    const doc = this.#ws.active
    const found = doc && this.#locate(doc)
    if (!doc?.view || !found || !(value > 0) || !Number.isFinite(value)) return false
    const scale = this.#scaleOf(found)
    if (typeof scale === 'string') return false
    const insert = scale.before + formatScale(value) + scale.after
    if (scale.value === Number(formatScale(value))) return false
    doc.view.dispatch({ changes: { from: scale.from, to: scale.to, insert }, userEvent: 'input.scale' })
    return true
  }

  /** 図の幅が目標になる scale にする */
  fit() {
    const drawing = this.drawing
    if (!this.#owner || this.scale === null) return
    this.#paused.delete(this.#owner)
    this.#fitting = { owner: this.#owner, auto: false, start: this.scale, previous: null, count: 0 }
    // 編集した後でまだ描き直していなければ、描き直してから測る
    if (drawing?.owner === this.#owner && drawing.doc === this.#ws.active?.current.doc) this.#fitDrawing()
  }

  /** 自動調整の設定か、目標の幅が変わった */
  handleFitSettings() {
    this.saveSettings()
    this.#resumeAuto()
    if (this.settings.auto) this.#fitDrawing()
    const doc = this.#ws.active
    this.#updateCursor(doc && this.#locate(doc))
  }

  #resumeAuto() {
    this.#autoFrom.clear()
    this.#paused.clear()
  }

  /** 描き直した図の幅を見て、必要なら scale を変える。変えるとまた描き直され、ここに戻る */
  #fitDrawing() {
    const drawing = this.drawing
    const doc = this.#ws.active
    // 描いている間に編集されていたら、次に描き直したときに調べる
    if (!drawing || !doc?.view || drawing.doc !== doc.current.doc || drawing.owner !== this.#owner) return
    const { measured, owner } = drawing
    const target = this.settings.width
    if (this.#fitting && this.#fitting.owner !== owner) this.#fitting = null
    if (!measured || !(target > 0)) {
      this.#fitting = null
      return
    }
    if (!this.#fitting) {
      if (!this.settings.auto || measured.width <= target || this.#paused.has(owner)) return
      if (this.#autoFrom.get(owner)?.has(measured.scale)) {
        this.#paused.set(owner, 'scale を元に戻したので、この図の自動調整を止めています（「自動」を入れ直すと再開）')
        return
      }
      this.#fitting = { owner, auto: true, start: measured.scale, previous: null, count: 0 }
    }
    if (doc.view.composing) {
      // 日本語の変換中に書き換えると、入力が乱れることがある
      setTimeout(() => this.#fitDrawing(), EDIT_DELAY)
      return
    }
    const fitting = this.#fitting
    const next = fitScale(measured, target, fitting.previous)
    const fits = measured.width <= target
    // 目標に収まっていて、これ以上は近づかない（自動では拡大しない）
    const done = fits && (next === null || next === measured.scale || (fitting.auto && next > measured.scale))
    if (done) {
      this.#fitting = null
      return
    }
    if (next === null || fitting.count >= MAX_FITS) {
      if (fits) this.#fitting = null
      else this.#giveUpFit(fitting, '文字の幅などがあるため、縮尺だけでは目標の幅に収まりません')
      return
    }
    if (fitting.auto) {
      const from = this.#autoFrom.get(owner) ?? new Set()
      this.#autoFrom.set(owner, from.add(measured.scale))
    }
    this.#fitting = { ...fitting, previous: measured, count: fitting.count + 1 }
    if (!this.#writeScale(next)) this.#fitting = null
  }

  /** 目標の幅にできなかった図を、元の大きさに戻す */
  #giveUpFit(fitting: Fitting, reason: string) {
    this.#fitting = null
    // 始める前からのエラーなら、何もしていない
    if (fitting.count === 0) return
    this.#paused.set(fitting.owner, reason)
    this.#writeScale(fitting.start)
  }

  /** 実寸に対する紙の上での大きさの比（「1:2」など）。図の座標の単位が分からなければ null */
  get ratio(): string | null {
    const drawing = this.drawing
    const frame = drawing?.frames[0]
    if (!frame || !drawing.measured || this.scale === null || drawing.owner !== this.#owner) return null
    const unit = Math.hypot(frame.x[0] - frame.o[0], frame.x[1] - frame.o[1]) / PT_PER_CM / drawing.measured.scale
    return formatRatio(unit * this.scale * (this.settings.unit === 'mm' ? 10 : 1))
  }

  /** `cm` にあたる座標の刻み */
  steps(cm: number): Point | null {
    const tex = this.drawing?.tex
    return tex && this.place ? stepsFor(tex, this.place.frame, cm) : null
  }

  /** SVG の位置に最も近い刻みの座標と、その位置 */
  nearest(point: Point): { user: Point; text: string; steps: Point } | null {
    const steps = this.steps(this.settings.snap)
    const user = steps && this.place && snap(this.place.view, point, steps)
    return user && { user, text: formatCoordinate(user, steps), steps }
  }

  /** クリックした位置の座標をカーソルの位置に入れる。座標の中にカーソルがあれば、その座標を置き換える */
  insert(point: Point) {
    const view = this.#ws.active?.view
    const picked = this.nearest(point)
    if (!view || !picked || !this.pickable) return
    const { main } = view.state.selection
    const line = view.state.doc.lineAt(main.head)
    const around = main.empty ? parenthesesAround(line.text, main.head - line.from) : null
    const from = around ? line.from + around.from : main.from
    const to = around ? line.from + around.to : main.to
    view.dispatch({
      changes: { from, to, insert: picked.text },
      selection: { anchor: from + picked.text.length },
      effects: EditorView.scrollIntoView(from),
      userEvent: 'input.tikz',
    })
    view.focus()
  }

  // ---- 図形 ----

  /** `start`（TikZ の座標）から `end`（SVG の位置）までドラッグしたときの図形 */
  shape(kind: ShapeKind, start: Point, end: Point): { outline: Outline; path: string } | null {
    const to = this.nearest(end)
    const tex = this.drawing?.tex
    if (!to || !tex || !this.place) return null
    const outline = outlineOf(kind, this.settings, start, to.user)
    const { a, b } = this.place.view
    return outline && { outline, path: shapePath(outline, to.steps, Math.hypot(a, b) / tex.a / PT_PER_CM) }
  }

  /** クリックで置いた頂点（TikZ の座標）を結んで描く */
  drawPolyline(points: Point[], closed: boolean) {
    const steps = this.steps(this.settings.snap)
    if (steps) this.draw(polylinePath(points, closed, steps))
  }

  /** カーソルのある命令の次の行に、図形の命令を足す */
  draw(path: string) {
    const doc = this.#ws.active
    const found = doc && this.#locate(doc)
    const view = doc?.view
    const frame = found ? frameAt(found.picture, found.head) : null
    if (!found || !view || frame === null) return
    const { text, masked, picture, head } = found
    const command = drawCommand(path, this.settings.options)
    const edit = insertCommand(text, masked, picture, frame, head, command, view.state.facet(indentUnit))
    if (!edit) {
      this.blocked = '「;」で終わっていない命令があるので、図形を書き足せません'
      return
    }
    view.dispatch({
      changes: { from: edit.from, to: edit.to, insert: edit.text },
      selection: { anchor: edit.cursor },
      scrollIntoView: true,
      userEvent: 'input.tikz',
      // 続けて描いても、1 つずつ取り消せるようにする
      annotations: isolateHistory.of('full'),
    })
    view.focus()
  }
}
