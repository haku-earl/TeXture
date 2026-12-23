<!--
  TikZ プレビューのペイン（SPEC.md §4.7）。図の上に、グリッド・クリックする位置・カーソルのある座標を重ねる。
-->
<script lang="ts">
  import { onMount } from 'svelte'
  import type { Problem } from '../ipc'
  import { apply, gridLines, type Point } from './geometry'
  import { formatScale, stepScale } from './scale'
  import { STEPS, type TikzController } from './tikz.svelte'

  let { tikz, onopen }: { tikz: TikzController; onopen: (problem: Problem) => void } = $props()

  onMount(() => {
    tikz.setVisible(true)
    return () => tikz.setVisible(false)
  })

  /** 画面の大きさ [px] */
  let width = $state(0)
  let height = $state(0)
  /** 「全体を表示」からの倍率 */
  let zoom = $state(1)
  let hover = $state.raw<Point | null>(null)

  const drawing = $derived(tikz.drawing)
  /** SVG の 1 単位が何 px か */
  const scale = $derived.by(() => {
    if (!drawing || width === 0 || height === 0) return 1
    const fit = Math.min((width - 16) / drawing.area.width, (height - 16) / drawing.area.height)
    // 小さい図を、ぼんやりするほど大きくはしない
    return Math.min(Math.max(fit, 0.1), 4) * zoom
  })

  const lines = $derived.by(() => {
    const steps = tikz.settings.grid > 0 ? tikz.steps(tikz.settings.grid) : null
    const major = tikz.steps(1)
    return drawing && tikz.place && steps && major ? gridLines(tikz.place.view, drawing.area, steps, major) : []
  })
  const picked = $derived(hover && tikz.nearest(hover))
  const pickedAt = $derived(picked && tikz.place && apply(tikz.place.view, picked.user))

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

  function position(e: MouseEvent): Point | null {
    if (!drawing) return null
    const box = (e.currentTarget as Element).getBoundingClientRect()
    return [drawing.area.x + (e.clientX - box.left) / scale, drawing.area.y + (e.clientY - box.top) / scale]
  }

  function click(e: MouseEvent) {
    const point = position(e)
    if (point) tikz.insert(point)
  }

  const changeZoom = (factor: number) => (zoom = Math.min(Math.max(zoom * factor, 0.25), 16))

  function wheel(e: WheelEvent) {
    if (!e.ctrlKey) return
    e.preventDefault()
    changeZoom(e.deltaY < 0 ? 1.15 : 1 / 1.15)
  }

  /** Ctrl+ホイールでページ全体が拡大されないよう、passive でないリスナーにする */
  function zoomable(node: HTMLElement) {
    node.addEventListener('wheel', wheel, { passive: false })
    return () => node.removeEventListener('wheel', wheel)
  }
</script>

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
    <button type="button" title="全体を表示" onclick={() => (zoom = 1)}>全体</button>
    <button type="button" title="拡大 (Ctrl+ホイール)" aria-label="拡大" onclick={() => changeZoom(1.25)}>＋</button>
    <span class="info">
      {#if tikz.busy}<span class="spinner" aria-hidden="true"></span>更新中…{/if}
      {#if picked}<span class="coordinate">{picked.text}</span>{stepNote}{/if}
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
  {#if tikz.scaleNote}<p class="hint blocked">{tikz.scaleNote}</p>{/if}
  {#if drawing}
    <p class={['hint', { blocked: tikz.blocked }]}>
      {tikz.blocked ?? (tikz.place ? 'クリックすると、カーソルの位置に座標が入ります' : ' ')}
    </p>
  {/if}
  <div class="body" bind:clientWidth={width} bind:clientHeight={height} {@attach zoomable}>
    {#if drawing}
      <!-- 座標はエディタでも書けるので、キーボードでの操作は用意しない -->
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div
        class={['paper', { stale: tikz.problems.length > 0 || tikz.failure, pickable: tikz.place }]}
        style:width="{drawing.area.width * scale}px"
        style:height="{drawing.area.height * scale}px"
        onmousemove={(e) => (hover = position(e))}
        onmouseleave={() => (hover = null)}
        onmousedown={(e) => e.preventDefault()}
        onclick={click}
      >
        <img src={drawing.url} alt="TikZ の図" draggable="false" />
        <svg viewBox="{drawing.area.x} {drawing.area.y} {drawing.area.width} {drawing.area.height}" aria-hidden="true">
          {#each lines as l, i (i)}
            <line class={l.kind} x1={l.from[0]} y1={l.from[1]} x2={l.to[0]} y2={l.to[1]} />
          {/each}
          {#if tikz.marker}
            <circle class="marker" cx={tikz.marker[0]} cy={tikz.marker[1]} r={6 / scale} />
            <circle class="marker-dot" cx={tikz.marker[0]} cy={tikz.marker[1]} r={2 / scale} />
          {/if}
          {#if pickedAt}
            <circle class="picked" cx={pickedAt[0]} cy={pickedAt[1]} r={4 / scale} />
          {/if}
        </svg>
      </div>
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
    color: #e5c07b;
  }
  .body {
    display: flex;
    flex: 1;
    min-height: 0;
    overflow: auto;
    background: #3b3f46;
  }
  .paper {
    position: relative;
    flex: none;
    /* 小さければ中央に置き、大きければ端までスクロールできるようにする */
    margin: auto;
    background: #fff;
  }
  .paper.pickable {
    cursor: crosshair;
  }
  .paper img,
  .paper svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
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
    color: #f07178;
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
