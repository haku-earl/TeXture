<!-- 見出しと「×」のある、画面の上に重ねて開く枠。中身は children に渡す。 -->
<script lang="ts">
  import type { Snippet } from 'svelte'

  interface Props {
    title: string
    /** 幅と高さ（CSS の値）。高さを省くと中身に合わせる */
    width: string
    height?: string
    /** 「×」と Esc で閉じようとしたとき。閉じるかどうかは親が決める */
    onclose: () => void
    onkeydown?: (e: KeyboardEvent) => void
    children: Snippet
  }

  let { title, width, height = 'auto', onclose, onkeydown, children }: Props = $props()
  const id = $props.id()

  function open(dialog: HTMLDialogElement) {
    dialog.showModal()
  }

  function handleKeydown(e: KeyboardEvent) {
    onkeydown?.(e)
    if (e.key === 'Escape' && !e.isComposing) {
      // 続けて押すとブラウザが親に聞かずに閉じるので、自分で閉じる
      e.preventDefault()
      onclose()
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<dialog
  {@attach open}
  aria-labelledby={id}
  style:width
  style:height
  onkeydown={handleKeydown}
  oncancel={(e) => {
    e.preventDefault()
    onclose()
  }}
>
  <header>
    <h2 {id}>{title}</h2>
    <button type="button" aria-label="閉じる" onclick={onclose}>×</button>
  </header>
  {@render children()}
</dialog>

<style>
  dialog {
    max-width: 94vw;
    max-height: 88vh;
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
  button {
    padding: 0 8px;
    border: none;
    background: none;
    color: var(--fg-muted);
    font-size: 20px;
    cursor: pointer;
  }
</style>
