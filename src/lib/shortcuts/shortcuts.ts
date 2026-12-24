// ショートカットの一覧（SPEC.md §4.8）。キーの割り当てを変えたら、ここも直すこと
// （エディタのものは、実際の割り当てにあるかを shortcuts.test.ts が確かめる）。

export interface Shortcut {
  /** 同じ操作のキー。どれでもよいものを並べる */
  keys: string[]
  label: string
}

export interface ShortcutGroup {
  title: string
  items: Shortcut[]
}

const item = (keys: string | string[], label: string): Shortcut => ({
  keys: typeof keys === 'string' ? [keys] : keys,
  label,
})

/** エディタのキー割り当て（setup.ts の editorKeymap）にあるもの */
export const EDITOR_GROUPS: ShortcutGroup[] = [
  {
    title: '編集',
    items: [
      item('Ctrl+Z', '元に戻す'),
      item('Ctrl+Y', 'やり直す'),
      item('Ctrl+/', '行のコメントを付ける・外す'),
      item('Tab', '字下げする'),
      item('Shift+Tab', '字下げを戻す'),
      item(['Alt+↑', 'Alt+↓'], '行を上・下に動かす'),
      item(['Shift+Alt+↑', 'Shift+Alt+↓'], '行を上・下に複製する'),
      item('Ctrl+Shift+K', '行を削除する'),
      item('Ctrl+Enter', '下に空行を入れる'),
    ],
  },
  {
    title: '選択と移動',
    items: [
      item('Ctrl+L', '行を選択する'),
      item('Ctrl+D', '同じ語を次々に選択に加える'),
      item('Ctrl+Shift+L', '同じ語をすべて選択する'),
      item(['Ctrl+Alt+↑', 'Ctrl+Alt+↓'], '上・下の行にカーソルを増やす'),
      item('Ctrl+I', '選択を外側の範囲に広げる'),
      item('Ctrl+G', '行番号を指定して移動する'),
      item('Ctrl+Shift+\\', '対応する括弧へ移動する'),
      item(['Ctrl+Home', 'Ctrl+End'], '文書の先頭・末尾へ移動する'),
    ],
  },
  {
    title: '検索と折りたたみ',
    items: [
      item('Ctrl+F', '開いているファイルの中を検索する'),
      item('Ctrl+H', '開いているファイルの中を置換する'),
      item(['F3', 'Shift+F3'], '次・前の一致へ移動する'),
      item('Ctrl+Shift+[', '節や環境を折りたたむ'),
      item('Ctrl+Shift+]', '折りたたみを開く'),
      item(['Ctrl+Alt+[', 'Ctrl+Alt+]'], 'すべて折りたたむ・開く'),
    ],
  },
]

export const GROUPS: ShortcutGroup[] = [
  {
    title: 'ファイルとビルド',
    items: [
      item('Ctrl+S', '保存する（設定により、続けてビルドする）'),
      item('Ctrl+W', 'ファイルを閉じる'),
      item('Ctrl+Alt+B', 'ビルドする'),
      item('Ctrl+Alt+J', 'カーソルの行を PDF で表示する'),
    ],
  },
  {
    title: '画面',
    items: [
      item('Ctrl+Shift+E', 'ファイルの一覧を表示する'),
      item('Ctrl+Shift+O', 'アウトラインを表示する'),
      item('Ctrl+Shift+F', 'フォルダ全体を検索・置換する'),
      item('Ctrl+J', '問題・ビルドログをたたむ・開く'),
      item('Ctrl+,', '設定を開く'),
      item('F1', 'このショートカットの一覧を開く・閉じる'),
    ],
  },
  ...EDITOR_GROUPS,
  {
    title: '補完とスニペット',
    items: [
      item('Ctrl+Space', '候補を出す'),
      item(['Enter', 'Tab'], '候補を確定する'),
      item(['Tab', 'Shift+Tab'], 'スニペットの次・前の入力場所へ移る'),
      item('Esc', '候補を閉じる'),
    ],
  },
  {
    title: 'マウス: エディタ',
    items: [item('Ctrl+クリック', 'カーソルを増やす'), item('Alt+ドラッグ', '四角く選択する')],
  },
  {
    title: 'マウス: PDF',
    items: [item('Ctrl+クリック', 'ソースの対応する行へ移動する'), item('Ctrl+ホイール', '拡大・縮小する')],
  },
  {
    title: 'マウス: TikZ プレビュー',
    items: [
      item('クリック', '座標を入力する'),
      item('ドラッグ', '選んでいる図形を描く'),
      item('Shift+ドラッグ', '長方形を描く'),
      item('Ctrl+ドラッグ', '円を描く'),
      item('クリック', '「折れ線」のとき: 頂点を置く。始点をクリックすると閉じる（cycle）'),
      item(['Enter', 'Backspace'], '「折れ線」のとき: 終わる・1 つ戻る'),
      item('Esc', '描いている図形を取り消す'),
      item(['中ボタンのドラッグ', 'ホイール'], '表示を動かす（Shift+ホイールで左右）'),
      item('Ctrl+ホイール', '拡大・縮小する'),
    ],
  },
]

/** キーか説明に、空白で区切ったすべての語を含むものだけを残す。空になった見出しは除く */
export function filterShortcuts(groups: ShortcutGroup[], query: string): ShortcutGroup[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return groups
    .map((g) => ({
      ...g,
      items: g.items.filter((i) => {
        const text = `${g.title} ${i.keys.join(' ')} ${i.label}`.toLowerCase()
        return words.every((w) => text.includes(w))
      }),
    }))
    .filter((g) => g.items.length > 0)
}
