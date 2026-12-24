// エディタの見た目。色と文字の大きさは app.css の CSS 変数に従うので、ライトとダークで同じものを使う。

import { EditorView } from '@codemirror/view'

const rules: Parameters<typeof EditorView.theme>[0] = {
  '&': {
    height: '100%',
    color: 'var(--fg)',
    backgroundColor: 'var(--bg)',
    fontSize: 'var(--editor-font-size)',
  },
  '.cm-scroller': {
    fontFamily: 'var(--font-mono)',
    lineHeight: '1.6',
  },
  '.cm-content': {
    caretColor: 'var(--caret)',
  },
  '.cm-cursor, .cm-dropCursor': {
    borderLeftColor: 'var(--caret)',
  },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
    { backgroundColor: 'var(--selection)' },
  '.cm-activeLine': {
    backgroundColor: 'var(--active-line)',
  },
  '.cm-selectionMatch': {
    backgroundColor: 'var(--same-word)',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--bg)',
    color: 'var(--fg-muted)',
    border: 'none',
  },
  '.cm-activeLineGutter': {
    backgroundColor: 'transparent',
    color: 'var(--fg)',
  },
  '.cm-foldGutter .cm-gutterElement': {
    cursor: 'pointer',
  },
  '.cm-foldPlaceholder': {
    backgroundColor: 'var(--bg-hover)',
    border: '1px solid var(--border)',
    color: 'var(--fg-muted)',
  },
  '&.cm-focused .cm-matchingBracket': {
    backgroundColor: 'var(--bracket)',
    outline: '1px solid var(--bracket-line)',
  },
  '&.cm-focused .cm-nonmatchingBracket': {
    backgroundColor: 'var(--bracket-bad)',
  },
  '.cm-searchMatch': {
    backgroundColor: 'var(--found)',
    outline: '1px solid var(--found-line)',
  },
  '.cm-searchMatch.cm-searchMatch-selected': {
    backgroundColor: 'var(--found-current)',
  },
  '.cm-panels': {
    backgroundColor: 'var(--bg-toolbar)',
    color: 'var(--fg)',
  },
  '.cm-panels.cm-panels-bottom': {
    borderTop: '1px solid var(--border)',
  },
  '.cm-panel input, .cm-panel button': {
    fontFamily: 'var(--font-ui)',
  },
  '.cm-textfield': {
    backgroundColor: 'var(--bg)',
    color: 'var(--fg)',
    border: '1px solid var(--border)',
  },
  '.cm-button': {
    backgroundImage: 'none',
    backgroundColor: 'var(--bg-pane)',
    color: 'var(--fg)',
    border: '1px solid var(--border)',
    borderRadius: '3px',
  },
  '.cm-button:hover': {
    backgroundColor: 'var(--bg-hover)',
  },
  '.cm-search': {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    position: 'relative',
    padding: '6px 32px 6px 8px',
    fontFamily: 'var(--font-ui)',
  },
  '.cm-search > div': {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '4px 6px',
  },
  '.cm-panel.cm-search .cm-textfield': {
    width: '260px',
    margin: '0',
    padding: '3px 6px',
    fontFamily: 'var(--font-mono)',
    fontSize: '13px',
  },
  '.cm-panel.cm-search .cm-button': {
    margin: '0',
    fontSize: '13px',
    padding: '2px 10px',
    cursor: 'pointer',
  },
  '.cm-panel.cm-search label': {
    display: 'inline-flex',
    fontSize: '13px',
    alignItems: 'center',
    gap: '3px',
  },
  '.cm-panel.cm-search input[type=checkbox]': {
    margin: '0',
  },
  '.cm-search-count': {
    marginLeft: '4px',
    color: 'var(--fg-muted)',
  },
  '.cm-search-none': {
    color: 'var(--error)',
  },
  '.cm-panel.cm-search button[name=close]': {
    position: 'absolute',
    top: '4px',
    right: '8px',
    padding: '0 6px',
    border: 'none',
    background: 'none',
    color: 'var(--fg-muted)',
    fontSize: '18px',
    cursor: 'pointer',
  },
  '.cm-panel label': {
    color: 'var(--fg-muted)',
  },
  '.cm-tooltip': {
    backgroundColor: 'var(--bg-toolbar)',
    color: 'var(--fg)',
    border: '1px solid var(--border)',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': {
    fontFamily: 'var(--font-mono)',
    fontSize: '13px',
    maxHeight: '16em',
    maxWidth: 'min(720px, 90vw)',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': {
    display: 'flex',
    padding: '2px 8px',
  },
  '.cm-tooltip-autocomplete ul li[aria-selected]': {
    backgroundColor: 'var(--selection)',
    color: 'var(--fg)',
  },
  '.cm-completionLabel': {
    flex: 'none',
  },
  '.cm-completionMatchedText': {
    textDecoration: 'none',
    color: 'var(--info)',
  },
  '.cm-completionDetail': {
    marginLeft: 'auto',
    paddingLeft: '2em',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    color: 'var(--fg-muted)',
    fontStyle: 'normal',
    fontFamily: 'var(--font-mixed)',
  },
  '.cm-tooltip.cm-completionInfo': {
    whiteSpace: 'pre-wrap',
    fontFamily: 'var(--font-mono)',
    fontSize: '12px',
  },
  '.cm-mathPreview': {
    boxSizing: 'border-box',
    maxWidth: 'min(900px, 80vw)',
    maxHeight: '50vh',
    overflow: 'auto',
    padding: '6px 10px',
    fontFamily: 'var(--font-mixed)',
    fontSize: '16px',
  },
  '.cm-mathPreview-inline': {
    display: 'inline-block',
    verticalAlign: 'middle',
    marginLeft: '2em',
    padding: '0 8px',
    borderLeft: '2px solid var(--border)',
    userSelect: 'none',
  },
  '.cm-mathPreview-math svg': {
    display: 'block',
  },
  '.cm-mathPreview-stale .cm-mathPreview-math': {
    opacity: '0.4',
  },
  '.cm-mathPreview-note': {
    color: 'var(--fg-muted)',
    fontSize: '12px',
    whiteSpace: 'pre-wrap',
  },
  '.cm-snippetField': {
    backgroundColor: 'var(--same-word)',
  },
  '.cm-tooltip-lint': {
    maxWidth: '520px',
    fontFamily: 'var(--font-mixed)',
    fontSize: '13px',
  },
  '.cm-problem-hint': {
    marginTop: '2px',
    color: 'var(--fg-muted)',
  },
}

const dark = EditorView.theme(rules, { dark: true })
const light = EditorView.theme(rules, { dark: false })

/** 明暗は、CodeMirror 標準の見た目（ツールチップなど）の選択に使われる */
export const editorTheme = (isDark: boolean) => (isDark ? dark : light)
