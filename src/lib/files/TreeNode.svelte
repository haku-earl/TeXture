<!-- フォルダ1つ分の中身。展開されたサブフォルダは自分自身を再帰的に使って描く。 -->
<script lang="ts">
  import { isEditable } from '../paths'
  import type { Workspace } from '../workspace.svelte'
  import TreeNode from './TreeNode.svelte'

  interface Props {
    ws: Workspace
    dir: string
    depth: number
  }

  let { ws, dir, depth }: Props = $props()

  const entries = $derived(ws.tree.get(dir) ?? [])
</script>

{#each entries as entry (entry.path)}
  {const expanded = $derived(entry.isDir && ws.expanded.has(entry.path))}
  {const editable = $derived(!entry.isDir && isEditable(entry.name))}
  <button
    type="button"
    class={['row', { dir: entry.isDir, editable, active: ws.activePath === entry.path }]}
    style:padding-left="{6 + depth * 14}px"
    title={entry.isDir || editable ? entry.path : `${entry.path}\n（TeXture では編集できない種類のファイルです）`}
    aria-expanded={entry.isDir ? expanded : undefined}
    onclick={() => (entry.isDir ? ws.toggleDir(entry.path) : ws.openFile(entry.path))}
  >
    <span class="twisty" aria-hidden="true">{entry.isDir ? (expanded ? '▾' : '▸') : ''}</span>
    <span class="name">{entry.name}</span>
  </button>
  {#if expanded}
    <TreeNode {ws} dir={entry.path} depth={depth + 1} />
  {/if}
{/each}

<style>
  .row {
    display: flex;
    align-items: center;
    width: 100%;
    height: 24px;
    padding-right: 8px;
    border: none;
    background: none;
    color: var(--fg-muted);
    text-align: left;
    cursor: default;
  }
  .row.dir,
  .row.editable {
    color: var(--fg);
    cursor: pointer;
  }
  .row:hover {
    background: var(--bg-hover);
  }
  .row.active {
    background: rgba(79, 140, 255, 0.2);
  }
  .twisty {
    flex: none;
    width: 14px;
    color: var(--fg-muted);
    font-size: 11px;
  }
  .name {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
</style>
