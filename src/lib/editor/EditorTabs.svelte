<!-- 開いているファイルのタブ。● は未保存、取り消し線はディスク上から消えたファイル。 -->
<script lang="ts">
  import type { Workspace } from '../workspace.svelte'

  let { ws }: { ws: Workspace } = $props()

  let bar: HTMLDivElement

  // 表示したファイルのタブが見えるようにする（問題パネルや逆方向検索から開いたとき）
  $effect(() => {
    void ws.activePath
    bar.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  })
</script>

<div class="tabs" role="tablist" aria-label="開いているファイル" bind:this={bar}>
  {#each ws.docs as doc (doc.path)}
    {const active = $derived(doc.path === ws.activePath)}
    <div
      class={['tab', { active, missing: doc.missing }]}
      role="tab"
      tabindex={active ? 0 : -1}
      aria-selected={active}
      title={doc.missing ? `${doc.path}\n（ディスク上にありません。保存すると作り直します）` : doc.path}
      onclick={() => (ws.activePath = doc.path)}
      onkeydown={(e) => e.key === 'Enter' && (ws.activePath = doc.path)}
      onauxclick={(e) => e.button === 1 && ws.close(doc)}
    >
      <span class="name">{doc.name}</span>
      <button
        type="button"
        class={['close', { dirty: doc.dirty }]}
        aria-label="{doc.name} を閉じる"
        title="閉じる (Ctrl+W)"
        onclick={(e) => {
          e.stopPropagation()
          ws.close(doc)
        }}
      ></button>
    </div>
  {/each}
</div>

<style>
  .tabs {
    display: flex;
    flex: none;
    height: 32px;
    overflow-x: auto;
    overflow-y: hidden;
    border-bottom: 1px solid var(--border);
    background: var(--bg-toolbar);
    scrollbar-width: thin;
  }
  .tab {
    display: flex;
    flex: none;
    align-items: center;
    gap: 4px;
    padding: 0 4px 0 12px;
    border-right: 1px solid var(--border);
    color: var(--fg-muted);
    cursor: pointer;
    user-select: none;
  }
  .tab:hover {
    background: var(--bg-hover);
  }
  .tab.active {
    background: var(--bg);
    color: var(--fg);
    box-shadow: inset 0 -2px 0 var(--accent);
  }
  .tab.missing .name {
    text-decoration: line-through;
  }
  .close {
    width: 20px;
    height: 20px;
    border: none;
    border-radius: 4px;
    background: none;
    color: var(--fg-muted);
    cursor: pointer;
  }
  /* 通常は × 、未保存なら ●（ホバーで × に戻る） */
  .close::before {
    content: '×';
  }
  .close.dirty::before {
    content: '●';
    font-size: 10px;
  }
  .close:hover {
    background: var(--bg-hover);
    color: var(--fg);
  }
  .close.dirty:hover::before {
    content: '×';
    font-size: inherit;
  }
</style>
