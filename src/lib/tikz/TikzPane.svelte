<!--
  TikZ プレビューのペイン（SPEC.md §4.7）。図の上に、グリッド・クリックする位置・カーソルのある座標を重ねる。
-->
<script lang="ts">
  import { onMount } from 'svelte'
  import type { Problem } from '../ipc'
  import { apply, type Box, gridLines, type Point } from './geometry'
  import { formatScale, stepScale } from './scale'
  import { polylineClick, type ShapeKind, type Tool } from './shapes'
  import { STEPS, type TikzController } from './tikz.svelte'

  let { tikz, onopen }: { tikz: TikzController; onopen: (problem: Problem) => void } = $props()

  onMount(() => {
    tikz.setVisible(true)
    return () => tikz.setVisible(false)
  })

  /** 画面の大きさ [px] */
  let width = $state(0)
  let height = $state(0)
  /** 表示の位置。SVG の 1 単位が何 px かと、TikZ の原点の画面での位置 */
  interface Camera {
    scale: number
    x: number
    y: number
  }
  /** 利用者が動かした表示。null なら図の全体を表示する */
  let moved = $state.raw<Camera | null>(null)
  /** マウスの、画面での位置 */
  let mouse = $state.raw<Point | null>(null)

  /** これより動かさなければ、クリックとみなす [px] */
  const DRAG_DISTANCE = 4
  /** ボタンを押している間の操作。`start` は TikZ の座標 */
  type Drag =
    | { kind: 'pan'; last: Point }
    | { kind: 'vertex' }
    | { kind: 'shape'; shape: ShapeKind; pressed: Point; start: Point | null; active: boolean }
  let drag = $state.raw<Drag | null>(null)
  /** 折れ線の、置いた頂点（TikZ の座標） */
  let points = $state.raw<Point[]>([])

  const drawing = $derived(tikz.drawing)
  const owner = $derived(drawing?.owner)
  // 別の図に移ったら、全体の表示に戻す
  $effect(() => {
    void owner
    moved = null
    drag = null
    points = []
  })
  // カーソルが別の座標系（scope の中など）に移ったら、置いた頂点の位置が変わってしまうので取り消す
  const frameKey = $derived(tikz.place && JSON.stringify(tikz.place.frame))
  let startedIn: string | null = null
  $effect(() => {
    if (points.length === 0) startedIn = null
    else if (startedIn === null) startedIn = frameKey
    else if (frameKey !== null && frameKey !== startedIn) points = []
  })

  const camera = $derived.by((): Camera => {
    if (moved) return moved
    if (!drawing || width === 0 || height === 0) return { scale: 1, x: 0, y: 0 }
    const { area, origin } = drawing
    const fit = Math.min((width - 16) / area.width, (height - 16) / area.height)
    // 小さい図を、ぼんやりするほど大きくはしない
    const scale = Math.min(Math.max(fit, 0.1), 4)
    return {
      scale,
      x: width / 2 - (area.x + area.width / 2 - origin[0]) * scale,
      y: height / 2 - (area.y + area.height / 2 - origin[1]) * scale,
    }
  })
  const scale = $derived(camera.scale)
  /** 画面に見えている、SVG の範囲 */
  const visible = $derived.by((): Box => {
    const [x, y] = drawing?.origin ?? [0, 0]
    return { x: x - camera.x / scale, y: y - camera.y / scale, width: width / scale, height: height / scale }
  })
  const toView = ([x, y]: Point): Point => [visible.x + x / scale, visible.y + y / scale]
  const hover = $derived(mouse && toView(mouse))

  const lines = $derived.by(() => {
    const steps = tikz.settings.grid > 0 ? tikz.steps(tikz.settings.grid) : null
    const major = tikz.steps(1)
    return drawing && tikz.place && steps && major ? gridLines(tikz.place.view, visible, steps, major) : []
  })
  const picked = $derived(hover && tikz.nearest(hover))
  const pickedAt = $derived(picked && tikz.place && apply(tikz.place.view, picked.user))
  /** 描いている途中の図形 */
  const shape = $derived(
    drag?.kind === 'shape' && drag.active && drag.start && hover ? tikz.shape(drag.shape, drag.start, hover) : null,
  )
  const outline = $derived(shape?.outline)
  /** 描いている途中の折れ線（最後の頂点からマウスまでを含む） */
  const polyline = $derived(points.length > 0 ? [...points, ...(picked && !drag ? [picked.user] : [])] : null)
  const nextClick = $derived(picked && points.length > 0 ? polylineClick(points, picked.user) : null)

  /** 折れ線の始点の、SVG での位置 */
  const startAt = $derived(points.length > 0 && tikz.place ? apply(tikz.place.view, points[0]) : null)

  function finishPolyline(closed: boolean) {
    const drawn = points
    points = []
    if (drawn.length >= (closed ? 3 : 2)) tikz.drawPolyline(drawn, closed)
  }

  function addVertex(at: Point) {
    const user = tikz.nearest(at)?.user
    if (!user) return
    const action = polylineClick(points, user)
    if (action === 'add') points = [...points, user]
    else if (action !== 'ignore') finishPolyline(action === 'close')
  }

  const matrix = $derived.by(() => {
    const m = tikz.place?.view
    return m && `matrix(${m.a} ${m.b} ${m.c} ${m.d} ${m.e} ${m.f})`
  })

  /** 座標の 1 目盛りが選んだ長さと違うとき（scale など）の説明 */
  const stepNote = $derived.by(() => {
    const steps = tikz.steps(tikz.settings.snap)
    if (!steps || (steps[0] === tikz.settings.snap && steps[1] === tikz.settings.snap)) return ''
    return steps[0] === steps[1] ? `（座標で ${steps[0]} ずつ）` : `（座標で横 ${steps[0]}・縦 ${steps[1]} ずつ）`
  })

  const changeScale = (direction: 1 | -1) => tikz.scale !== null && tikz.setScale(stepScale(tikz.scale, direction))

  /** 入力欄の値。正の数でなければ元の値に戻す */
  function readNumber(e: Event, current: number): number | null {
    const input = e.currentTarget as HTMLInputElement
    const value = Number(input.value.normalize('NFKC'))
    if (value > 0 && Number.isFinite(value)) return value
    input.value = formatScale(current)
    return null
  }

  function enterScale(e: Event) {
    const value = readNumber(e, tikz.scale ?? 1)
    if (value !== null) tikz.setScale(value)
  }

  function enterWidth(e: Event) {
    const value = readNumber(e, tikz.settings.width)
    if (value === null) return
    tikz.settings.width = value
    tikz.handleFitSettings()
  }

  function position(e: MouseEvent): Point {
    const box = (e.currentTarget as Element).getBoundingClientRect()
    return [e.clientX - box.left, e.clientY - box.top]
  }

  function pointerDown(e: PointerEvent) {
    if (!drawing || drag) return
    const at = position(e)
    mouse = at
    if (e.button === 1) drag = { kind: 'pan', last: at }
    else if (e.button === 0 && tikz.place) {
      const free = points.length === 0
      const kind = free && e.ctrlKey ? 'circle' : free && e.shiftKey ? 'rectangle' : tikz.settings.shape
      if (kind === 'polyline') drag = { kind: 'vertex' }
      else drag = { kind: 'shape', shape: kind, pressed: at, start: tikz.nearest(toView(at))?.user ?? null, active: false }
    } else return
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
  }

  function pointerMove(e: PointerEvent) {
    const at = position(e)
    mouse = at
    if (drag?.kind === 'pan') {
      moved = { ...camera, x: camera.x + at[0] - drag.last[0], y: camera.y + at[1] - drag.last[1] }
      drag = { kind: 'pan', last: at }
    } else if (drag?.kind === 'shape' && !drag.active && Math.hypot(at[0] - drag.pressed[0], at[1] - drag.pressed[1]) >= DRAG_DISTANCE) {
      drag = { ...drag, active: true }
    }
  }

  function pointerUp(e: PointerEvent) {
    if (!drag || e.button !== (drag.kind === 'pan' ? 1 : 0)) return
    mouse = position(e)
    const current = drag
    const drawn = shape
    drag = null
    if (current.kind === 'pan') return
    if (current.kind === 'vertex') addVertex(toView(mouse))
    else if (!current.active) tikz.insert(toView(current.pressed))
    else if (drawn) tikz.draw(drawn.path)
  }

  /** Esc で、描いている途中の図形を取り消す。折れ線は Enter で終わり、Backspace で 1 つ戻る */
  function keyDown(e: KeyboardEvent) {
    // マウスがプレビューの上に無ければ、エディタへの入力
    if (points.length > 0 && !e.isComposing && (e.key === 'Escape' || mouse)) {
      if (e.key === 'Escape') points = []
      else if (e.key === 'Enter') finishPolyline(false)
      else if (e.key === 'Backspace') points = points.slice(0, -1)
      else return
      drag = null
      e.preventDefault()
      e.stopPropagation()
      return
    }
    if (e.key !== 'Escape' || drag?.kind !== 'shape') return
    e.preventDefault()
    e.stopPropagation()
    drag = null
  }

  /** `center`（画面の位置）を動かさずに拡大する */
  function changeZoom(factor: number, center: Point = [width / 2, height / 2]) {
    if (!drawing) return
    const next = Math.min(Math.max(scale * factor, 0.05), 64)
    const ratio = next / scale
    moved = {
      scale: next,
      x: center[0] + (camera.x - center[0]) * ratio,
      y: center[1] + (camera.y - center[1]) * ratio,
    }
  }

  function wheel(e: WheelEvent) {
    if (!drawing) return
    e.preventDefault()
    if (e.ctrlKey) {
      changeZoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, position(e))
      return
    }
    // Shift を押したときに横の量になるかどうかは、環境によって違う
    const [dx, dy] = e.shiftKey && e.deltaX === 0 ? [e.deltaY, 0] : [e.deltaX, e.deltaY]
    moved = { ...camera, x: camera.x - dx, y: camera.y - dy }
  }

  /** Ctrl+ホイールでページ全体が拡大されないよう、passive でないリスナーにする */
  function zoomable(node: HTMLElement) {
    node.addEventListener('wheel', wheel, { passive: false })
    return () => node.removeEventListener('wheel', wheel)
  }
</script>

<svelte:window onkeydowncapture={keyDown} />

<div class="tikz-pane">
  <div class="bar">
    <label>
      グリッド
      <select bind:value={tikz.settings.grid} onchange={() => tikz.saveSettings()}>
        <option value={0}>なし</option>
        {#each STEPS as s (s.value)}<option value={s.value}>{s.label}</option>{/each}
      </select>
    </label>
    <label title="クリックした位置を、この刻みに合わせます">
      刻み
      <select bind:value={tikz.settings.snap} onchange={() => tikz.saveSettings()}>
        {#each STEPS as s (s.value)}<option value={s.value}>{s.label}</option>{/each}
      </select>
    </label>
    <button type="button" title="縮小 (Ctrl+ホイール)" aria-label="縮小" onclick={() => changeZoom(1 / 1.25)}>−</button>
    <button type="button" title="全体を表示" onclick={() => (moved = null)}>全体</button>
    <button type="button" title="拡大 (Ctrl+ホイール)" aria-label="拡大" onclick={() => changeZoom(1.25)}>＋</button>
    <span class="info">
      {#if tikz.busy}<span class="spinner" aria-hidden="true"></span>更新中…{/if}
      {#if picked && !shape}<span class="coordinate">{picked.text}</span>{stepNote}{/if}
    </span>
  </div>
  <div class="bar">
    <span title="図の scale。座標や文字の大きさはそのままで、図の大きさだけを変えます">縮尺</span>
    <button type="button" aria-label="縮尺を小さく" disabled={tikz.scale === null} onclick={() => changeScale(-1)}>−</button>
    <input
      class="number"
      aria-label="scale"
      disabled={tikz.scale === null}
      value={tikz.scale === null ? '' : formatScale(tikz.scale)}
      onchange={enterScale}
    />
    <button type="button" aria-label="縮尺を大きく" disabled={tikz.scale === null} onclick={() => changeScale(1)}>＋</button>
    <select
      aria-label="実寸の単位"
      title="実寸で書くときの、座標の 1 の長さ。縮尺の比の計算に使います"
      bind:value={tikz.settings.unit}
      onchange={() => tikz.saveSettings()}
    >
      <option value="mm">1=1mm</option>
      <option value="cm">1=1cm</option>
    </select>
    <span class="ratio" title="紙の上の長さ : 実寸">{tikz.ratio ?? ''}</span>
    <span class="fit">
      幅
      <input class="number" aria-label="目標の幅 (cm)" value={formatScale(tikz.settings.width)} onchange={enterWidth} />cm
      <button type="button" title="図の幅が目標の幅になる scale にします" disabled={tikz.scale === null} onclick={() => tikz.fit()}
        >合わせる</button
      >
      <label title="プレビューを更新したとき、目標の幅を超えていれば自動で縮めます">
        <input type="checkbox" bind:checked={tikz.settings.auto} onchange={() => tikz.handleFitSettings()} />自動
      </label>
    </span>
  </div>
  <div class="bar">
    <span title="プレビューの上をドラッグすると描けます">図形</span>
    {#snippet tool(kind: Tool, label: string, hint: string)}
      <button
        type="button"
        title={hint}
        aria-pressed={tikz.settings.shape === kind}
        onclick={() => {
          tikz.settings.shape = kind
          points = []
          tikz.saveSettings()
        }}>{label}</button
      >
    {/snippet}
    {@render tool('line', '直線', 'ドラッグで直線を描く')}
    {@render tool('polyline', '折れ線', 'クリックで頂点を置いて、折れ線や多角形を描く。始点をクリックすると閉じます（cycle）')}
    {@render tool('rectangle', '長方形', 'ドラッグで長方形を描く（いつでも Shift+ドラッグで描けます）')}
    <select
      aria-label="長方形の描き方"
      title="長方形の描き方"
      bind:value={tikz.settings.rectangle}
      onchange={() => tikz.saveSettings()}
    >
      <option value="corners">対角</option>
      <option value="center">中心から</option>
    </select>
    {@render tool('circle', '円', 'ドラッグで円を描く（いつでも Ctrl+ドラッグで描けます）')}
    <select aria-label="円の描き方" title="円の描き方" bind:value={tikz.settings.circle} onchange={() => tikz.saveSettings()}>
      <option value="center">中心から</option>
      <option value="diameter">直径</option>
      <option value="inscribed">内接（楕円）</option>
    </select>
    <input
      class="options"
      aria-label="線のオプション"
      title="描いた図形に \draw[…] として付けるオプション（例: thick、外形線）"
      placeholder="線のオプション"
      spellcheck="false"
      bind:value={tikz.settings.options}
      oninput={() => tikz.saveSettings()}
    />
  </div>
  {#if tikz.scaleNote}<p class="hint blocked">{tikz.scaleNote}</p>{/if}
  {#if drawing}
    <p class={['hint', { blocked: tikz.blocked }]}>
      {tikz.blocked ?? (tikz.place ? tikz.settings.shape === 'polyline'
          ? 'クリックで頂点を置く。始点をクリックすると閉じ、最後の点をもう一度クリックすると終わる（Backspace で 1 つ戻る、Esc で取り消し）'
          : 'クリックで座標、ドラッグで図形を入力（中ボタンのドラッグかホイールで表示を移動）' : ' ')}
    </p>
  {/if}
  <!-- 座標はエディタでも書けるので、キーボードでの操作は用意しない -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class={[
      'body',
      {
        paper: drawing,
        stale: tikz.problems.length > 0 || tikz.failure,
        pickable: tikz.place,
        panning: drag?.kind === 'pan',
      },
    ]}
    bind:clientWidth={width}
    bind:clientHeight={height}
    {@attach zoomable}
    onmousedown={(e) => e.preventDefault()}
    onpointerdown={pointerDown}
    onpointermove={pointerMove}
    onpointerup={pointerUp}
    onpointercancel={() => (drag = null)}
    onpointerleave={() => (mouse = null)}
  >
    {#if drawing}
      <img
        src={drawing.url}
        alt="TikZ の図"
        draggable="false"
        style:left="{(drawing.area.x - visible.x) * scale}px"
        style:top="{(drawing.area.y - visible.y) * scale}px"
        style:width="{drawing.area.width * scale}px"
        style:height="{drawing.area.height * scale}px"
      />
      <svg viewBox="{visible.x} {visible.y} {visible.width} {visible.height}" aria-hidden="true">
        {#each lines as l, i (i)}
          <line class={l.kind} x1={l.from[0]} y1={l.from[1]} x2={l.to[0]} y2={l.to[1]} />
        {/each}
        {#if tikz.marker}
          <circle class="marker" cx={tikz.marker[0]} cy={tikz.marker[1]} r={6 / scale} />
          <circle class="marker-dot" cx={tikz.marker[0]} cy={tikz.marker[1]} r={2 / scale} />
        {/if}
        {#if polyline}
          <g class="shape" transform={matrix}>
            <path d="M{polyline.map((p) => p.join(',')).join(' L')}{nextClick === 'close' ? ' Z' : ''}" />
          </g>
          {#if startAt}
            <circle class={['start', { close: nextClick === 'close' }]} cx={startAt[0]} cy={startAt[1]} r={6 / scale} />
          {/if}
        {/if}
        {#if outline}
          <g class="shape" transform={matrix}>
            {#if outline.kind === 'ellipse'}
              <ellipse cx={outline.center[0]} cy={outline.center[1]} rx={outline.rx} ry={outline.ry} />
            {:else if outline.kind === 'line'}
              <path d="M{outline.from} L{outline.to}" />
            {:else}
              <path d="M{outline.from} L{outline.to[0]},{outline.from[1]} L{outline.to} L{outline.from[0]},{outline.to[1]} Z" />
            {/if}
          </g>
        {/if}
        {#if pickedAt && drag?.kind !== 'pan'}
          <circle class="picked" cx={pickedAt[0]} cy={pickedAt[1]} r={4 / scale} />
        {/if}
      </svg>
      {#if points.length > 0}
        <!-- 図の上に重ねる（上の行を増やすと、描いている途中で図の位置がずれる） -->
        <div class="finish" onpointerdown={(e) => e.stopPropagation()}>
          <button type="button" disabled={points.length < 3} onclick={() => finishPolyline(true)}>閉じる</button>
          <button type="button" disabled={points.length < 2} onclick={() => finishPolyline(false)}>終わる</button>
        </div>
      {/if}
      {#if shape && mouse}
        <!-- 右の端では、マウスの左側に出す -->
        <span
          class="label"
          style:left={mouse[0] < width / 2 ? `${mouse[0] + 14}px` : null}
          style:right={mouse[0] < width / 2 ? null : `${width - mouse[0] + 14}px`}
          style:top="{Math.min(mouse[1] + 14, height - 26)}px">{shape.path}</span
        >
      {/if}
    {:else if tikz.problems.length === 0 && !tikz.failure}
      <p class="placeholder">
        {tikz.inside ? '図を作成しています…' : 'カーソルを tikzpicture 環境の中に置くと、ここにプレビューが表示されます'}
      </p>
    {/if}
  </div>
  {#if tikz.failure || tikz.problems.length > 0}
    <div class="errors" role="alert">
      {#if tikz.failure}
        <p class="title">{tikz.failure}</p>
      {:else}
        {#each tikz.problems.slice(0, 3) as problem, i (i)}
          <button type="button" disabled={problem.line === null} onclick={() => onopen(problem)}>
            <span class="title">
              {problem.line === null ? 'プリアンブルなど' : `${problem.line} 行目`}: {problem.title}{problem.token
                ? `（${problem.token}）`
                : ''}
            </span>
            {#if problem.hint}<span class="detail">{problem.hint}</span>{/if}
          </button>
        {/each}
        {#if tikz.problems.every((p) => p.line === null)}
          <p class="detail">
            図そのものではなく、プレビュー用のプリアンブルの問題かもしれません。設定ファイルの [tikz] preamble
            で、図に必要なものだけを指定できます。
          </p>
        {/if}
      {/if}
    </div>
  {/if}
</div>

<style>
  .tikz-pane {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }
  .bar {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 4px;
    min-height: 28px;
    padding: 2px 6px;
    border-bottom: 1px solid var(--border);
    color: var(--fg-muted);
    font-size: 12px;
    white-space: nowrap;
  }
  .bar button,
  .bar select {
    height: 22px;
    padding: 0 6px;
    border: 1px solid var(--border);
    border-radius: 3px;
    background: var(--bg-pane);
    color: var(--fg);
    font-size: 12px;
  }
  .bar button {
    min-width: 24px;
    cursor: pointer;
  }
  .bar button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .bar .number {
    width: 48px;
    height: 22px;
    padding: 0 4px;
    border: 1px solid var(--border);
    border-radius: 3px;
    background: var(--bg);
    color: var(--fg);
    font-size: 12px;
    text-align: right;
  }
  .bar button[aria-pressed='true'] {
    border-color: var(--accent);
    background: var(--bg-hover);
  }
  .bar .options {
    flex: 1;
    min-width: 90px;
    height: 22px;
    padding: 0 4px;
    border: 1px solid var(--border);
    border-radius: 3px;
    background: var(--bg);
    color: var(--fg);
    font-size: 12px;
  }
  .ratio {
    min-width: 40px;
    color: var(--fg);
  }
  .fit {
    display: flex;
    align-items: center;
    gap: 4px;
    margin-left: auto;
  }
  .fit label {
    display: flex;
    align-items: center;
    margin: 0;
  }
  .bar button:not(:disabled):hover {
    background: var(--bg-hover);
  }
  .bar label {
    margin-right: 4px;
  }
  .info {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-left: auto;
    overflow: hidden;
  }
  .coordinate {
    color: var(--fg);
    font-family: var(--font-mono);
  }
  .hint {
    flex: none;
    margin: 0;
    padding: 2px 8px;
    border-bottom: 1px solid var(--border);
    color: var(--fg-muted);
    font-size: 12px;
    white-space: pre-wrap;
  }
  .hint.blocked {
    color: var(--warning);
  }
  .body {
    display: flex;
    flex: 1;
    position: relative;
    min-height: 0;
    overflow: hidden;
    background: var(--bg-canvas);
  }
  .paper {
    background: #fff;
  }
  .paper.pickable {
    cursor: crosshair;
  }
  .paper.panning {
    cursor: grabbing;
  }
  .paper img,
  .paper svg {
    position: absolute;
  }
  .paper img {
    max-width: none;
  }
  .paper svg {
    inset: 0;
    width: 100%;
    height: 100%;
  }
  .shape {
    fill: rgb(37 99 235 / 0.08);
    stroke: #2563eb;
    stroke-width: 2px;
  }
  .shape > * {
    vector-effect: non-scaling-stroke;
  }
  .label {
    position: absolute;
    padding: 1px 6px;
    border-radius: 3px;
    background: rgb(30 33 39 / 0.9);
    color: #fff;
    font-family: var(--font-mono);
    font-size: 12px;
    white-space: nowrap;
    pointer-events: none;
  }
  .paper.stale img {
    opacity: 0.3;
  }
  .paper line {
    stroke: #4f8cff;
    stroke-width: 1px;
    vector-effect: non-scaling-stroke;
  }
  .paper .minor {
    opacity: 0.18;
  }
  .paper .major {
    opacity: 0.4;
  }
  .paper .axis {
    stroke: #e06c75;
    opacity: 0.7;
  }
  .paper circle {
    vector-effect: non-scaling-stroke;
  }
  .paper .start {
    fill: #fff;
    stroke: #2563eb;
    stroke-width: 2px;
  }
  .paper .start.close {
    fill: #2563eb;
  }
  .finish {
    position: absolute;
    right: 8px;
    bottom: 8px;
    display: flex;
    gap: 4px;
  }
  .finish button {
    height: 26px;
    padding: 0 12px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg-pane);
    color: var(--fg);
    cursor: pointer;
  }
  .finish button:disabled {
    color: var(--fg-muted);
    cursor: default;
  }
  .paper .marker {
    fill: rgb(255 120 0 / 0.2);
    stroke: #f07000;
    stroke-width: 2px;
  }
  .paper .marker-dot {
    fill: #f07000;
  }
  .paper .picked {
    fill: none;
    stroke: #2563eb;
    stroke-width: 2px;
  }
  .errors {
    flex: none;
    max-height: 45%;
    overflow: auto;
    border-top: 1px solid var(--border);
    font-family: var(--font-mixed);
  }
  .errors button,
  .errors p {
    display: block;
    width: 100%;
    margin: 0;
    padding: 6px 10px;
    border: none;
    background: none;
    color: var(--fg);
    text-align: left;
    white-space: pre-wrap;
  }
  .errors button:not(:disabled) {
    cursor: pointer;
  }
  .errors button:not(:disabled):hover {
    background: var(--bg-hover);
  }
  .title {
    color: var(--error);
  }
  .errors .detail {
    display: block;
    color: var(--fg-muted);
    font-size: 12px;
  }
  .placeholder {
    margin: 0 auto;
  }
  .spinner {
    width: 10px;
    height: 10px;
    border: 2px solid var(--fg-muted);
    border-top-color: var(--accent);
    border-radius: 50%;
    animation: tikz-spin 0.8s linear infinite;
  }
  @keyframes tikz-spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
