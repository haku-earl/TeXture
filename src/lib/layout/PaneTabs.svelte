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
    /** たたんで見出しだけにしているか。渡すと、見出しの右端に開閉のボタンを出す */
    collapsed?: boolean
    children: Snippet<[string]>
  }

  let { tabs, active = $bindable(), label, collapsed = $bindable(), children }: Props = $props()
</script>

<section class="pane">
  <div class="tabs" role="tablist" aria-label={label}>
    {#each tabs as tab (tab.id)}
      <button
        type="button"
        role="tab"
        class={{ active: tab.id === active }}
        aria-selected={tab.id === active}
        onclick={() => {
          active = tab.id
          if (collapsed) collapsed = false
        }}
      >
        {tab.label}
      </button>
    {/each}
    {#if collapsed !== undefined}
      <button
        type="button"
        class="fold"
        title="{collapsed ? '開く' : 'たたむ'} (Ctrl+J)"
        aria-label="{label}を{collapsed ? '開く' : 'たたむ'}"
        aria-expanded={!collapsed}
        onclick={() => (collapsed = !collapsed)}
      >
        <svg class={{ up: collapsed }} viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <path d="M3 6l5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.5" />
        </svg>
      </button>
    {/if}
  </div>
  {#if !collapsed}
    <div class="body" role="tabpanel">
      {@render children(active)}
    </div>
  {/if}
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
  .tabs .fold {
    display: flex;
    align-items: center;
    margin-left: auto;
  }
  .fold svg.up {
    transform: rotate(180deg);
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow: auto;
  }
</style>
