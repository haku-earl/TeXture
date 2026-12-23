// エディタのダークテーマ。色は app.css の CSS 変数に合わせる。ライトテーマは P9。

import { EditorView } from '@codemirror/view'

const selection = '#264f78'

export const editorTheme = EditorView.theme(
  {
    '&': {
      height: '100%',
      color: 'var(--fg)',
      backgroundColor: 'var(--bg)',
      fontSize: '14px',
    },
    '.cm-scroller': {
      fontFamily: 'var(--font-mono)',
      lineHeight: '1.6',
    },
    '.cm-content': {
      caretColor: '#e6e6e6',
    },
    '.cm-cursor, .cm-dropCursor': {
      borderLeftColor: '#e6e6e6',
    },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
      { backgroundColor: selection },
    '.cm-activeLine': {
      backgroundColor: 'rgba(255, 255, 255, 0.04)',
    },
    '.cm-selectionMatch': {
      backgroundColor: 'rgba(122, 162, 247, 0.18)',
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
      backgroundColor: 'rgba(122, 162, 247, 0.25)',
      outline: '1px solid rgba(122, 162, 247, 0.6)',
    },
    '&.cm-focused .cm-nonmatchingBracket': {
      backgroundColor: 'rgba(247, 118, 142, 0.3)',
    },
    '.cm-searchMatch': {
      backgroundColor: 'rgba(224, 175, 104, 0.25)',
      outline: '1px solid rgba(224, 175, 104, 0.5)',
    },
    '.cm-searchMatch.cm-searchMatch-selected': {
      backgroundColor: 'rgba(224, 175, 104, 0.5)',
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
      backgroundColor: selection,
      color: 'var(--fg)',
    },
    '.cm-completionLabel': {
      flex: 'none',
    },
    '.cm-completionMatchedText': {
      textDecoration: 'none',
      color: '#7aa2f7',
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
      backgroundColor: 'rgba(122, 162, 247, 0.18)',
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
  },
  { dark: true },
)
