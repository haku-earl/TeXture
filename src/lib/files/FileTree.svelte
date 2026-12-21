<!-- 左ペインのファイルツリー（SPEC.md §4.1）。 -->
<script lang="ts">
  import type { Workspace } from '../workspace.svelte'
  import TreeNode from './TreeNode.svelte'

  let { ws }: { ws: Workspace } = $props()
</script>

{#if ws.root}
  <div class="tree">
    <div class="header">
      <span class="root" title={ws.root}>{ws.rootName}</span>
      <button type="button" title="一覧を読み直す" aria-label="一覧を読み直す" onclick={() => ws.refreshTree()}>⟳</button>
      <button type="button" title="フォルダを開く" aria-label="フォルダを開く" onclick={() => ws.chooseFolder()}>…</button>
    </div>
    <TreeNode {ws} dir={ws.root} depth={0} />
  </div>
{:else}
  <div class="empty">
    <p class="placeholder">フォルダが開かれていません</p>
    <button type="button" class="open" onclick={() => ws.chooseFolder()}>フォルダを開く</button>
  </div>
{/if}

<style>
  .tree {
    padding-bottom: 8px;
  }
  .header {
    display: flex;
    align-items: center;
    gap: 2px;
    height: 28px;
    padding: 0 4px 0 10px;
    font-weight: bold;
  }
  .root {
    flex: 1;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .header button {
    width: 24px;
    height: 22px;
    border: none;
    border-radius: 4px;
    background: none;
    color: var(--fg-muted);
    cursor: pointer;
  }
  .header button:hover {
    background: var(--bg-hover);
    color: var(--fg);
  }
  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
  }
  .open {
    padding: 4px 14px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--accent);
    color: #fff;
    cursor: pointer;
  }
</style>
