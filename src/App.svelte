<!--
  TeXture のメイン画面（SPEC.md §3）。
  ツールバー / [ファイルツリー | エディタ | PDF・TikZ] / 問題パネル・ビルドログ
-->
<script lang="ts">
  import { untrack } from 'svelte'
  import PaneTabs from './lib/layout/PaneTabs.svelte'
  import Splitter from './lib/layout/Splitter.svelte'
  import Toolbar from './lib/layout/Toolbar.svelte'
  import {
    clampBottomHeight,
    clampSideWidth,
    DEFAULT_LAYOUT,
    fitLayout,
    SPLITTER_SIZE,
    type PaneLayout,
  } from './lib/layout/panes'

  let layout = $state<PaneLayout>({ ...DEFAULT_LAYOUT })
  // ツールバーを除いた作業領域の大きさ
  let width = $state(0)
  let height = $state(0)

  let leftTab = $state('files')
  let rightTab = $state('pdf')
  let bottomTab = $state('problems')

  // ウィンドウの大きさが変わったら、各ペインを収まる大きさに直す
  $effect(() => {
    if (width <= 0 || height <= 0) return
    const current = untrack(() => layout)
    const fitted = fitLayout(current, width, height)
    if (
      fitted.left !== current.left ||
      fitted.right !== current.right ||
      fitted.bottom !== current.bottom
    ) {
      layout = fitted
    }
  })

  // ドラッグ開始時のレイアウト。移動量はここからの差分で計算する
  let dragStart: PaneLayout = { ...DEFAULT_LAYOUT }
  function beginResize() {
    dragStart = { ...layout }
  }
</script>

<div class="app">
  <Toolbar onshowtikz={() => (rightTab = 'tikz')} />

  <div
    class="workspace"
    bind:clientWidth={width}
    bind:clientHeight={height}
    style:--left="{layout.left}px"
    style:--right="{layout.right}px"
    style:--bottom="{layout.bottom}px"
    style:--splitter="{SPLITTER_SIZE}px"
  >
    <div class="main">
      <PaneTabs
        label="左ペイン"
        tabs={[
          { id: 'files', label: 'ファイル' },
          { id: 'outline', label: 'アウトライン' },
        ]}
        bind:active={leftTab}
      >
        {#snippet children(tab)}
          {#if tab === 'files'}
            <p class="placeholder">フォルダが開かれていません</p>
          {:else}
            <p class="placeholder">見出しはありません</p>
          {/if}
        {/snippet}
      </PaneTabs>

      <Splitter
        direction="col"
        label="左ペインの幅"
        size={layout.left}
        onstart={beginResize}
        onmove={(d) => (layout.left = clampSideWidth(dragStart.left + d, layout.right, width))}
      />

      <main class="editor">
        <p class="placeholder">ファイルが開かれていません</p>
      </main>

      <Splitter
        direction="col"
        label="右ペインの幅"
        size={layout.right}
        onstart={beginResize}
        onmove={(d) => (layout.right = clampSideWidth(dragStart.right - d, layout.left, width))}
      />

      <PaneTabs
        label="右ペイン"
        tabs={[
          { id: 'pdf', label: 'PDF' },
          { id: 'tikz', label: 'TikZ' },
        ]}
        bind:active={rightTab}
      >
        {#snippet children(tab)}
          {#if tab === 'pdf'}
            <p class="placeholder">ビルドすると、ここに PDF が表示されます</p>
          {:else}
            <p class="placeholder">
              カーソルを tikzpicture 環境の中に置くと、ここにプレビューが表示されます
            </p>
          {/if}
        {/snippet}
      </PaneTabs>
    </div>

    <Splitter
      direction="row"
      label="下部パネルの高さ"
      size={layout.bottom}
      onstart={beginResize}
      onmove={(d) => (layout.bottom = clampBottomHeight(dragStart.bottom - d, height))}
    />

    <PaneTabs
      label="下部パネル"
      tabs={[
        { id: 'problems', label: '問題' },
        { id: 'log', label: 'ビルドログ' },
      ]}
      bind:active={bottomTab}
    >
      {#snippet children(tab)}
        {#if tab === 'problems'}
          <p class="placeholder">問題はありません</p>
        {:else}
          <p class="placeholder">ビルドログはまだありません</p>
        {/if}
      {/snippet}
    </PaneTabs>
  </div>
</div>

<style>
  .app {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    height: 100%;
  }
  .workspace {
    display: grid;
    grid-template-rows: minmax(0, 1fr) var(--splitter) var(--bottom);
    min-height: 0;
  }
  .main {
    display: grid;
    grid-template-columns: var(--left) var(--splitter) minmax(0, 1fr) var(--splitter) var(--right);
    min-height: 0;
  }
  .editor {
    min-width: 0;
    min-height: 0;
    overflow: auto;
    background: var(--bg);
  }
</style>
