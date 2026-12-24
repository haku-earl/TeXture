<!-- ショートカットの一覧（SPEC.md §4.8）。F1 で開く。 -->
<script lang="ts">
  import Modal from '../layout/Modal.svelte'
  import { filterShortcuts, GROUPS } from './shortcuts'

  let { onclose }: { onclose: () => void } = $props()

  let query = $state('')
  const groups = $derived(filterShortcuts(GROUPS, query))
</script>

<Modal title="ショートカット" width="860px" height="700px" {onclose}>
  <div class="filter">
    <!-- svelte-ignore a11y_autofocus -->
    <input
      type="search"
      autofocus
      placeholder="操作やキーで絞り込む（例: 検索、ctrl+shift）"
      aria-label="ショートカットを絞り込む"
      bind:value={query}
    />
  </div>
  <div class="scroll"><div class="groups">
    {#each groups as group (group.title)}
      <section>
        <h3>{group.title}</h3>
        <dl>
          {#each group.items as shortcut (shortcut.label)}
            <div>
              <dt>{shortcut.label}</dt>
              <dd>
                {#each shortcut.keys as key, i (key)}{#if i > 0}<span> / </span>{/if}<kbd>{key}</kbd>{/each}
              </dd>
            </div>
          {/each}
        </dl>
      </section>
    {:else}
      <p>見つかりません</p>
    {/each}
  </div></div>
</Modal>

<style>
  .filter {
    flex: none;
    padding: 12px 20px;
  }
  input {
    width: 100%;
    height: 28px;
    padding: 0 8px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: var(--fg);
  }
  .scroll {
    flex: 1;
    min-height: 0;
    padding: 0 20px 16px;
    overflow: auto;
  }
  /* 段組みは、高さの決まった入れ物に直接掛けると横にはみ出す */
  .groups {
    columns: 2 340px;
    column-gap: 32px;
  }
  section {
    margin-bottom: 16px;
    break-inside: avoid;
  }
  h3 {
    margin: 0 0 4px;
    padding-bottom: 4px;
    border-bottom: 1px solid var(--border);
    font-size: 13px;
  }
  dl {
    margin: 0;
  }
  dl div {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    padding: 3px 0;
  }
  dd {
    flex: none;
    margin: 0;
    color: var(--fg-muted);
  }
  kbd {
    padding: 1px 5px;
    border: 1px solid var(--border);
    border-radius: 3px;
    background: var(--bg);
    color: var(--fg);
    font-family: inherit;
    font-size: 12px;
  }
  p {
    color: var(--fg-muted);
  }
</style>
