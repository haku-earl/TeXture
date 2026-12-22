<!--
  CodeMirror のビュー。ビューは1つだけ作り、表示するファイルを切り替えるときは状態を差し替える
  （ファイルごとの EditorState を保持するので、元に戻す履歴やカーソル位置はファイルごとに残る）。
-->
<script lang="ts">
  import { EditorView } from '@codemirror/view'
  import { untrack } from 'svelte'
  import type { Doc } from '../workspace.svelte'

  let { doc, onscroll }: { doc: Doc | null; onscroll?: (doc: Doc) => void } = $props()

  let host: HTMLDivElement
  let view: EditorView | null = null
  let attached: Doc | null = null

  function detach() {
    if (!view || !attached) return
    attached.state = view.state
    attached.scrollTop = view.scrollDOM.scrollTop
    attached.view = null
    attached = null
  }

  function attach(next: Doc | null) {
    if (!view) {
      view = new EditorView({ parent: host })
      view.scrollDOM.addEventListener('scroll', () => attached && onscroll?.(attached), { passive: true })
    }
    if (attached === next) return
    detach()
    if (!next) return
    view.setState(next.state)
    next.view = view
    attached = next
    const reveal = next.pendingReveal
    next.pendingReveal = null
    if (reveal !== null) {
      // 逆方向検索などで、表示する前に位置が指定された
      view.dispatch({ effects: EditorView.scrollIntoView(reveal, { y: 'center' }) })
    } else {
      const scrollTop = next.scrollTop
      requestAnimationFrame(() => {
        if (view && attached === next) view.scrollDOM.scrollTop = scrollTop
      })
    }
    view.focus()
  }

  $effect(() => {
    const next = doc
    untrack(() => attach(next))
  })

  $effect(() => () => {
    detach()
    view?.destroy()
    view = null
  })
</script>

<div class={['editor-host', { hidden: !doc }]} bind:this={host}></div>

<style>
  .editor-host {
    height: 100%;
    min-height: 0;
  }
  .editor-host.hidden {
    display: none;
  }
  .editor-host :global(.cm-editor) {
    height: 100%;
  }
  .editor-host :global(.cm-editor.cm-focused) {
    outline: none;
  }
</style>
