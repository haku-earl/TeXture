<!-- ルートファイルが自動で決まらないとき（SPEC.md §4.1 の 4）に、候補から選んでもらう -->
<script lang="ts">
  import { relativeTo } from '../paths'
  import type { BuildController } from './build.svelte'

  let { build, folder }: { build: BuildController; folder: string } = $props()

  let dialog = $state<HTMLDialogElement>()

  $effect(() => {
    if (build.picking && dialog && !dialog.open) dialog.showModal()
  })
</script>

{#if build.picking}
  <dialog bind:this={dialog} onclose={() => build.pick(null)} aria-labelledby="root-picker-title">
    <h2 id="root-picker-title">ルートファイルを選んでください</h2>
    <p>
      このフォルダには <code>\documentclass</code> を含むファイルが複数あります。
      ビルドするファイルを選んでください（このフォルダについて記憶します）。
    </p>
    <ul>
      {#each build.picking.candidates as path (path)}
        <li>
          <button type="button" onclick={() => build.pick(path)}>{relativeTo(path, folder)}</button>
        </li>
      {/each}
    </ul>
    <div class="actions">
      <button type="button" onclick={() => build.pick(null)}>キャンセル</button>
    </div>
  </dialog>
{/if}

<style>
  dialog {
    width: min(480px, 90vw);
    padding: 16px 20px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg-pane);
    color: var(--fg);
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 45%);
  }
  h2 {
    margin: 0 0 8px;
    font-size: 15px;
  }
  p {
    margin: 0 0 12px;
    color: var(--fg-muted);
    line-height: 1.6;
  }
  ul {
    max-height: 50vh;
    margin: 0;
    padding: 0;
    overflow: auto;
    list-style: none;
  }
  li button {
    width: 100%;
    padding: 6px 10px;
    border: 1px solid transparent;
    border-radius: 4px;
    background: none;
    color: var(--fg);
    font-family: var(--font-mono);
    text-align: left;
    cursor: pointer;
  }
  li button:hover,
  li button:focus-visible {
    border-color: var(--accent);
    background: var(--bg-hover);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    margin-top: 12px;
  }
  .actions button {
    height: 28px;
    padding: 0 14px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: var(--fg);
    cursor: pointer;
  }
</style>
