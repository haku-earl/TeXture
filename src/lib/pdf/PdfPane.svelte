<!--
  PDF プレビューのペイン（SPEC.md §4.3）。上に拡大率・ページの表示、下に PDF.js のビューア。
  タブを切り替えても表示位置が失われないよう、親は非表示にするだけで破棄しないこと。
-->
<script lang="ts">
  import { onMount } from 'svelte'
  import type { PdfController } from './pdf.svelte'
  import { PdfView } from './viewer'

  let { pdf }: { pdf: PdfController } = $props()

  let container: HTMLDivElement

  const SCALES: { value: string; label: string }[] = [
    { value: 'page-width', label: '幅に合わせる' },
    { value: 'page-fit', label: 'ページ全体' },
    { value: '0.5', label: '50%' },
    { value: '0.75', label: '75%' },
    { value: '1', label: '100%' },
    { value: '1.25', label: '125%' },
    { value: '1.5', label: '150%' },
    { value: '2', label: '200%' },
    { value: '3', label: '300%' },
  ]

  let view = $state.raw<PdfView | null>(null)

  onMount(() => {
    let destroyed = false
    PdfView.create(container, {
      onInverse: (target) => pdf.inverseSearch(target),
      onState: (state) => pdf.setView(state),
    }).then((created) => {
      if (destroyed) return created.destroy()
      view = created
      pdf.attach(created)
    })
    return () => {
      destroyed = true
      pdf.attach(null)
      view?.destroy()
    }
  })

  // ビューアの拡大率が一覧に無い値（Ctrl+ホイールなど）なら、その値を選択肢として出す
  const scaleValue = $derived(pdf.view?.scaleValue ?? 'page-width')
  const custom = $derived(SCALES.some((s) => s.value === scaleValue) ? null : scaleValue)
</script>

<div class="pdf-pane">
  <div class="bar">
    {#if pdf.view && pdf.path}
      <span class="pages" title="ページ">{pdf.view.page} / {pdf.view.pages}</span>
      <button type="button" title="縮小 (Ctrl+ホイール)" aria-label="縮小" onclick={() => view?.zoom(-1)}>−</button>
      <select
        aria-label="拡大率"
        value={scaleValue}
        onchange={(e) => view?.setScale((e.currentTarget as HTMLSelectElement).value)}
      >
        {#if custom}
          <option value={custom}>{Math.round((pdf.view?.scale ?? 1) * 100)}%</option>
        {/if}
        {#each SCALES as s (s.value)}
          <option value={s.value}>{s.label}</option>
        {/each}
      </select>
      <button type="button" title="拡大 (Ctrl+ホイール)" aria-label="拡大" onclick={() => view?.zoom(1)}>＋</button>
    {/if}
    {#if pdf.notice}
      <span class="notice" title={pdf.notice}>{pdf.notice}</span>
    {:else if pdf.path}
      <span class="hint">Ctrl+クリックでソースへ</span>
    {/if}
  </div>
  <div class="body">
    <div class="container" bind:this={container}>
      <div class="pdfViewer"></div>
    </div>
    {#if pdf.error}
      <p class="placeholder error">{pdf.error}</p>
    {:else if !pdf.path}
      <p class="placeholder">ビルドすると、ここに PDF が表示されます</p>
    {/if}
  </div>
</div>

<style>
  .pdf-pane {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 4px;
    height: 28px;
    padding: 0 6px;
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
  .bar button:hover {
    background: var(--bg-hover);
  }
  .pages {
    min-width: 48px;
    font-variant-numeric: tabular-nums;
  }
  .notice,
  .hint {
    margin-left: auto;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .notice {
    color: var(--warning);
  }
  .body {
    position: relative;
    flex: 1;
    min-height: 0;
  }
  /* PDF.js のビューアは、スクロールする入れ物が position: absolute であることを求める */
  .container {
    position: absolute;
    inset: 0;
    overflow: auto;
    background: var(--bg-canvas);
  }
  .placeholder {
    position: absolute;
    inset: 0 0 auto;
  }
  .placeholder.error {
    color: var(--error);
  }
  /* 順方向検索のハイライト（PDF.js のページの中に置く） */
  .container :global(.synctex-highlight) {
    position: absolute;
    z-index: 10;
    pointer-events: none;
    border-radius: 2px;
    background: rgb(255 200 0 / 0.35);
    outline: 1px solid rgb(255 170 0 / 0.9);
    animation: synctex-fade 1.5s ease-in forwards;
  }
  @keyframes -global-synctex-fade {
    0%,
    40% {
      opacity: 1;
    }
    100% {
      opacity: 0;
    }
  }
</style>
