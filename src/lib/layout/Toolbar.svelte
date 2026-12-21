<!-- 上部ツールバー。P0 では見た目だけで、各機能は対応するフェーズで有効にする。 -->
<script lang="ts">
  interface Props {
    /** 「TikZパネル」ボタンが押されたとき */
    onshowtikz: () => void
  }

  let { onshowtikz }: Props = $props()
</script>

<header class="toolbar">
  <button type="button" disabled title="ビルド (Ctrl+Alt+B)">ビルド ▶</button>
  <select disabled title="レシピ" aria-label="レシピ">
    <option>upLaTeX</option>
  </select>
  <span class="sep" aria-hidden="true"></span>
  <button type="button" disabled title="ソースの位置を PDF で表示 (Ctrl+Alt+J)">SyncTeX →</button>
  <button type="button" title="TikZ プレビューを表示" onclick={onshowtikz}>TikZパネル</button>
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
  .sep {
    width: 1px;
    height: 18px;
    margin: 0 4px;
    background: var(--border);
  }
</style>
