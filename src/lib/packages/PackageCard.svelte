<!-- パッケージ 1 つ分のカード（SPEC.md §4.9「表示と操作」）。 -->
<script lang="ts">
  import type { Package } from '../ipc'
  import type { PackagesController } from './packages.svelte'

  interface Props {
    packages: PackagesController
    item: Package
    /** topic の key → 日本語名 */
    topicNames: Map<string, string>
  }

  let { packages, item, topicNames }: Props = $props()

  /** 一覧から選べる \usepackage の名前の数 */
  const MAX_STYLES = 60

  let open = $state(false)
  let chosen = $state<string | null>(null)
  /** フォルダを選ぶ欄を開いている */
  let choosing = $state(false)
  let newFolder = $state('')

  const style = $derived(chosen ?? item.styles[0])
  const favorite = $derived(packages.folders.favorites.includes(item.name))
  const inFolders = $derived(packages.folders.folder.filter((f) => f.packages.includes(item.name)).length)
  const detail = $derived(packages.details.get(item.name))
  let chosenClass = $state<string | null>(null)
  const className = $derived(
    chosenClass ?? item.classes.find((c) => packages.usedClasses.includes(c)) ?? item.classes[0],
  )
  const used = $derived(
    item.styles.some((s) => packages.used.includes(s)) || item.classes.some((c) => packages.usedClasses.includes(c)),
  )
</script>

{#snippet classButton()}
  {#if className}
    <button
      type="button"
      class="insert"
      title="文書クラスを {className} に替える（オプションは残します）"
      onclick={() => packages.setClass(item.name, className)}>\documentclass{'{'}{className}{'}'}</button
    >
    {#if item.classes.length > 1}
      <select aria-label="文書クラス" value={className} onchange={(e) => (chosenClass = e.currentTarget.value)}>
        {#each item.classes as name (name)}
          <option value={name}>{name}</option>
        {/each}
      </select>
    {/if}
  {/if}
{/snippet}

<article class="card">
  <div class="head">
    <button type="button" class="name" aria-expanded={open} title="詳しい説明を表示" onclick={() => (open = !open)}>
      <span class="twisty" aria-hidden="true">{open ? '▾' : '▸'}</span>{item.name}
    </button>
    {#if !item.installed}
      <span class="badge missing" title="このパソコンの TeX Live には入っていません">未インストール</span>
    {:else if used}
      <span class="badge used">使用中</span>
    {:else}
      <span class="badge">インストール済み</span>
    {/if}
    <button
      type="button"
      class={['star', { on: favorite }]}
      title={favorite ? 'お気に入りから外す' : 'お気に入りに入れる'}
      aria-label="お気に入り"
      aria-pressed={favorite}
      onclick={() => packages.toggleFavorite(item.name)}>{favorite ? '★' : '☆'}</button
    >
  </div>
  <p class="caption">{item.caption}</p>

  {#if open}
    {#if item.bundle}<p class="meta">{item.bundle} に含まれています</p>{/if}
    <p class="description">{detail?.description || item.description || '（詳しい説明はありません）'}</p>
    {#if detail}
      <p class="meta">
        {[detail.version && `版 ${detail.version}`, detail.date && `最終更新 ${detail.date}`, detail.license]
          .filter(Boolean)
          .join(' ・ ')}
      </p>
    {:else}
      <button type="button" class="link" disabled={packages.fetching} onclick={() => packages.loadDetail(item.name)}>
        CTAN で版と更新日を調べる
      </button>
    {/if}
  {/if}

  {#if item.topics.length > 0}
    <div class="topics">
      {#each item.topics as key (key)}
        <button
          type="button"
          title="この分類のパッケージを表示 ({key})"
          onclick={() => {
            packages.search('')
            packages.openScope({ kind: 'topic', category: '', key })
          }}>{topicNames.get(key) ?? key}</button
        >
      {/each}
    </div>
  {/if}

  <div class="actions">
    {#if packages.kind === 'class' || !item.inClassTab}{@render classButton()}{/if}
    {#if packages.kind === 'package' && style}
      <button type="button" class="insert" title="プリアンブルに挿入" onclick={() => packages.insert(item.name, style)}
        >\usepackage{'{'}{style}{'}'}</button
      >
      {#if item.styles.length > 1 && open}
        <select aria-label="挿入する名前" value={style} onchange={(e) => (chosen = e.currentTarget.value)}>
          {#each item.styles.slice(0, MAX_STYLES) as name (name)}
            <option value={name}>{name}</option>
          {/each}
        </select>
      {/if}
    {/if}
    {#if !item.installed && packages.catalog?.texlive}
      <button
        type="button"
        title="TeX Live に入れる（入れる前に確認します）"
        disabled={packages.install !== null}
        onclick={() => packages.planInstall([item.name])}>インストール</button
      >
    {/if}
    {#if item.installed}
      <button type="button" title="texdoc でマニュアルを開く" onclick={() => packages.openManual(item.name)}
        >マニュアル</button
      >
    {/if}
    <button type="button" title="ブラウザーで CTAN のページを開く" onclick={() => packages.openCtanPage(item.name)}
      >CTAN</button
    >
    <button
      type="button"
      title="自分用のフォルダに入れる・外す"
      aria-expanded={choosing}
      onclick={() => (choosing = !choosing)}>フォルダ{inFolders > 0 ? ` (${inFolders})` : ''} {choosing ? '▴' : '▾'}</button
    >
  </div>
  {#if choosing}
    <div class="folders">
      {#each packages.folders.folder as folder (folder.name)}
        <label>
          <input
            type="checkbox"
            checked={folder.packages.includes(item.name)}
            onchange={() => packages.toggleInFolder(folder.name, item.name)}
          />{folder.name}
        </label>
      {/each}
      <form
        onsubmit={(e) => {
          e.preventDefault()
          if (packages.saveFolder(newFolder)) {
            packages.toggleInFolder(newFolder.trim(), item.name)
            newFolder = ''
          }
        }}
      >
        <input aria-label="新しいフォルダの名前" placeholder="新しいフォルダの名前" bind:value={newFolder} />
        <button type="submit" disabled={!newFolder.trim()}>作って入れる</button>
      </form>
    </div>
  {/if}
</article>

<style>
  .card {
    padding: 8px 10px;
    border-bottom: 1px solid var(--border);
  }
  .head {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .name {
    min-width: 0;
    padding: 0;
    overflow: hidden;
    border: none;
    background: none;
    color: var(--fg);
    font-family: var(--font-mixed);
    font-size: 14px;
    font-weight: 600;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: pointer;
  }
  .twisty {
    display: inline-block;
    width: 14px;
    color: var(--fg-muted);
    font-size: 11px;
  }
  .badge {
    flex: none;
    color: var(--fg-muted);
    font-size: 11px;
  }
  .badge.used {
    color: var(--success);
  }
  .badge.missing {
    color: var(--warning);
  }
  .star {
    margin-left: auto;
    padding: 0 4px;
    border: none;
    background: none;
    color: var(--fg-muted);
    font-size: 16px;
    line-height: 1;
    cursor: pointer;
  }
  .star.on {
    color: var(--warning);
  }
  p {
    margin: 4px 0;
    font-family: var(--font-mixed);
    overflow-wrap: anywhere;
  }
  .description {
    color: var(--fg-muted);
    line-height: 1.5;
    white-space: pre-line;
    user-select: text;
  }
  .meta,
  .topics,
  .actions,
  .folders {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    margin-top: 6px;
  }
  .folders {
    gap: 4px 10px;
    padding: 6px 8px;
    border: 1px solid var(--border);
    border-radius: 3px;
    font-size: 12px;
  }
  .folders form {
    display: flex;
    gap: 4px;
  }
  .folders form input {
    width: 150px;
    height: 22px;
    padding: 0 6px;
    border: 1px solid var(--border);
    border-radius: 3px;
    background: var(--bg);
    color: var(--fg);
  }
  .folders form button {
    height: 22px;
    padding: 0 8px;
    border: 1px solid var(--border);
    border-radius: 3px;
    background: var(--bg-pane);
    color: var(--fg);
    cursor: pointer;
  }
  .folders form button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .folders label {
    display: inline-flex;
    align-items: center;
    gap: 3px;
  }
  .topics button {
    padding: 0 6px;
    border: none;
    border-radius: 8px;
    background: var(--bg-hover);
    color: var(--fg-muted);
    font-size: 11px;
    line-height: 17px;
    cursor: pointer;
  }
  .topics button:hover {
    color: var(--fg);
  }
  .actions button,
  .actions select {
    max-width: 100%;
    height: 22px;
    padding: 0 8px;
    overflow: hidden;
    border: 1px solid var(--border);
    border-radius: 3px;
    background: var(--bg-pane);
    color: var(--fg);
    font-size: 12px;
    text-overflow: ellipsis;
  }
  .actions button {
    cursor: pointer;
  }
  .actions button:hover {
    background: var(--bg-hover);
  }
  .actions .insert {
    border-color: var(--accent);
    font-family: var(--font-mono);
  }
  .link {
    padding: 0;
    border: none;
    background: none;
    color: var(--accent);
    font-size: 12px;
    cursor: pointer;
  }
  .link:disabled {
    opacity: 0.6;
    cursor: default;
  }
</style>
