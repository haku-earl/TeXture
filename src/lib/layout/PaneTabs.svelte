<!-- タブ見出し付きのペイン。中身は children スニペットに選択中のタブ ID を渡して描画する。 -->
<script lang="ts" module>
  export interface PaneTab {
    id: string
    label: string
  }
</script>

<script lang="ts">
  import type { Snippet } from 'svelte'

  interface Props {
    tabs: PaneTab[]
    /** 選択中のタブ ID（親と双方向バインド） */
    active: string
    /** 支援技術向けのタブ列の名前 */
    label: string
    children: Snippet<[string]>
  }

  let { tabs, active = $bindable(), label, children }: Props = $props()
</script>

<section class="pane">
  <div class="tabs" role="tablist" aria-label={label}>
    {#each tabs as tab (tab.id)}
      <button
        type="button"
        role="tab"
        class={{ active: tab.id === active }}
        aria-selected={tab.id === active}
        onclick={() => (active = tab.id)}
      >
        {tab.label}
      </button>
    {/each}
  </div>
  <div class="body" role="tabpanel">
    {@render children(active)}
  </div>
</section>

<style>
  .pane {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    height: 100%;
    background: var(--bg-pane);
  }
  .tabs {
    display: flex;
    flex: none;
    height: 30px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-toolbar);
  }
  .tabs button {
    padding: 0 12px;
    border: none;
    border-bottom: 2px solid transparent;
    background: none;
    color: var(--fg-muted);
    cursor: pointer;
  }
  .tabs button:hover {
    color: var(--fg);
    background: var(--bg-hover);
  }
  .tabs button.active {
    color: var(--fg);
    border-bottom-color: var(--accent);
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow: auto;
  }
</style>
