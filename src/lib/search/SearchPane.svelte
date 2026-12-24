<!-- 左ペインの検索。フォルダの中の .tex などをまとめて検索・置換する（SPEC.md §4.8） -->
<script lang="ts">
  import { untrack } from 'svelte'
  import { SvelteSet } from 'svelte/reactivity'
  import { basename } from '../paths'
  import type { SearchController } from './search.svelte'

  let { search, hasFolder }: { search: SearchController; hasFolder: boolean } = $props()

  let field = $state<HTMLInputElement>()
  const closed = new SvelteSet<string>()

  $effect(() => {
    void search.focusRequests
    untrack(() => field?.select())
  })

  function toggle(path: string) {
    if (!closed.delete(path)) closed.add(path)
  }
</script>

<div class="search">
  <div class="form">
    <input
      type="text"
      bind:this={field}
      bind:value={search.query.text}
      oninput={() => search.schedule()}
      onkeydown={(e) => e.key === 'Enter' && !e.isComposing && search.run()}
      disabled={!hasFolder}
      placeholder="フォルダ全体を検索"
      aria-label="検索"
      spellcheck="false"
    />
    <div class="options">
      <label><input type="checkbox" bind:checked={search.query.caseSensitive} onchange={() => search.run()} />大文字と小文字を区別</label>
      <label><input type="checkbox" bind:checked={search.query.wholeWord} onchange={() => search.run()} />単語単位</label>
      <label
        ><input type="checkbox" bind:checked={search.query.regexp} onchange={() => search.run()} />正規表現</label
      >
    </div>
    <div class="replace">
      <input
        type="text"
        bind:value={search.replacement}
        disabled={!hasFolder}
        placeholder={search.query.regexp ? '置換（$1 で括弧の中身）' : '置換'}
        aria-label="置換"
        spellcheck="false"
      />
      <button
        type="button"
        class="plain"
        disabled={search.total === 0 || search.busy}
        title="見つかったものをすべて置換する（確認します）"
        onclick={() => search.replaceAll()}>すべて置換</button
      >
    </div>
  </div>

  {#if search.error}
    <p class="message error">{search.error}</p>
  {/if}
  {#if search.notice}
    <p class="message" role="status">
      {search.notice}
      {#if search.written.length > 0}
        <button type="button" class="plain" disabled={search.busy} onclick={() => search.undo()}
          >書き換えた {search.written.length} ファイルを元に戻す</button
        >
      {/if}
    </p>
  {/if}
  {#if search.query.text && !search.error}
    <p class="message" role="status">
      {#if search.total > 0}
        {search.results.length} ファイルに {search.total} 件{search.shown < search.total
          ? `（${search.shown} 件まで表示）`
          : ''}
      {:else if search.searching}
        検索中…
      {:else}
        見つかりません
      {/if}
    </p>
  {/if}
  {#if search.query.text && search.skipped.length > 0}
    <p class="message" title={search.skipped.join('\n')}>
      UTF-8 でないか大きすぎるため探せなかったファイル: {search.skipped.map(basename).slice(0, 3).join('、')}{search
        .skipped.length > 3
        ? ` ほか ${search.skipped.length - 3} 個`
        : ''}
    </p>
  {/if}

  <ul class="results">
    {#each search.results as file (file.path)}
      <li>
        <div class="file">
          <button
            type="button"
            class="name"
            title={file.path}
            aria-expanded={!closed.has(file.path)}
            onclick={() => toggle(file.path)}
            >{closed.has(file.path) ? '▸' : '▾'} {file.name} <span class="count">{file.count}</span></button
          >
          <button
            type="button"
            class="action"
            disabled={search.busy}
            title="このファイルの {file.count} 件を置換する"
            onclick={() => search.replaceAll(file.path)}>置換</button
          >
        </div>
        {#if !closed.has(file.path)}
          <ul>
            {#each file.matches as match (match.from)}
              <li class="match">
                <button
                  type="button"
                  class="line"
                  title="{match.line} 行目"
                  onclick={() => search.open(file.path, match)}
                  ><span class="number">{match.line}</span>{match.before}<mark>{match.text}</mark>{match.after}</button
                >
                <button
                  type="button"
                  class="action"
                  disabled={search.busy}
                  title="この 1 件を置換する"
                  onclick={() => search.replaceOne(file.path, match)}>置換</button
                >
              </li>
            {/each}
          </ul>
        {/if}
      </li>
    {/each}
  </ul>
</div>

<style>
  .search {
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  .form {
    display: flex;
    flex: none;
    flex-direction: column;
    gap: 6px;
    padding: 8px;
  }
  input[type='text'] {
    width: 100%;
    min-width: 0;
    height: 26px;
    padding: 0 6px;
    border: 1px solid var(--border);
    border-radius: 3px;
    background: var(--bg);
    color: var(--fg);
    font-family: var(--font-mono);
  }
  .options {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 10px;
    color: var(--fg-muted);
  }
  .options label {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    white-space: nowrap;
  }
  .options input {
    margin: 0;
  }
  .replace {
    display: flex;
    gap: 4px;
  }
  button {
    cursor: pointer;
  }
  button:disabled {
    cursor: default;
    opacity: 0.6;
  }
  .plain {
    flex: none;
    padding: 2px 8px;
    border: 1px solid var(--border);
    border-radius: 3px;
    background: var(--bg-toolbar);
    color: var(--fg);
  }
  .plain:not(:disabled):hover {
    background: var(--bg-hover);
  }
  .message {
    flex: none;
    margin: 0;
    padding: 0 10px 6px;
    color: var(--fg-muted);
    line-height: 1.5;
  }
  .message.error {
    color: var(--error);
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .results {
    flex: 1;
    min-height: 0;
    overflow: auto;
  }
  .file,
  .match {
    display: flex;
    align-items: center;
  }
  .match {
    position: relative;
  }
  .file {
    position: sticky;
    z-index: 1;
    top: 0;
    background: var(--bg-pane);
  }
  .file:hover,
  .match:hover {
    background: var(--bg-hover);
  }
  .name,
  .line {
    flex: 1;
    min-width: 0;
    padding: 3px 8px;
    overflow: hidden;
    border: none;
    background: none;
    color: var(--fg);
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .name {
    font-family: var(--font-mixed);
    font-weight: 600;
  }
  .count {
    color: var(--fg-muted);
    font-weight: normal;
  }
  .line {
    padding-left: 12px;
    font-family: var(--font-mixed);
    white-space: pre;
  }
  .number {
    display: inline-block;
    min-width: 28px;
    margin-right: 6px;
    color: var(--fg-muted);
    text-align: right;
  }
  mark {
    background: var(--found-current);
    color: inherit;
  }
  .action {
    position: absolute;
    right: 6px;
    padding: 0 6px;
    border: 1px solid var(--border);
    border-radius: 3px;
    background: var(--bg-toolbar);
    color: var(--fg);
    font-size: 12px;
    opacity: 0;
  }
  .file:hover .action,
  .match:hover .action,
  .action:focus-visible {
    opacity: 1;
  }
</style>
