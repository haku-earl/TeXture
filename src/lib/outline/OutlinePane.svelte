<!-- 左ペインのアウトライン。見出しと \label の一覧で、押すとその行へ移る（SPEC.md §3） -->
<script lang="ts">
  import { basename } from '../paths'
  import type { OutlineController } from './outline.svelte'

  let { outline, hasDoc }: { outline: OutlineController; hasDoc: boolean } = $props()

  let list = $state<HTMLElement>()

  /** その見出しの中に項目があるか（畳めるか） */
  const parents = $derived(
    new Set(outline.items.filter((item, i) => outline.items[i + 1]?.depth > item.depth).map((item) => item.key)),
  )

  // カーソルのある節が一覧の外に出たら、見えるところまで動かす
  $effect(() => {
    if (outline.current) list?.querySelector('.current')?.scrollIntoView({ block: 'nearest' })
  })
</script>

<div class="outline">
  <label class="option">
    <input
      type="checkbox"
      checked={outline.showLabels}
      onchange={(e) => outline.setShowLabels(e.currentTarget.checked)}
    />
    ラベルも表示
  </label>
  {#if outline.visible.length === 0}
    <p class="placeholder">
      {hasDoc ? '見出し（\\section など）はありません' : 'ファイルを開くと、見出しとラベルの一覧が出ます'}
    </p>
  {:else}
    <ul bind:this={list}>
      {#each outline.visible as item (item.key)}
        <li class={[item.kind, { current: item.key === outline.current?.key }]} style:--depth={item.depth}>
          {#if parents.has(item.key)}
            {const closed = $derived(outline.collapsed.has(item.key))}
            <button
              type="button"
              class="fold"
              aria-label={closed ? '展開' : '折りたたむ'}
              aria-expanded={!closed}
              onclick={() => outline.toggle(item)}>{closed ? '▸' : '▾'}</button
            >
          {:else}
            <span class="fold"></span>
          {/if}
          <button
            type="button"
            class="item"
            title="{item.title}（{basename(item.path)} {item.line} 行目）"
            onclick={() => outline.open(item)}
          >
            {#if item.kind === 'label'}<span class="kind">{item.detail || 'ラベル'}</span>{/if}{item.title}
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .outline {
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  .option {
    display: flex;
    flex: none;
    align-items: center;
    gap: 4px;
    padding: 6px 10px;
    color: var(--fg-muted);
  }
  .option input {
    margin: 0;
  }
  ul {
    flex: 1;
    min-height: 0;
    margin: 0;
    padding: 0 0 8px;
    overflow: auto;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    padding-left: calc(4px + var(--depth) * 14px);
  }
  li:hover {
    background: var(--bg-hover);
  }
  li.current {
    background: var(--accent-soft);
  }
  button {
    border: none;
    background: none;
    color: inherit;
    cursor: pointer;
  }
  .fold {
    flex: none;
    width: 16px;
    padding: 0;
    color: var(--fg-muted);
  }
  .item {
    flex: 1;
    min-width: 0;
    padding: 3px 6px 3px 2px;
    overflow: hidden;
    font-family: var(--font-mixed);
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .label .item {
    color: var(--fg-muted);
  }
  .kind {
    margin-right: 6px;
    padding: 0 4px;
    border: 1px solid var(--border);
    border-radius: 3px;
    font-size: 11px;
  }
</style>
