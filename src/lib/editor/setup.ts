// エディタの拡張機能の組み立て。キーバインドは VSCode に寄せる（SPEC.md §4.8）。

import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab, selectLine } from '@codemirror/commands'
import { bracketMatching, foldGutter, foldKeymap, indentOnInput, indentUnit } from '@codemirror/language'
import { gotoLine, highlightSelectionMatches, searchKeymap } from '@codemirror/search'
import { Compartment, EditorState, type Extension, type StateEffect } from '@codemirror/state'
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  type KeyBinding,
  keymap,
  lineNumbers,
  rectangularSelection,
} from '@codemirror/view'
import { latexCompletion } from './completion'
import type { CompletionProject } from './completion/project'
import { mathPreview, type MathPreviewOptions } from './mathPreview'
import { dollarMatching } from './dollarMatch'
import { foldEnclosing, latexFolding } from './folding'
import { latex } from './language'
import { openReplacePanel, searchPanel } from './searchPanel'
import { editorTheme } from './theme'
import { whitespaceVisibility } from './whitespace'

/** CodeMirror 標準の UI 文言の日本語訳 */
const japanesePhrases: Record<string, string> = {
  // 検索と置換（パネルの文言は searchPanel.ts）
  'current match': '現在の一致',
  'replaced $ matches': '$ 件を置換しました',
  'replaced match on line $': '$ 行目を置換しました',
  'on line': '行',
  // 行へ移動
  'Go to line': '行へ移動',
  go: '移動',
  // 折りたたみ
  'Folded lines': '折りたたみました',
  'Unfolded lines': '展開しました',
  to: '～',
  'folded code': '折りたたまれたコード',
  unfold: '展開',
  'Fold line': '折りたたむ',
  'Unfold line': '展開する',
  // その他
  'Control character': '制御文字',
  'Selection deleted': '選択範囲を削除しました',
  Completions: '補完候補',
}

/** VSCode と同じ操作にするための上書き（defaultKeymap より先に置く） */
const vscodeKeymap = [
  { key: 'Mod-l', run: selectLine, preventDefault: true },
  { key: 'Mod-g', run: gotoLine, preventDefault: true },
  { key: 'Mod-h', run: openReplacePanel, preventDefault: true, scope: 'editor search-panel' },
  { key: 'Ctrl-Shift-[', mac: 'Cmd-Alt-[', run: foldEnclosing },
]

/** エディタのキー割り当て。変えたら、ショートカットの一覧（lib/shortcuts/shortcuts.ts）も直すこと */
export const editorKeymap: readonly KeyBinding[] = [
  ...vscodeKeymap,
  ...closeBracketsKeymap,
  ...defaultKeymap,
  ...searchKeymap,
  ...historyKeymap,
  ...foldKeymap,
  indentWithTab,
]

/** 設定ファイルの [editor] のうち、エディタの状態を作るときに使うもの */
export interface EditorOptions {
  /** 全角スペースと行末空白を表示する */
  showWhitespace: boolean
  /** 配色がダークか */
  dark: boolean
  /** 補完のもとになる文書の情報と、このファイルのパス。無ければ補完しない（.bib など） */
  completion?: { project: CompletionProject; path: string }
  /** 数式プレビュー。`completion` があるときだけ使う */
  mathPreview?: MathPreviewOptions
}

export const DEFAULT_EDITOR_OPTIONS: EditorOptions = { showWhitespace: true, dark: true }

/** 開いた後に設定で変えられるもの */
const appearance = new Compartment()

function appearanceExtensions(options: EditorOptions): Extension {
  return [options.showWhitespace ? whitespaceVisibility() : [], editorTheme(options.dark)]
}

/** 開いているエディタの見た目を、今の設定に合わせる */
export function changeAppearance(options: EditorOptions): StateEffect<unknown> {
  return appearance.reconfigure(appearanceExtensions(options))
}

function baseExtensions(options: EditorOptions): Extension[] {
  const { completion } = options
  return [
    lineNumbers(),
    highlightActiveLineGutter(),
    foldGutter(),
    highlightSpecialChars(),
    history(),
    drawSelection(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    indentOnInput(),
    bracketMatching(),
    closeBrackets(),
    rectangularSelection(),
    crosshairCursor(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    searchPanel(),
    EditorView.lineWrapping,
    EditorState.tabSize.of(4),
    indentUnit.of('    '),
    EditorState.phrases.of(japanesePhrases),
    keymap.of(editorKeymap),
    latex(),
    latexFolding(),
    dollarMatching(),
    completion ? latexCompletion(completion.project, completion.path) : [],
    completion && options.mathPreview ? mathPreview(options.mathPreview, completion.project, completion.path) : [],
    appearance.of(appearanceExtensions(options)),
  ]
}

/** ファイル1つ分のエディタ状態を作る。`extra` にはファイルごとの更新通知などを渡す */
export function createEditorState(
  text: string,
  extra: Extension[] = [],
  options: EditorOptions = DEFAULT_EDITOR_OPTIONS,
): EditorState {
  return EditorState.create({ doc: text, extensions: [baseExtensions(options), extra] })
}
