<!-- ペイン間の区切り線。ドラッグ（またはフォーカス中の矢印キー）でサイズを変える。 -->
<script lang="ts">
  interface Props {
    /** 'col' は左右に動かす縦線、'row' は上下に動かす横線 */
    direction: 'col' | 'row'
    /** 支援技術向けの名前 */
    label: string
    /** 区切り線が動かすペインの現在の大きさ [px]（aria-valuenow） */
    size: number
    /** ドラッグ開始時に呼ばれる */
    onstart: () => void
    /** ドラッグ中に呼ばれる。開始位置からの移動量 [px]（右・下が正） */
    onmove: (delta: number) => void
  }

  let { direction, label, size, onstart, onmove }: Props = $props()

  const KEY_STEP = 16

  let origin: number | null = null
  let dragging = $state(false)

  function position(e: PointerEvent): number {
    return direction === 'col' ? e.clientX : e.clientY
  }

  function handleDown(e: PointerEvent) {
    if (e.button !== 0) return
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    origin = position(e)
    dragging = true
    document.body.classList.add(`resizing-${direction}`)
    onstart()
    e.preventDefault()
  }

  function handleMove(e: PointerEvent) {
    if (origin === null) return
    onmove(position(e) - origin)
  }

  function handleUp(e: PointerEvent) {
    if (origin === null) return
    ;(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId)
    origin = null
    dragging = false
    document.body.classList.remove(`resizing-${direction}`)
  }

  function handleKey(e: KeyboardEvent) {
    const [dec, inc] = direction === 'col' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']
    if (e.key !== dec && e.key !== inc) return
    onstart()
    onmove(e.key === inc ? KEY_STEP : -KEY_STEP)
    e.preventDefault()
  }
</script>

<!--
  フォーカス可能な separator は WAI-ARIA では操作可能なウィジェット（window splitter）だが、
  Svelte の a11y チェックは非インタラクティブ要素として扱うため、該当の警告だけ抑止する。
-->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  class={['splitter', direction, { dragging }]}
  role="separator"
  tabindex="0"
  aria-label={label}
  aria-orientation={direction === 'col' ? 'vertical' : 'horizontal'}
  aria-valuenow={size}
  onpointerdown={handleDown}
  onpointermove={handleMove}
  onpointerup={handleUp}
  onpointercancel={handleUp}
  onkeydown={handleKey}
></div>

<style>
  .splitter {
    background: var(--border);
    touch-action: none;
    transition: background-color 0.1s;
  }
  .splitter.col {
    cursor: col-resize;
  }
  .splitter.row {
    cursor: row-resize;
  }
  .splitter:hover,
  .splitter:focus-visible,
  .splitter.dragging {
    background: var(--accent);
    outline: none;
  }
</style>
