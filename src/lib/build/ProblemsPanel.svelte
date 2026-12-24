<!-- 問題パネル（SPEC.md §4.6）。エラー・警告・体裁の問題を日本語で並べ、クリックで該当行へ移る -->
<script lang="ts">
  import { SvelteSet } from 'svelte/reactivity'
  import type { Problem, ProblemSeverity } from '../ipc'
  import { relativeTo } from '../paths'
  import type { BuildController } from './build.svelte'

  interface Props {
    build: BuildController
    /** 開いているフォルダ（ファイル名をここからの相対パスで見せる） */
    folder: string | null
    /** 問題がクリックされたとき */
    onopen: (problem: Problem) => void
  }

  let { build, folder, onopen }: Props = $props()

  const KIND: Record<ProblemSeverity, { icon: string; label: string }> = {
    error: { icon: '✖', label: 'エラー' },
    warning: { icon: '▲', label: '警告' },
    layout: { icon: '◆', label: '体裁' },
  }

  /** 原文を表示している問題 */
  const expanded = new SvelteSet<Problem>()

  $effect(() => {
    void build.problems
    expanded.clear()
  })

  function placeOf(p: Problem): string {
    if (!p.file) return ''
    const name = folder ? relativeTo(p.file, folder) : p.file
    return p.line === null ? name : `${name}:${p.line}`
  }

  const emptyText = $derived.by(() => {
    switch (build.phase) {
      case 'idle':
      case 'running':
        return 'ビルドすると、エラーと警告がここに表示されます'
      case 'error':
        return 'ビルドできませんでした。理由はビルドログにあります'
      default:
        return '問題はありません'
    }
  })
</script>

{#if build.problems.length === 0}
  <p class="placeholder">{emptyText}</p>
{:else}
  <ul>
    {#each build.problems as p (p)}
      <li class={p.severity}>
        <div class="row">
          <button
            type="button"
            class="open"
            disabled={!p.file}
            title={p.file ? 'クリックで該当行へ' : undefined}
            onclick={() => onopen(p)}
          >
            <span class="icon" role="img" aria-label={KIND[p.severity].label}>{KIND[p.severity].icon}</span>
            <span class="text">
              <span class="head">
                <span class="title">{p.title}</span>
                {#if p.token}<code>{p.token}</code>{/if}
                <span class="place">{placeOf(p)}</span>
                <span class="source">{p.source}</span>
              </span>
              {#if p.hint}<span class="hint">{p.hint}</span>{/if}
            </span>
          </button>
          <button
            type="button"
            class="toggle"
            aria-expanded={expanded.has(p)}
            onclick={() => (expanded.has(p) ? expanded.delete(p) : expanded.add(p))}
          >
            {expanded.has(p) ? '原文を隠す' : '原文を表示'}
          </button>
        </div>
        {#if expanded.has(p)}<pre>{p.raw}</pre>{/if}
      </li>
    {/each}
  </ul>
{/if}

<style>
  ul {
    margin: 0;
    padding: 4px 0;
    list-style: none;
    font-family: var(--font-mixed);
  }
  li {
    border-bottom: 1px solid var(--border);
  }
  .row {
    display: flex;
    align-items: flex-start;
  }
  button {
    border: none;
    background: none;
    color: inherit;
    font-family: inherit;
  }
  button:not(:disabled) {
    cursor: pointer;
  }
  .open {
    display: flex;
    flex: 1;
    gap: 8px;
    min-width: 0;
    padding: 5px 8px 5px 12px;
    text-align: left;
  }
  .open:not(:disabled):hover,
  .toggle:hover {
    background: var(--bg-hover);
  }
  .icon {
    flex: none;
    width: 14px;
    text-align: center;
  }
  .error .icon {
    color: var(--error);
  }
  .warning .icon {
    color: var(--warning);
  }
  .layout .icon {
    color: var(--info);
  }
  .text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 10px;
  }
  .title,
  .place,
  code {
    overflow-wrap: anywhere;
  }
  code {
    padding: 0 4px;
    border-radius: 3px;
    background: var(--bg-hover);
  }
  .place {
    color: var(--accent);
  }
  .source,
  .hint {
    color: var(--fg-muted);
  }
  .toggle {
    flex: none;
    padding: 5px 12px;
    color: var(--fg-muted);
  }
  pre {
    margin: 0;
    padding: 6px 12px 8px 34px;
    background: var(--bg);
    font-size: 12px;
    line-height: 1.45;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    user-select: text;
  }
</style>
