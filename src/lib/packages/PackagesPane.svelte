<!-- パッケージ検索パネル（SPEC.md §4.9）。検索欄と、ツリー・検索結果・「今の文書から探す」の結果。 -->
<script lang="ts">
  import { onMount } from 'svelte'
  import { KINDS, ofKind, SORTS } from './list'
  import InstallPanel from './InstallPanel.svelte'
  import PackageCard from './PackageCard.svelte'
  import PackageTree from './PackageTree.svelte'
  import type { PackagesController } from './packages.svelte'

  interface Props {
    packages: PackagesController
  }

  let { packages }: Props = $props()

  /** 一度に描く件数 */
  const PAGE = 50
  let limit = $state(PAGE)
  let list = $state<HTMLElement>()

  onMount(() => packages.open())

  const topicNames = $derived(
    new Map((packages.catalog?.categories ?? []).flatMap((c) => c.topics.map((t) => [t.key, t.name] as const))),
  )

  /** 開いているフォルダの名前と説明 */
  const place = $derived.by(() => {
    const scope = packages.scope
    switch (scope?.kind) {
      case undefined:
        return null
      case 'favorites':
        return { title: 'お気に入り', details: '' }
      case 'used':
        return { title: 'この文書で使用中', details: '' }
      case 'recent':
        return { title: '最近挿入したもの', details: '' }
      case 'folder':
        return { title: scope.name, details: '' }
      case 'topic': {
        const categories = packages.catalog?.categories ?? []
        const category = categories.find((c) => c.topics.some((t) => t.key === scope.key))
        const topic = category?.topics.find((t) => t.key === scope.key)
        return {
          title: `${scope.category || category?.name || ''} › ${topic?.name ?? scope.key}`,
          details: topic?.details ?? '',
        }
      }
    }
  })

  /** 開いているフォルダの、未インストールのもの */
  const missing = $derived(ofKind(packages.scoped ?? [], packages.kind).filter((p) => !p.installed).map((p) => p.name))

  const updated = $derived(
    packages.catalog?.ctanUpdated ? new Date(packages.catalog.ctanUpdated).toLocaleDateString('ja-JP') : null,
  )

  const count = $derived.by(() => {
    const all = packages.catalog?.packages ?? []
    const missing = all.filter((p) => !p.installed).length
    const text = (n: number) => n.toLocaleString('ja-JP')
    return `全 ${text(all.length)} 件${missing > 0 ? `（うち未インストール ${text(missing)} 件）` : ''}`
  })

  // 一覧が替わったら先頭から表示する
  $effect(() => {
    void packages.shown
    void packages.alternatives
    limit = PAGE
    list?.scrollTo({ top: 0 })
  })
</script>

<div class="packages-pane">
  <div class="kinds" role="tablist" aria-label="探すもの">
    {#each KINDS as kind (kind.value)}
      <button
        type="button"
        role="tab"
        aria-selected={packages.kind === kind.value}
        onclick={() => packages.setKind(kind.value)}
        >{kind.label}{#if packages.tabCounts}<span class="number">{packages.tabCounts[kind.value]}</span>{/if}</button
      >
    {/each}
  </div>
  <div class="bar">
    <input
      type="search"
      aria-label="パッケージを検索"
      placeholder={place ? 'このフォルダの中を検索' : packages.kind === 'class'
          ? '作りたい文書を入力（例: 日本語の論文、履歴書）'
          : 'したいことを入力（例: 定理を色付きの枠で囲みたい）'}
      value={packages.text}
      oninput={(e) => packages.search(e.currentTarget.value)}
    />
  </div>
  <div class="bar">
    <button
      type="button"
      title="文書で使っている{packages.kind === 'class' ? '文書クラス' : 'パッケージ'}の、代わりになるものを表示"
      disabled={!packages.catalog}
      onclick={() => packages.findAlternatives()}>今の文書から探す</button
    >
    <select aria-label="並べ替え" bind:value={packages.sort}>
      {#each SORTS as sort (sort.value)}
        <option value={sort.value}>{sort.label}</option>
      {/each}
    </select>
    <label><input type="checkbox" bind:checked={packages.installedOnly} />インストール済みのみ</label>
  </div>
  {#if packages.notice}
    <p class={['notice', { failed: packages.notice.failed }]} role="status">{packages.notice.text}</p>
  {/if}

  {#if place || packages.searching || packages.alternatives}
    <div class="place">
      <button type="button" title="フォルダの一覧に戻る" onclick={() => packages.reset()}>← 一覧</button>
      <span>{place?.title ?? (packages.alternatives ? '今の文書から探す' : '検索結果')}</span>
      {#if place?.details}<span class="details">{place.details}</span>{/if}
      {#if packages.scope?.kind === 'folder' || packages.scope?.kind === 'favorites'}
        {#if packages.kind === 'package'}
          <button
            type="button"
            class="all"
            title="中のパッケージの \usepackage を、まとめてプリアンブルに挿入"
            disabled={packages.scoped?.length === 0}
            onclick={() => packages.insertAll()}>まとめて挿入</button
          >
        {/if}
        {#if packages.catalog?.texlive && missing.length > 0}
          <button
            type="button"
            title="未インストールのパッケージを、まとめて TeX Live に入れる（入れる前に確認します）"
            disabled={packages.install !== null}
            onclick={() => packages.planInstall(missing)}>まとめてインストール（{missing.length}）</button
          >
        {/if}
      {/if}
    </div>
  {/if}

  {#if packages.install}
    <InstallPanel {packages} install={packages.install} />
  {/if}

  <div class="list" bind:this={list}>
    {#if packages.error}
      <p class="placeholder">{packages.error}</p>
    {:else if !packages.catalog}
      <p class="placeholder">パッケージの一覧を準備しています…</p>
    {:else if packages.alternatives}
      {#each packages.alternatives.used as used (used.name)}
        <section class="used">
          <h3>{used.name}</h3>
          {#if used.alternatives.length > 0}
            {#each used.alternatives as name (name)}
              {const item = $derived(packages.byName.get(name))}
              {#if item && (item.installed || !packages.installedOnly)}
                <button type="button" title="{name} を表示" onclick={() => packages.search(name)}>
                  <strong>{name}</strong> <span>{item.caption}</span>
                </button>
              {/if}
            {/each}
          {:else}
            <p>{used.package ? '似たパッケージはありません' : 'TeX Live と CTAN の一覧に無いパッケージです'}</p>
          {/if}
        </section>
      {:else}
        <p class="placeholder">
          {packages.kind === 'class'
            ? '文書クラスを指定した文書がありません（\\documentclass のある文書を開いてください）'
            : '文書で読み込んでいるパッケージはありません（\\usepackage のある文書を開いてください）'}
        </p>
      {/each}
    {:else if packages.shown}
      {#if packages.searching && packages.result}
        <p class="words">
          {#if packages.result.words.length > 0}
            探した言葉:
            {#each packages.result.words as word, i (word.text)}
              {i > 0 ? '／' : ''}<span title={word.terms.join(', ')}
                >{word.text}{word.terms[0] === word.text ? '' : ` (${word.terms.slice(0, 2).join(', ')})`}</span
              >
            {/each}
          {/if}
          {#if packages.result.unknown.length > 0}
            <br />辞書に無い言葉: {packages.result.unknown.join('、')}
          {/if}
        </p>
      {/if}
      {#each packages.shown.slice(0, limit) as item (item.name)}
        <PackageCard {packages} {item} {topicNames} />
      {:else}
        {#if !packages.searching}
          <p class="placeholder">{packages.kind === 'class' ? '文書クラス' : 'パッケージ'}はありません</p>
        {:else if packages.result}
          <p class="placeholder">
            見つかりませんでした。言い換えるか、英語で入力するか、フォルダの一覧からたどってください
          </p>
        {/if}
      {/each}
      {#if packages.shown.length > limit}
        <button type="button" class="more" onclick={() => (limit += PAGE)}
          >さらに表示（残り {packages.shown.length - limit} 件）</button
        >
      {/if}
      {#if packages.searching && !packages.scope && packages.similar.length > 0}
        <h3 class="similar">{packages.kind === 'class' ? '似た文書クラス' : '似た機能のパッケージ'}</h3>
        {#each packages.similar as item (item.name)}
          <PackageCard {packages} {item} {topicNames} />
        {/each}
      {/if}
      {#if packages.scope?.kind === 'topic' && packages.scope.key}
        {const key = $derived(packages.scope.key)}
        <button type="button" class="more" disabled={packages.fetching} onclick={() => packages.update(key)}
          >{packages.fetching ? '取得しています…' : 'TeX Live に無いものも CTAN から探す'}</button
        >
      {/if}
    {:else}
      <PackageTree {packages} catalog={packages.catalog} />
    {/if}
  </div>

  <div class="bar footer">
    <span
      >{packages.catalog && !packages.catalog.texlive ? 'TeX Live が見つかりません。' : ''}{packages.catalog ? `${count} ・ ` : ''}CTAN の一覧: {updated ?? '未取得'}</span
    >
    <button
      type="button"
      title="TeX Live に無いパッケージも探せるようにします"
      disabled={packages.fetching || !packages.catalog}
      onclick={() => packages.update(null)}>{packages.fetching ? '取得しています…' : 'CTAN から取得'}</button
    >
  </div>
</div>

<style>
  .packages-pane {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }
  .kinds {
    display: flex;
    flex: none;
    border-bottom: 1px solid var(--border);
  }
  .kinds button {
    height: 26px;
    padding: 0 12px;
    border: none;
    border-bottom: 2px solid transparent;
    background: none;
    color: var(--fg-muted);
    font-size: 12px;
  }
  .kinds button[aria-selected='true'] {
    border-bottom-color: var(--accent);
    color: var(--fg);
  }
  .kinds .number {
    margin-left: 6px;
    color: var(--fg-muted);
    font-size: 11px;
  }
  .bar {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
    padding: 4px 8px;
    color: var(--fg-muted);
    font-size: 12px;
  }
  .bar input[type='search'] {
    flex: 1;
    min-width: 0;
    height: 28px;
    padding: 0 8px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: var(--fg);
    font-size: 13px;
  }
  .bar button,
  .bar select,
  .place button {
    height: 22px;
    padding: 0 8px;
    border: 1px solid var(--border);
    border-radius: 3px;
    background: var(--bg-pane);
    color: var(--fg);
    font-size: 12px;
  }
  button:not(:disabled) {
    cursor: pointer;
  }
  .bar button:not(:disabled):hover,
  .place button:not(:disabled):hover {
    background: var(--bg-hover);
  }
  button:disabled {
    opacity: 0.6;
  }
  .bar label {
    display: inline-flex;
    align-items: center;
    gap: 3px;
  }
  .place {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 8px;
    padding: 4px 8px;
    border-top: 1px solid var(--border);
  }
  .place .all {
    margin-left: auto;
  }
  .details {
    color: var(--fg-muted);
    font-size: 11px;
  }
  .notice {
    flex: none;
    margin: 0;
    padding: 4px 10px;
    background: var(--bg-hover);
    font-family: var(--font-mixed);
    font-size: 12px;
    white-space: pre-line;
  }
  .notice.failed {
    color: var(--error);
  }
  .list {
    flex: 1;
    min-height: 0;
    overflow: auto;
    border-top: 1px solid var(--border);
  }
  .words {
    margin: 0;
    padding: 6px 10px;
    border-bottom: 1px solid var(--border);
    color: var(--fg-muted);
    font-size: 12px;
  }
  .more {
    display: block;
    width: 100%;
    padding: 8px;
    border: none;
    background: none;
    color: var(--accent);
  }
  h3 {
    margin: 0;
    padding: 8px 10px 4px;
    font-family: var(--font-mixed);
    font-size: 13px;
  }
  .similar {
    border-bottom: 1px solid var(--border);
    background: var(--bg-toolbar);
  }
  .used {
    padding-bottom: 6px;
    border-bottom: 1px solid var(--border);
  }
  .used button {
    display: block;
    width: 100%;
    padding: 2px 10px 2px 24px;
    overflow: hidden;
    border: none;
    background: none;
    color: var(--fg-muted);
    font-family: var(--font-mixed);
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .used button:hover {
    background: var(--bg-hover);
  }
  .used strong {
    color: var(--fg);
    font-weight: 600;
  }
  .used p {
    margin: 0;
    padding: 2px 10px 2px 24px;
    color: var(--fg-muted);
  }
  .footer {
    justify-content: space-between;
    border-top: 1px solid var(--border);
  }
</style>
