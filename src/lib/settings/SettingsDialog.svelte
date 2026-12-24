<!--
  設定画面（SPEC.md §4.10）。変えるとすぐに config.toml に書き、反映する（コメントやほかの項目は残る）。
  レシピの中身のように、画面に無い項目は設定ファイルを直接編集する。
-->
<script lang="ts">
  import type { BuildController } from '../build/build.svelte'
  import * as ipc from '../ipc'
  import { relativeTo } from '../paths'
  import { clampFontSize, hasFont, installedFonts, MAX_FONT_SIZE, MIN_FONT_SIZE } from './appearance'

  interface Props {
    loaded: ipc.LoadedConfig
    build: BuildController
    folder: string | null
    /** 書き込んだ後の設定を反映する */
    onapply: (loaded: ipc.LoadedConfig) => void
    /** 設定ファイルをエディタで開く */
    onopenfile: () => void
    /** スニペットの画面を開く */
    onopensnippets: () => void
    onclose: () => void
  }

  let { loaded, build, folder, onapply, onopenfile, onopensnippets, onclose }: Props = $props()

  const config = $derived(loaded.config)
  const fonts = installedFonts()
  const fontMissing = $derived(!hasFont(config.editor.font_family))

  let failure = $state<string | null>(null)
  let roots = $state<string[]>([])
  let remembered = $state<string | null>(null)

  $effect(() => {
    if (!folder) return
    remembered = build.rememberedRoot(folder)
    ipc.rootCandidates(folder).then(
      (found) => (roots = found),
      () => (roots = []),
    )
  })

  type Section = 'build' | 'editor' | 'pdf' | 'tikz'
  async function save(section: Section, key: string, value: string | number | boolean) {
    try {
      const next = await ipc.setConfig(section, key, value)
      failure = null
      onapply(next)
    } catch (e) {
      failure = `設定を保存できませんでした: ${e}`
    }
  }

  function open(dialog: HTMLDialogElement) {
    dialog.showModal()
  }

  function chooseRoot(path: string) {
    if (!folder) return
    build.rememberRoot(folder, path || null)
    remembered = path || null
  }
</script>

{#snippet check(section: Section, key: string, value: boolean, label: string, note = '')}
  <label class="check">
    <input type="checkbox" checked={value} onchange={(e) => save(section, key, e.currentTarget.checked)} />
    <span>{label}{#if note}<small>{note}</small>{/if}</span>
  </label>
{/snippet}

<dialog {@attach open} {onclose} aria-labelledby="settings-title">
  <header>
    <h2 id="settings-title">設定</h2>
    <button type="button" class="close" aria-label="閉じる" onclick={onclose}>×</button>
  </header>

  <div class="body">
    {#if loaded.error}
      <p class="error">{loaded.error}</p>
      <p>設定ファイルの誤りを直すまで、この画面からは変えられません。</p>
    {/if}
    {#if failure}<p class="error" role="alert">{failure}</p>{/if}

    <fieldset disabled={loaded.error !== null}>
      <h3>表示</h3>
      <label class="row">
        <span>テーマ</span>
        <select value={config.editor.theme} onchange={(e) => save('editor', 'theme', e.currentTarget.value)}>
          <option value="dark">ダーク</option>
          <option value="light">ライト</option>
        </select>
      </label>
      <label class="row">
        <span>エディタのフォント</span>
        <input
          type="text"
          list="settings-fonts"
          value={config.editor.font_family}
          onchange={(e) => save('editor', 'font_family', e.currentTarget.value.trim())}
        />
        <datalist id="settings-fonts">
          {#each fonts as font (font)}<option value={font}></option>{/each}
        </datalist>
      </label>
      {#if fontMissing}
        <p class="note">このフォントはこのパソコンに見つかりません。代わりの等幅フォントで表示しています。</p>
      {/if}
      <label class="row">
        <span>文字の大きさ</span>
        <input
          type="number"
          min={MIN_FONT_SIZE}
          max={MAX_FONT_SIZE}
          value={config.editor.font_size}
          onchange={(e) => {
            const size = clampFontSize(e.currentTarget.valueAsNumber)
            e.currentTarget.value = String(size)
            save('editor', 'font_size', size)
          }}
        />
      </label>
      <p class="note">和文フォントには、<code>\</code> を ¥ の形で描くものがあります。下の見本で確かめてください。</p>
      <p class="sample">\section{'{'}見本{'}'} 本文 $\alpha_1 = 0$ % 0Oo 1lI</p>
      <label class="row">
        <span>数式のプレビュー</span>
        <select
          value={config.editor.math_preview}
          onchange={(e) => save('editor', 'math_preview', e.currentTarget.value)}
        >
          <option value="tooltip">数式の下に出す</option>
          <option value="inline">行の終わりに出す</option>
          <option value="off">出さない</option>
        </select>
      </label>
      {@render check('editor', 'show_whitespace', config.editor.show_whitespace, '全角スペースと行末の空白を目立たせる')}

      <h3>保存とビルド</h3>
      {@render check('editor', 'auto_save', config.editor.auto_save, '自動で保存する', '入力が 1 秒止まったら保存します')}
      {@render check('build', 'on_save', config.build.on_save, '保存したときにビルドする')}
      <label class="row">
        <span>既定のレシピ</span>
        <select
          value={config.build.default_recipe}
          onchange={(e) => save('build', 'default_recipe', e.currentTarget.value)}
        >
          {#if !loaded.recipes.some((r) => r.name === config.build.default_recipe)}
            <option value={config.build.default_recipe}>{config.build.default_recipe}</option>
          {/if}
          {#each loaded.recipes as recipe (recipe.name)}<option value={recipe.name}>{recipe.name}</option>{/each}
        </select>
      </label>
      <label class="row">
        <span>PDF の出力先</span>
        <input
          type="text"
          value={config.build.outdir}
          placeholder="ルートファイルと同じフォルダ"
          onchange={(e) => save('build', 'outdir', e.currentTarget.value.trim())}
        />
      </label>
      <label class="row">
        <span>中間ファイルの出力先</span>
        <input
          type="text"
          value={config.build.auxdir}
          placeholder="ルートファイルと同じフォルダ"
          onchange={(e) => save('build', 'auxdir', e.currentTarget.value.trim())}
        />
      </label>
      <p class="note">
        ルートファイルのフォルダからの相対パスです。<code>%DOCFILE%</code> は拡張子を除いたファイル名になります（例:
        <code>%DOCFILE%_pdf</code>）。
      </p>

      <h3>PDF</h3>
      {@render check('pdf', 'sync_on_scroll', config.pdf.sync_on_scroll, 'エディタのスクロールに PDF を追従させる')}
      {@render check('pdf', 'sync_on_cursor', config.pdf.sync_on_cursor, 'カーソルのある行を PDF でも表示する')}

      <h3>TikZ プレビュー</h3>
      <label class="column">
        <span>プレビュー用のプリアンブル（ふつうは空のままで構いません）</span>
        <textarea
          rows="4"
          spellcheck="false"
          placeholder={'\\usepackage{tikz}\n\\usetikzlibrary{arrows.meta,calc}'}
          value={config.tikz.preamble}
          onchange={(e) => save('tikz', 'preamble', e.currentTarget.value)}
        ></textarea>
      </label>
      <p class="note">
        TikZ のプレビューは、カーソルのある図だけを取り出して別にコンパイルします。そのとき図の前に置く
        <code>\usepackage</code> などです。空なら、文書のプリアンブルを自動で使います。図に関係のないパッケージのせいでプレビューが失敗するときだけ、図に必要なものを書いてください。文書のビルドには影響しません。
      </p>
    </fieldset>

    <h3>スニペット</h3>
    <p class="note">短い文字から、図や表などの決まった形を入力する機能です。登録されているものを見て、変えたり足したりできます。</p>
    <button type="button" class="plain" onclick={onopensnippets}>スニペットを確認・編集</button>

    {#if folder}
      <h3>このフォルダのルートファイル</h3>
      <label class="row">
        <span>記憶したファイル</span>
        <select value={remembered ?? ''} onchange={(e) => chooseRoot(e.currentTarget.value)}>
          <option value="">記憶しない（必要なときに選ぶ）</option>
          {#if remembered && !roots.includes(remembered)}
            <option value={remembered}>{relativeTo(remembered, folder)}（見つかりません）</option>
          {/if}
          {#each roots as path (path)}<option value={path}>{relativeTo(path, folder)}</option>{/each}
        </select>
      </label>
      <p class="note">
        ビルドするファイルが <code>% !TEX root</code> や <code>\documentclass</code> から決まらないときに使います。
      </p>
    {/if}

    <h3>設定ファイル</h3>
    <p class="note">
      レシピの中身など、ここに無い項目は設定ファイルで変えます。<br /><code>{loaded.path}</code>
    </p>
    <button type="button" class="plain" onclick={onopenfile}>設定ファイルを開く</button>
  </div>
</dialog>

<style>
  dialog {
    width: min(620px, 92vw);
    max-height: 86vh;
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
    padding: 4px 20px 20px;
    overflow: auto;
  }
  fieldset {
    min-width: 0;
    margin: 0;
    padding: 0;
    border: none;
  }
  h3 {
    margin: 18px 0 8px;
    padding-bottom: 4px;
    border-bottom: 1px solid var(--border);
    font-size: 13px;
  }
  .row {
    display: grid;
    grid-template-columns: 170px minmax(0, 1fr);
    align-items: center;
    margin: 6px 0;
  }
  .column {
    display: block;
  }
  .check {
    display: flex;
    align-items: baseline;
    gap: 6px;
    margin: 6px 0;
  }
  small {
    display: block;
    color: var(--fg-muted);
    font-size: 12px;
  }
  input[type='text'],
  input[type='number'],
  select,
  textarea {
    height: 28px;
    padding: 0 8px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: var(--fg);
  }
  input[type='text'],
  textarea {
    font-family: var(--font-mono);
  }
  input[type='number'] {
    width: 80px;
  }
  textarea {
    width: 100%;
    height: auto;
    margin-top: 4px;
    padding: 6px 8px;
    resize: vertical;
  }
  .sample {
    margin: 6px 0;
    padding: 8px 10px;
    overflow: hidden;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    font-family: var(--font-mono);
    font-size: var(--editor-font-size);
    white-space: nowrap;
  }
  .note {
    margin: 4px 0 8px;
    color: var(--fg-muted);
    line-height: 1.6;
    overflow-wrap: anywhere;
  }
  .error {
    color: var(--error);
    white-space: pre-wrap;
  }
  .plain {
    height: 28px;
    padding: 0 14px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: var(--fg);
    cursor: pointer;
  }
  .plain:hover {
    background: var(--bg-hover);
  }
</style>
