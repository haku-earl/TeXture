<!-- ビルドログ（生ログ）。末尾を表示しているあいだは、新しい行に合わせてスクロールする -->
<script lang="ts">
  import type { BuildController } from './build.svelte'
  import { classifyLine } from './logText'

  let { build }: { build: BuildController } = $props()

  let box = $state<HTMLDivElement>()
  /** 末尾を表示しているか（利用者が上へスクロールしたら追従をやめる） */
  let following = true

  function handleScroll() {
    if (!box) return
    following = box.scrollTop + box.clientHeight >= box.scrollHeight - 8
  }

  $effect(() => {
    void build.log
    if (box && following) box.scrollTop = box.scrollHeight
  })
</script>

{#if build.log.length === 0}
  <p class="placeholder">ビルドログはまだありません（Ctrl+Alt+B でビルド）</p>
{:else}
  <div class="log" bind:this={box} onscroll={handleScroll} role="log" aria-label="ビルドログ">
    {#each build.log as entry, i (i)}
      <div class={['line', entry.stream, entry.stream !== 'info' && classifyLine(entry.text)]}>{entry.text}</div>
    {/each}
  </div>
{/if}

<style>
  .log {
    height: 100%;
    overflow: auto;
    padding: 4px 8px;
    font-family: var(--font-mono);
    font-size: 12px;
    line-height: 1.45;
    user-select: text;
  }
  .line {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    min-height: 1.45em;
  }
  .stderr {
    color: var(--log);
  }
  .info {
    color: var(--accent);
  }
  .warning {
    color: var(--warning);
  }
  .error {
    color: var(--error);
  }
</style>
