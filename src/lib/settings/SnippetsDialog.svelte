<!--
  スニペットの確認と編集（SPEC.md §4.4）。設定画面の上に開く。
  書き込みは Rust（snippets.rs）が %APPDATA%/TeXture/snippets/ のファイルに行う。
-->
<script lang="ts">
  import { ask } from '@tauri-apps/plugin-dialog'
  import { tick } from 'svelte'
  import * as ipc from '../ipc'
  import { filterSnippets, prefixError } from './snippets'

  interface Props {
    loaded: ipc.LoadedSnippets
    /** 書き込んだ後のスニペットを補完に反映する */
    onapply: (loaded: ipc.LoadedSnippets) => void
    onclose: () => void
  }

  let { loaded, onapply, onclose }: Props = $props()

  const EMPTY: ipc.Snippet = { prefix: '', detail: '', body: '', math: false }

  let query = $state('')
  /** 編集しているものの prefix。新しく作っているなら null */
  let original = $state<string | null>(null)
  let draft = $state<ipc.Snippet>({ ...EMPTY })
  /** 編集を始めたときの内容（変えたかどうかを比べる） */
  let start = $state.raw<ipc.Snippet>(EMPTY)
  let failure = $state<string | null>(null)
  let saved = $state(false)
  let saving = $state(false)
  let prefixInput: HTMLInputElement

  const shown = $derived(filterSnippets(loaded.snippets, query))
  const entry = $derived(loaded.snippets.find((s) => s.prefix === original) ?? null)
  const dirty = $derived(
    draft.prefix !== start.prefix ||
      draft.detail !== start.detail ||
      draft.body !== start.body ||
      draft.math !== start.math,
  )
  const invalid = $derived(
    prefixError(draft.prefix, original, loaded.snippets) ?? (draft.body.trim() ? null : '本文を入力してください'),
  )

  function edit(snippet: ipc.Snippet, from: string | null) {
    const { prefix, detail, body, math } = snippet
    original = from
    start = { prefix, detail, body, math }
    draft = { ...start }
    failure = null
    saved = false
  }

  // 開いたときは最初のものを見せる
  // svelte-ignore state_referenced_locally
  if (loaded.snippets.length > 0) edit(loaded.snippets[0], loaded.snippets[0].prefix)

  const kind = (s: ipc.SnippetEntry) => (!s.builtin ? '自分用' : s.file ? '同梱を変更' : '同梱')

  /** 保存していない変更があれば、捨ててよいかを聞く */
  async function canDiscard(): Promise<boolean> {
    if (!dirty) return true
    return ask('保存していない変更があります。捨ててもよいですか？', {
      title: 'TeXture',
      kind: 'warning',
      okLabel: '捨てる',
      cancelLabel: '編集に戻る',
    })
  }

  async function select(s: ipc.SnippetEntry) {
    if (s.prefix !== original && (await canDiscard())) edit(s, s.prefix)
  }

  async function create(from: ipc.Snippet) {
    const copy = { ...from, prefix: '' }
    if (!(await canDiscard())) return
    edit(EMPTY, null)
    draft = copy
    await tick()
    prefixInput.focus()
  }

  async function run(write: () => Promise<ipc.LoadedSnippets>, next: string | null) {
    if (saving) return
    saving = true
    try {
      const result = await write()
      onapply(result)
      const found = result.snippets.find((s) => s.prefix === next) ?? result.snippets[0]
      edit(found, found.prefix)
      saved = true
    } catch (e) {
      failure = String(e)
    } finally {
      saving = false
    }
  }

  function save() {
    if (invalid || !dirty) return
    const snippet = { ...draft }
    run(() => ipc.saveSnippet(original, snippet), snippet.prefix)
  }

  async function remove() {
    if (!entry) return
    const { prefix, builtin } = entry
    const ok = await ask(
      builtin ? `「${prefix}」を同梱の内容に戻します。変更した内容は消えます。` : `「${prefix}」を削除します。`,
      { title: 'TeXture', kind: 'warning', okLabel: builtin ? '戻す' : '削除', cancelLabel: 'キャンセル' },
    )
    if (ok) run(() => ipc.deleteSnippet(prefix), builtin ? prefix : null)
  }

  async function close() {
    if (await canDiscard()) onclose()
  }

  function open(dialog: HTMLDialogElement) {
    dialog.showModal()
  }

  function handleKeydown(e: KeyboardEvent) {
    // 後ろの画面のショートカット（文書の保存など）を動かさない
    e.stopPropagation()
    if (e.isComposing) return
    if (e.key === 'Escape') {
      // 続けて押すとブラウザが確認なしに閉じるので、自分で閉じる
      e.preventDefault()
      close()
    } else if (e.ctrlKey && e.key.toLowerCase() === 's') {
      e.preventDefault()
      save()
    } else if (e.key === 'F5' || (e.ctrlKey && e.key.toLowerCase() === 'r')) {
      e.preventDefault()
    }
  }

  /** 本文では Tab を字下げにする（execCommand なら Ctrl+Z で戻せる） */
  function handleBodyKeydown(e: KeyboardEvent) {
    if (e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.altKey || e.isComposing) return
    e.preventDefault()
    document.execCommand('insertText', false, '\t')
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<dialog
  {@attach open}
  aria-labelledby="snippets-title"
  onkeydown={handleKeydown}
  oncancel={(e) => {
    e.preventDefault()
    close()
  }}
>
  <header>
    <h2 id="snippets-title">スニペット</h2>
    <button type="button" class="close" aria-label="閉じる" onclick={close}>×</button>
  </header>

  <div class="body">
    <div class="list">
      <input type="search" placeholder="絞り込む" aria-label="スニペットを絞り込む" bind:value={query} />
      <ul>
        {#each shown as s (s.prefix)}
          <li>
            <button type="button" class={{ current: s.prefix === original }} onclick={() => select(s)}>
              <span class="name"><code>{s.prefix}</code><small class={{ own: s.file }}>{kind(s)}</small></span>
              <span class="detail">{s.detail}</span>
            </button>
          </li>
        {:else}
          <li class="note">見つかりません</li>
        {/each}
      </ul>
      <button type="button" class="plain" onclick={() => create(EMPTY)}>＋ 新しく作る</button>
    </div>

    <form
      onsubmit={(e) => {
        e.preventDefault()
        save()
      }}
    >
      {#if loaded.error}<p class="error">{loaded.error}</p>{/if}
      <label class="row">
        <span>入力する文字</span>
        <input
          type="text"
          class="mono"
          spellcheck="false"
          readonly={entry?.builtin}
          title={entry?.builtin ? '同梱のものの名前は変えられません。別の名前にするには「複製」を使ってください' : ''}
          bind:value={draft.prefix}
          bind:this={prefixInput}
        />
      </label>
      <label class="row">
        <span>説明</span>
        <input type="text" bind:value={draft.detail} />
      </label>
      <label class="check"><input type="checkbox" bind:checked={draft.math} />数式の中だけで候補に出す</label>
      <label class="text">
        <span>本文</span>
        <textarea class="mono" spellcheck="false" bind:value={draft.body} onkeydown={handleBodyKeydown}></textarea>
      </label>
      <p class="note">
        <code>{'${1:説明}'}</code> は <kbd>Tab</kbd> で順に移る場所、<code>{'${0}'}</code>
        は最後のカーソル位置です。同じ番号は同時に書き換わります。<code>{'\\{'}</code> と <code>{'\\}'}</code> は
        <code>{'\\\\{'}</code>
        <code>{'\\\\}'}</code> と書きます。
      </p>
      {#if failure}
        <p class="error" role="alert">{failure}</p>
      {:else if dirty && invalid}
        <p class="error">{invalid}</p>
      {/if}
      <div class="actions">
        <button type="submit" class="plain primary" disabled={!dirty || invalid !== null || saving}>保存</button>
        {#if entry}
          <button type="button" class="plain" onclick={() => create($state.snapshot(draft))}>複製</button>
        {/if}
        {#if entry?.file}
          <button type="button" class="plain" disabled={saving} onclick={remove}>
            {entry.builtin ? '同梱のものに戻す' : '削除'}
          </button>
        {/if}
        <span class="note" role="status">{saved && !dirty ? '反映しました' : ''}</span>
      </div>
      {#if entry?.file}<p class="note path">{entry.file}</p>{/if}
    </form>
  </div>
</dialog>

<style>
  dialog {
    width: min(900px, 94vw);
    height: min(640px, 88vh);
    padding: 0;
    overflow: hidden;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg-pane);
    color: var(--fg);
  }
  dialog[open] {
    display: flex;
    flex-direction: column;
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 35%);
  }
  header {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    padding: 10px 12px 10px 20px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-toolbar);
  }
  h2 {
    margin: 0;
    font-size: 15px;
  }
  .close {
    padding: 0 8px;
    border: none;
    background: none;
    color: var(--fg-muted);
    font-size: 20px;
    cursor: pointer;
  }
  .body {
    display: grid;
    flex: 1;
    grid-template-columns: 270px minmax(0, 1fr);
    min-height: 0;
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-height: 0;
    padding: 12px;
    border-right: 1px solid var(--border);
  }
  ul {
    flex: 1;
    min-height: 0;
    margin: 0;
    padding: 0;
    overflow: auto;
    list-style: none;
  }
  li button {
    display: block;
    width: 100%;
    padding: 5px 8px;
    border: none;
    border-radius: 4px;
    background: none;
    color: var(--fg);
    text-align: left;
    cursor: pointer;
  }
  li button:hover {
    background: var(--bg-hover);
  }
  li button.current {
    background: var(--accent-soft);
  }
  .name {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
  }
  small {
    color: var(--fg-muted);
    font-size: 11px;
  }
  small.own {
    color: var(--accent);
  }
  .detail {
    display: block;
    overflow: hidden;
    color: var(--fg-muted);
    font-size: 12px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  form {
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding: 12px 20px;
    overflow: auto;
  }
  .row {
    display: grid;
    flex: none;
    grid-template-columns: 110px minmax(0, 1fr);
    align-items: center;
    margin: 4px 0;
  }
  .check {
    display: flex;
    flex: none;
    align-items: center;
    gap: 6px;
    margin: 6px 0 6px 110px;
  }
  .text {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 4px;
    min-height: 140px;
  }
  textarea {
    flex: 1;
    padding: 6px 8px;
    resize: none;
    tab-size: 4;
    white-space: pre;
  }
  input[type='text'],
  input[type='search'],
  textarea {
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: var(--fg);
  }
  input[type='text'],
  input[type='search'] {
    height: 28px;
    padding: 0 8px;
  }
  input[readonly] {
    background: transparent;
    color: var(--fg-muted);
  }
  .mono {
    font-family: var(--font-mono);
  }
  .note {
    margin: 6px 0;
    color: var(--fg-muted);
    font-size: 12px;
    line-height: 1.6;
  }
  .path {
    overflow-wrap: anywhere;
  }
  .error {
    margin: 4px 0;
    color: var(--error);
    white-space: pre-wrap;
  }
  .actions {
    display: flex;
    flex: none;
    align-items: center;
    gap: 8px;
  }
  .plain {
    flex: none;
    height: 28px;
    padding: 0 14px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: var(--fg);
    cursor: pointer;
  }
  .plain:hover:not(:disabled) {
    background: var(--bg-hover);
  }
  .plain:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .primary:not(:disabled) {
    border-color: var(--accent);
  }
</style>
