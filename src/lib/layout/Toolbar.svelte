<!-- 上部ツールバー（SPEC.md §3）。 -->
<script lang="ts">
  import type { BuildController } from '../build/build.svelte'
  import { formatDuration } from '../build/logText'
  import { basename } from '../paths'

  interface Props {
    build: BuildController
    /** フォルダを開いているか（ビルドできるか） */
    canBuild: boolean
    /** ファイルを開いているか（順方向検索できるか） */
    canSync: boolean
    /** 「SyncTeX →」が押されたとき */
    onsync: () => void
    /** 「TikZパネル」ボタンが押されたとき */
    onshowtikz: () => void
    /** 状態の表示が押されたとき（ビルドログを表示する） */
    onshowlog: () => void
    /** 「設定」が押されたとき */
    onsettings: () => void
    /** 「ショートカット」が押されたとき */
    onshortcuts: () => void
  }

  let { build, canBuild, canSync, onsync, onshowtikz, onshowlog, onsettings, onshortcuts }: Props = $props()

  const status = $derived.by(() => {
    const root = build.current ? basename(build.current.root) : ''
    const time = build.result ? `（${formatDuration(build.result.durationMs)}）` : ''
    switch (build.phase) {
      case 'idle':
        return ''
      case 'running':
        return `${root} をビルド中…`
      case 'success':
        return `✔ ${root}${time}`
      case 'failure':
        return `✖ ${root} エラー${time}`
      case 'cancelled':
        return `■ 中止`
      case 'error':
        return '✖ ビルドできません'
    }
  })

  function selectRecipe(e: Event) {
    const value = (e.currentTarget as HTMLSelectElement).value
    build.recipe = value === '' ? null : value
  }
</script>

<header class="toolbar">
  <button
    type="button"
    disabled={!canBuild}
    title="ビルド (Ctrl+Alt+B)。未保存のファイルは保存してからビルドします"
    onclick={() => build.buildManually()}>ビルド ▶</button
  >
  {#if build.running}
    <button type="button" title="ビルドを中止" onclick={() => build.cancel()}>■ 中止</button>
  {/if}
  <select
    title="レシピ。自動ではマジックコメント（% !TEX program）、無ければ設定の既定のレシピを使います"
    aria-label="レシピ"
    value={build.recipe ?? ''}
    onchange={selectRecipe}
  >
    <option value="">自動</option>
    {#each build.recipes as name (name)}
      <option value={name}>{name}</option>
    {/each}
  </select>
  {#if status}
    <button type="button" class={['status', build.phase]} title="ビルドログを表示" onclick={onshowlog}>
      {#if build.running}<span class="spinner" aria-hidden="true"></span>{/if}{status}
    </button>
  {/if}
  <span class="sep" aria-hidden="true"></span>
  <button type="button" disabled={!canSync} title="カーソルの行を PDF で表示 (Ctrl+Alt+J)" onclick={onsync}
    >SyncTeX →</button
  >
  <button type="button" title="TikZ プレビューを表示" onclick={onshowtikz}>TikZパネル</button>
  <button type="button" class="right" title="ショートカットの一覧 (F1)" onclick={onshortcuts}>ショートカット</button>
  <button type="button" title="設定 (Ctrl+,)" onclick={onsettings}>設定</button>
</header>

<style>
  .toolbar {
    display: flex;
    align-items: center;
    gap: 4px;
    height: 36px;
    padding: 0 8px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-toolbar);
  }
  button,
  select {
    height: 26px;
    padding: 0 10px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg-pane);
    color: var(--fg);
  }
  button:not(:disabled) {
    cursor: pointer;
  }
  button:not(:disabled):hover {
    background: var(--bg-hover);
  }
  button:disabled,
  select:disabled {
    color: var(--fg-muted);
    opacity: 0.6;
  }
  .right {
    margin-left: auto;
  }
  .status {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    max-width: 320px;
    overflow: hidden;
    border-color: transparent;
    background: none;
    color: var(--fg-muted);
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .status.success {
    color: var(--success);
  }
  .status.failure,
  .status.error {
    color: var(--error);
  }
  .spinner {
    width: 10px;
    height: 10px;
    border: 2px solid var(--fg-muted);
    border-top-color: var(--accent);
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  .sep {
    width: 1px;
    height: 18px;
    margin: 0 4px;
    background: var(--border);
  }
</style>
