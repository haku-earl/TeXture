<!--
  TeXture のメイン画面（SPEC.md §3）。
  ツールバー / [ファイルツリー | エディタ | PDF・TikZ] / 問題パネル・ビルドログ
-->
<script lang="ts">
  import { getCurrentWindow } from '@tauri-apps/api/window'
  import { message } from '@tauri-apps/plugin-dialog'
  import { onMount, untrack } from 'svelte'
  import { BuildController } from './lib/build/build.svelte'
  import BuildLog from './lib/build/BuildLog.svelte'
  import ProblemsPanel from './lib/build/ProblemsPanel.svelte'
  import RootPicker from './lib/build/RootPicker.svelte'
  import Editor from './lib/editor/Editor.svelte'
  import EditorTabs from './lib/editor/EditorTabs.svelte'
  import FileTree from './lib/files/FileTree.svelte'
  import { getSnippets, onFsChange, type LoadedConfig, type LoadedSnippets, type Problem } from './lib/ipc'
  import PaneTabs from './lib/layout/PaneTabs.svelte'
  import { prepareRenderer } from './lib/math/renderer'
  import { PackagesController } from './lib/packages/packages.svelte'
  import PackagesPane from './lib/packages/PackagesPane.svelte'
  import { PdfController } from './lib/pdf/pdf.svelte'
  import PdfPane from './lib/pdf/PdfPane.svelte'
  import { TikzController } from './lib/tikz/tikz.svelte'
  import TikzPane from './lib/tikz/TikzPane.svelte'
  import Splitter from './lib/layout/Splitter.svelte'
  import Toolbar from './lib/layout/Toolbar.svelte'
  import {
    clampBottomHeight,
    clampSideWidth,
    COLLAPSED_HEIGHT,
    DEFAULT_LAYOUT,
    fitLayout,
    loadCollapsed,
    loadLayout,
    saveCollapsed,
    saveLayout,
    SPLITTER_SIZE,
    type PaneLayout,
  } from './lib/layout/panes'
  import OutlinePane from './lib/outline/OutlinePane.svelte'
  import { OutlineController } from './lib/outline/outline.svelte'
  import { isEditable, samePath } from './lib/paths'
  import SearchPane from './lib/search/SearchPane.svelte'
  import { SearchController } from './lib/search/search.svelte'
  import ShortcutsDialog from './lib/shortcuts/ShortcutsDialog.svelte'
  import { applyAppearance } from './lib/settings/appearance'
  import SettingsDialog from './lib/settings/SettingsDialog.svelte'
  import SnippetsDialog from './lib/settings/SnippetsDialog.svelte'
  import { confirmUnsaved, Workspace } from './lib/workspace.svelte'

  const ws = new Workspace()
  const appWindow = getCurrentWindow()
  /** 前回知らせた設定ファイルの誤り（同じ誤りを何度も知らせない） */
  let reportedConfigError: string | null = null

  let settings = $state.raw<LoadedConfig | null>(null)
  let showSettings = $state(false)
  let snippets = $state.raw<LoadedSnippets | null>(null)
  let showSnippets = $state(false)
  let showShortcuts = $state(false)
  /** 最後に反映した [editor]。ウィンドウに戻るたびに読み直すので、変わったときだけ反映する */
  let appliedEditor = ''

  /** 設定ファイルを読んだら反映する。読めなければ一度だけ知らせる */
  function applyConfig(loaded: LoadedConfig) {
    settings = loaded
    const { editor } = loaded.config
    if (JSON.stringify(editor) !== appliedEditor) {
      appliedEditor = JSON.stringify(editor)
      applyAppearance({ theme: editor.theme, fontFamily: editor.font_family, fontSize: editor.font_size })
      appWindow.setTheme(editor.theme)
      ws.mathPreview.mode = editor.math_preview
      ws.applyEditorOptions({
        autoSave: editor.auto_save,
        showWhitespace: editor.show_whitespace,
        dark: editor.theme === 'dark',
      })
    }
    if (ws.mathPreview.mode !== 'off') prepareRenderer()
    pdf.syncOnCursor = loaded.config.pdf.sync_on_cursor
    pdf.syncOnScroll = loaded.config.pdf.sync_on_scroll
    tikz.setPreamble(loaded.config.tikz.preamble)
    if (loaded.error && loaded.error !== reportedConfigError) {
      message(loaded.error, { title: 'TeXture', kind: 'warning' })
    }
    reportedConfigError = loaded.error
  }

  const build = new BuildController(ws, {
    // ビルドに失敗したら問題パネルを出す。ビルドを始められなかったときは、理由のあるビルドログを出す
    onFailure: () => (bottomTab = build.problems.length > 0 ? 'problems' : 'log'),
    onConfig: applyConfig,
    // PDF が更新されたら、位置を保って読み直す
    onFinished: (e, root) => pdf.handleBuildFinished(e, root),
  })
  ws.onSaved = (doc) => {
    if (settings && samePath(doc.path, settings.path)) return reloadConfig()
    refreshCompletion()
    build.handleSaved(doc)
  }

  let completionTimer: ReturnType<typeof setTimeout> | undefined
  /** 補完に使う文書の定義（命令・ラベル・文献など）を読み直す。続けて呼ばれたらまとめる */
  function refreshCompletion() {
    clearTimeout(completionTimer)
    completionTimer = setTimeout(async () => {
      const folder = ws.root
      const active = ws.active
      if (!folder || !active || !isEditable(active.name)) return
      // ルートファイルが決まらなければ、開いているファイルだけを読む
      const root = await build.findRoot(active.path, false).catch(() => null)
      const open = ws.docs.map((d) => ({ path: d.path, text: d.current.doc.toString() }))
      const current = { path: active.path, text: active.current.doc.toString() }
      await ws.completion.refresh(folder, root, current, open).catch(() => {})
    }, 200)
  }

  function applySnippets(loaded: LoadedSnippets) {
    snippets = loaded
    ws.completion.snippets = loaded.snippets
  }

  let reportedSnippetError: string | null = null
  /** スニペットを読み直す（起動時と、ウィンドウに戻ってきたとき）。誤りは一度だけ知らせる */
  async function reloadSnippets() {
    const before = snippets
    const loaded = await getSnippets()
    // 読んでいる間に編集画面で保存されたら、そちらが新しい
    if (snippets !== before) return
    applySnippets(loaded)
    if (loaded.error && loaded.error !== reportedSnippetError) {
      message(loaded.error, { title: 'TeXture', kind: 'warning' })
    }
    reportedSnippetError = loaded.error
  }

  const pdf = new PdfController(ws, build, { onShow: () => (rightTab = 'pdf') })
  const outline = new OutlineController(ws)
  const search = new SearchController(ws)
  ws.onCursorLine = (doc) => {
    pdf.handleCursorLine(doc)
    outline.handleCursor(doc)
  }

  const packages = new PackagesController(ws, build)
  // 文書を読み直したら、「使用中」の表示も直す
  ws.completion.onRefresh(() => packages.refreshUsed())

  const tikz = new TikzController(ws, build)
  ws.onUpdate = (doc, edited) => {
    if (doc === ws.active) tikz.refresh(edited)
    if (!edited) return
    packages.handleEdit()
    outline.handleEdit(doc)
    search.handleEdit()
  }

  // フォルダを開き直したら PDF を消す
  let shownFolder: string | null = null
  $effect(() => {
    const folder = ws.root
    untrack(() => {
      if (shownFolder !== null && folder !== shownFolder) {
        pdf.reset()
        tikz.reset()
        build.clearProblems()
        ws.completion.clear()
        outline.clear()
        search.clear()
      }
      shownFolder = folder
    })
  })

  // 開いているファイルが変わったら、そのルートファイルの PDF を表示する（まだ表示していなければ）
  $effect(() => {
    const path = ws.activePath
    if (path && isEditable(path)) {
      untrack(() => {
        pdf.followActive(path)
        if (ws.active) outline.handleCursor(ws.active)
      })
      refreshCompletion()
    }
    untrack(() => tikz.refresh())
  })

  // ツールバーでレシピを変えたら、TikZ のプレビューも同じ TeX で作り直す
  $effect(() => {
    void build.recipe
    untrack(() => tikz.invalidate())
  })

  // ビルドが終わったときとファイルを開いたときに、エディタに波線を付ける
  $effect(() => {
    const problems = build.problems
    const docs = [...ws.docs]
    untrack(() => docs.forEach((doc) => doc.showProblems(problems)))
  })

  /** 問題パネルでクリックされた問題の場所を開く */
  async function openProblem(problem: Problem) {
    if (!problem.file) return
    await ws.openFile(problem.file)
    const doc = ws.findDoc(problem.file)
    if (!doc || doc !== ws.active) return
    doc.showProblems(build.problems)
    doc.revealProblem(problem)
  }

  /** TikZ パネルでクリックされた問題の場所を開く */
  async function openTikzProblem(problem: Problem) {
    if (!problem.file) return
    await ws.openFile(problem.file)
    ws.findDoc(problem.file)?.revealProblem(problem)
  }

  /** 設定ファイルを読み直す（起動時と、ウィンドウに戻ってきたとき） */
  function reloadConfig() {
    build.loadConfig().catch((e) => message(String(e), { title: 'TeXture', kind: 'error' }))
    reloadSnippets().catch((e) => message(String(e), { title: 'TeXture', kind: 'error' }))
  }

  // 起動時に一度だけ: 前回のフォルダを開き直し、ファイルの変更監視とウィンドウを閉じる前の確認を登録する
  // （$effect にすると、中で読んだ状態が変わるたびに再実行されてしまう）
  onMount(() => {
    reloadConfig()
    // 設定ファイルを別のエディタで直して戻ってきたときに反映する
    window.addEventListener('focus', reloadConfig)
    ws.restoreLastFolder()
    const stopBuildEvents = build.listen()
    const unlistenFs = onFsChange((change) => {
      ws.handleFsChange(change)
      // 文献管理ソフトなど、外での .bib や .tex の変更
      if (change.paths.some((p) => /\.(tex|bib|sty|cls)$/i.test(p))) {
        refreshCompletion()
        search.handleEdit()
      }
      // 図が読み込むもの。編集中のファイルは、保存する前にもう反映している
      const used = (p: string) => /\.(tex|sty|cls|tikz|csv|dat|png|jpe?g|eps)$/i.test(p) && !ws.findDoc(p)
      if (change.paths.some((p) => used(p) || /\.(sty|cls)$/i.test(p))) tikz.invalidate()
    })
    const unlistenClose = appWindow.onCloseRequested(async (event) => {
      const dirty = ws.docs.filter((d) => d.dirty)
      if (dirty.length === 0) return
      const answer = await confirmUnsaved(dirty.map((d) => d.name))
      if (answer === 'cancel' || (answer === 'save' && !(await ws.saveAll(dirty)))) {
        event.preventDefault()
      }
    })
    return () => {
      window.removeEventListener('focus', reloadConfig)
      stopBuildEvents()
      unlistenFs.then((f) => f())
      unlistenClose.then((f) => f())
    }
  })

  // ウィンドウのタイトル: 「● ファイル名 — フォルダ名 — TeXture」
  $effect(() => {
    const parts = [ws.active ? `${ws.active.dirty ? '● ' : ''}${ws.active.name}` : '', ws.rootName, 'TeXture']
    appWindow.setTitle(parts.filter(Boolean).join(' — '))
  })

  /** 設定画面で変えた項目を反映する */
  function handleSettingsChange(loaded: LoadedConfig) {
    applyConfig(loaded)
    build.setRecipes(loaded)
    // 設定ファイルをエディタで開いていれば、そちらも新しい内容にする
    const doc = ws.findDoc(loaded.path)
    if (doc) ws.reconcile(doc)
  }

  function openConfigFile() {
    showSettings = false
    if (settings) ws.openFile(settings.path, true)
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.isComposing) return
    const key = e.key.toLowerCase()
    // F5 / Ctrl+R はページの再読込になり、未保存の変更が確認なしに失われるので無効にする
    if (key === 'f5' || (e.ctrlKey && key === 'r')) {
      e.preventDefault()
      return
    }
    if (key === 'f1') {
      e.preventDefault()
      showShortcuts = !showShortcuts
      return
    }
    // Ctrl+Alt+B: ビルド、Ctrl+Alt+J: 順方向検索（キー配列に左右されないよう物理キーで判定する）
    if (e.ctrlKey && e.altKey && !e.shiftKey && e.code === 'KeyB') {
      e.preventDefault()
      build.buildManually()
      return
    }
    if (e.ctrlKey && e.altKey && !e.shiftKey && e.code === 'KeyJ') {
      e.preventDefault()
      pdf.forwardSearch()
      return
    }
    // Ctrl+Shift+F: フォルダ全体の検索、Ctrl+Shift+O: アウトライン、Ctrl+Shift+E: ファイル
    if (e.ctrlKey && e.shiftKey && !e.altKey && (key === 'f' || key === 'o' || key === 'e')) {
      e.preventDefault()
      leftTab = key === 'f' ? 'search' : key === 'o' ? 'outline' : 'files'
      const state = ws.active?.current
      const { from, to } = state?.selection.main ?? { from: 0, to: 0 }
      if (key === 'f') search.focus(to - from <= 200 ? (state?.sliceDoc(from, to) ?? '') : '')
      return
    }
    if (!e.ctrlKey || e.altKey || e.shiftKey) return
    if (key === ',') {
      e.preventDefault()
      showSettings = settings !== null
      return
    }
    if (key === 'j') {
      e.preventDefault()
      collapsed = !collapsed
    } else if (key === 's') {
      e.preventDefault()
      ws.save()
    } else if (key === 'w') {
      e.preventDefault()
      if (ws.active) ws.close(ws.active)
    }
  }

  let layout = $state<PaneLayout>(loadLayout())
  // ツールバーを除いた作業領域の大きさ
  let width = $state(0)
  let height = $state(0)

  let leftTab = $state('files')
  let rightTab = $state('pdf')
  let bottomTab = $state('problems')
  /** 下部パネルをたたんでいるか */
  let collapsed = $state(loadCollapsed())
  $effect(() => saveCollapsed(collapsed))

  // ウィンドウの大きさが変わったら、各ペインを収まる大きさに直す
  $effect(() => {
    if (width <= 0 || height <= 0) return
    const current = untrack(() => layout)
    const fitted = fitLayout(current, width, height)
    if (
      fitted.left !== current.left ||
      fitted.right !== current.right ||
      fitted.bottom !== current.bottom
    ) {
      layout = fitted
    }
  })

  // ドラッグ開始時のレイアウト。移動量はここからの差分で計算する
  let dragStart: PaneLayout = { ...DEFAULT_LAYOUT }
  function beginResize() {
    dragStart = { ...layout }
  }
  /** 利用者が変えた大きさだけを保存する（ウィンドウを縮めたときの調整は覚えない） */
  function resize(changed: Partial<PaneLayout>) {
    layout = { ...layout, ...changed }
    saveLayout(layout)
  }
</script>

<svelte:window onkeydown={handleKeydown} />

<div class="app">
  <Toolbar
    {build}
    canBuild={ws.root !== null}
    canSync={ws.active !== null}
    onsync={() => pdf.forwardSearch()}
    onshowtikz={() => (rightTab = 'tikz')}
    onshowlog={() => {
      bottomTab = 'log'
      collapsed = false
    }}
    onsettings={() => (showSettings = settings !== null)}
    onshortcuts={() => (showShortcuts = true)}
  />

  <div
    class="workspace"
    bind:clientWidth={width}
    bind:clientHeight={height}
    style:--left="{layout.left}px"
    style:--right="{layout.right}px"
    style:--bottom="{collapsed ? COLLAPSED_HEIGHT : layout.bottom}px"
    style:--splitter="{SPLITTER_SIZE}px"
  >
    <div class="main">
      <PaneTabs
        label="左ペイン"
        tabs={[
          { id: 'files', label: 'ファイル' },
          { id: 'outline', label: 'アウトライン' },
          { id: 'search', label: '検索' },
        ]}
        bind:active={leftTab}
      >
        {#snippet children(tab)}
          {#if tab === 'files'}
            <FileTree {ws} />
          {:else if tab === 'outline'}
            <OutlinePane {outline} hasDoc={ws.active !== null} />
          {:else}
            <SearchPane {search} hasFolder={ws.root !== null} />
          {/if}
        {/snippet}
      </PaneTabs>

      <Splitter
        direction="col"
        label="左ペインの幅"
        size={layout.left}
        onstart={beginResize}
        onmove={(d) => resize({ left: clampSideWidth(dragStart.left + d, layout.right, width) })}
      />

      <main class="editor">
        {#if ws.docs.length > 0}
          <EditorTabs {ws} />
        {/if}
        <div class="editor-body">
          <Editor doc={ws.active} onscroll={(doc) => pdf.handleEditorScroll(doc)} />
          {#if !ws.active}
            <p class="placeholder">
              {ws.root ? '左のファイルツリーから .tex ファイルを開いてください' : 'ファイルが開かれていません'}
            </p>
          {/if}
        </div>
      </main>

      <Splitter
        direction="col"
        label="右ペインの幅"
        size={layout.right}
        onstart={beginResize}
        onmove={(d) => resize({ right: clampSideWidth(dragStart.right - d, layout.left, width) })}
      />

      <PaneTabs
        label="右ペイン"
        tabs={[
          { id: 'pdf', label: 'PDF' },
          { id: 'tikz', label: 'TikZ' },
          { id: 'packages', label: 'パッケージ' },
        ]}
        bind:active={rightTab}
      >
        {#snippet children(tab)}
          <!-- PDF は TikZ タブの間も破棄せず隠すだけにする（表示位置と読み込んだ PDF を保つ） -->
          <div class={['pdf-holder', { hidden: tab !== 'pdf' }]}>
            <PdfPane {pdf} />
          </div>
          {#if tab === 'tikz'}
            <TikzPane {tikz} onopen={openTikzProblem} />
          {:else if tab === 'packages'}
            <PackagesPane {packages} />
          {/if}
        {/snippet}
      </PaneTabs>
    </div>

    {#if collapsed}
      <div class="edge"></div>
    {:else}
      <Splitter
        direction="row"
        label="下部パネルの高さ"
        size={layout.bottom}
        onstart={beginResize}
        onmove={(d) => resize({ bottom: clampBottomHeight(dragStart.bottom - d, height) })}
      />
    {/if}

    <PaneTabs
      label="下部パネル"
      tabs={[
        { id: 'problems', label: build.problems.length > 0 ? `問題 (${build.problems.length})` : '問題' },
        { id: 'log', label: 'ビルドログ' },
      ]}
      bind:active={bottomTab}
      bind:collapsed
    >
      {#snippet children(tab)}
        {#if tab === 'problems'}
          <ProblemsPanel {build} folder={ws.root} onopen={openProblem} />
        {:else}
          <BuildLog {build} />
        {/if}
      {/snippet}
    </PaneTabs>
  </div>
</div>

{#if ws.root}
  <RootPicker {build} folder={ws.root} />
{/if}
{#if showSettings && settings}
  <SettingsDialog
    loaded={settings}
    {build}
    folder={ws.root}
    onapply={handleSettingsChange}
    onopenfile={openConfigFile}
    onopensnippets={() => (showSnippets = snippets !== null)}
    onclose={() => (showSettings = false)}
  />
{/if}
{#if showShortcuts}
  <ShortcutsDialog onclose={() => (showShortcuts = false)} />
{/if}
{#if showSnippets && snippets}
  <SnippetsDialog loaded={snippets} onapply={applySnippets} onclose={() => (showSnippets = false)} />
{/if}

<style>
  .app {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    height: 100%;
  }
  .workspace {
    display: grid;
    grid-template-rows: minmax(0, 1fr) var(--splitter) var(--bottom);
    min-height: 0;
  }
  .edge {
    background: var(--border);
  }
  .main {
    display: grid;
    grid-template-columns: var(--left) var(--splitter) minmax(0, 1fr) var(--splitter) var(--right);
    min-height: 0;
  }
  .editor {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    background: var(--bg);
  }
  .editor-body {
    flex: 1;
    min-height: 0;
  }
  .pdf-holder {
    height: 100%;
  }
  .pdf-holder.hidden {
    display: none;
  }
</style>
