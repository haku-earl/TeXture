<!-- 大分類 → 分類のツリー。先頭に、お気に入りなどの自動フォルダと自分用フォルダを出す（SPEC.md §4.9「カテゴリから探す」）。 -->
<script lang="ts">
  import type { PackageCatalog } from '../ipc'
  import type { PackagesController } from './packages.svelte'

  interface Props {
    packages: PackagesController
    catalog: PackageCatalog
  }

  let { packages, catalog }: Props = $props()

  /** 名前を入力しているフォルダ。新しく作るときは name が null */
  let editing = $state<{ name: string | null; value: string } | null>(null)

  /** このタブのものがある分類だけ */
  const categories = $derived(
    catalog.categories
      .map((c) => ({ ...c, topics: c.topics.filter((t) => packages.counts.has(t.key)) }))
      .filter((c) => c.topics.length > 0),
  )

  function commit(e: SubmitEvent) {
    e.preventDefault()
    if (editing && packages.saveFolder(editing.value, editing.name ?? undefined)) editing = null
  }

  function toggleCategory(name: string) {
    if (!packages.expanded.delete(name)) packages.expanded.add(name)
  }

  function focus(node: HTMLInputElement) {
    node.focus()
    node.select()
  }
</script>

{#snippet nameForm()}
  {#if editing}
    <form class="row" onsubmit={commit}>
      <input
        aria-label="フォルダの名前"
        placeholder="フォルダの名前"
        bind:value={editing.value}
        {@attach focus}
        onkeydown={(e) => {
          if (e.key === 'Escape' && !e.isComposing) editing = null
        }}
      />
      <button type="submit" class="small">決定</button>
      <button type="button" class="small" onclick={() => (editing = null)}>やめる</button>
    </form>
  {/if}
{/snippet}

<div class="tree">
  <button type="button" class="row" onclick={() => packages.openScope({ kind: 'favorites' })}>
    <span class="icon" aria-hidden="true">📌</span><span class="label">お気に入り</span>
    <span class="count">{packages.countOf(packages.folders.favorites)}</span>
  </button>
  <button type="button" class="row" onclick={() => packages.openScope({ kind: 'used' })}>
    <span class="icon" aria-hidden="true">📄</span><span class="label">この文書で使用中</span>
    <span class="count">{packages.kind === 'class' ? packages.usedClasses.length : packages.used.length}</span>
  </button>
  <button type="button" class="row" onclick={() => packages.openScope({ kind: 'recent' })}>
    <span class="icon" aria-hidden="true">🕘</span><span class="label">最近挿入したもの</span>
    <span class="count">{packages.countOf(packages.folders.recent)}</span>
  </button>
  {#each packages.folders.folder as folder (folder.name)}
    {#if editing?.name === folder.name}
      {@render nameForm()}
    {:else}
      <div class="own">
        <button type="button" class="row" onclick={() => packages.openScope({ kind: 'folder', name: folder.name })}>
          <span class="icon" aria-hidden="true">🗂</span><span class="label">{folder.name}</span>
          <span class="count">{packages.countOf(folder.packages)}</span>
        </button>
        <button type="button" class="small" onclick={() => (editing = { name: folder.name, value: folder.name })}
          >名前</button
        >
        <button type="button" class="small" onclick={() => packages.deleteFolder(folder.name)}>削除</button>
      </div>
    {/if}
  {/each}
  {#if editing && editing.name === null}
    {@render nameForm()}
  {:else}
    <button type="button" class="row add" onclick={() => (editing = { name: null, value: '' })}>
      <span class="icon" aria-hidden="true">＋</span><span class="label">自分用のフォルダを作る</span>
    </button>
  {/if}

  <hr />

  {#each categories as category (category.name)}
    {const expanded = $derived(packages.expanded.has(category.name))}
    <button type="button" class="row" aria-expanded={expanded} onclick={() => toggleCategory(category.name)}>
      <span class="twisty" aria-hidden="true">{expanded ? '▾' : '▸'}</span><span class="label">{category.name}</span>
    </button>
    {#if expanded}
      {#each category.topics as topic (topic.key)}
        <button
          type="button"
          class="row topic"
          title={topic.details}
          onclick={() => packages.openScope({ kind: 'topic', category: category.name, key: topic.key })}
        >
          <span class="label"
            >{topic.name}{#if topic.key && topic.key !== topic.name}<span class="key">{topic.key}</span>{/if}</span
          >
          <span class="count">{packages.counts.get(topic.key) ?? ''}</span>
        </button>
      {/each}
    {/if}
  {/each}
</div>

<style>
  .tree {
    padding: 4px 0;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 4px;
    width: 100%;
    min-height: 26px;
    padding: 0 10px 0 8px;
    border: none;
    background: none;
    color: var(--fg);
    text-align: left;
    cursor: pointer;
  }
  .row:hover {
    background: var(--bg-hover);
  }
  .row.topic {
    padding-left: 30px;
  }
  .row.add {
    color: var(--fg-muted);
  }
  .icon,
  .twisty {
    flex: none;
    width: 18px;
    color: var(--fg-muted);
    font-size: 12px;
    text-align: center;
  }
  .label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .key {
    margin-left: 8px;
    color: var(--fg-muted);
    font-size: 11px;
  }
  .count {
    flex: none;
    color: var(--fg-muted);
    font-size: 11px;
  }
  .own {
    display: flex;
    align-items: center;
    padding-right: 6px;
  }
  .own .row {
    flex: 1;
    min-width: 0;
  }
  .small {
    flex: none;
    height: 20px;
    margin-left: 2px;
    padding: 0 6px;
    border: 1px solid var(--border);
    border-radius: 3px;
    background: var(--bg-pane);
    color: var(--fg-muted);
    font-size: 11px;
    cursor: pointer;
  }
  .small:hover {
    color: var(--fg);
  }
  form input {
    flex: 1;
    min-width: 0;
    height: 22px;
    border: 1px solid var(--accent);
    border-radius: 3px;
    background: var(--bg);
    color: var(--fg);
  }
  hr {
    margin: 4px 8px;
    border: none;
    border-top: 1px solid var(--border);
  }
</style>
