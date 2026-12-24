// スニペットの編集画面で使う、絞り込みと入力の検査。

import type { Snippet, SnippetEntry } from '../ipc'

/** prefix・説明・本文のどれかに、空白で区切ったすべての語を含むもの */
export function filterSnippets(snippets: SnippetEntry[], query: string): SnippetEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return snippets.filter((s) => {
    const text = `${s.prefix}\n${s.detail}\n${s.body}`.toLowerCase()
    return words.every((w) => text.includes(w))
  })
}

/** prefix が使えない理由。使えるなら null。`original` は編集する前の prefix（新しく作るなら null） */
export function prefixError(prefix: string, original: string | null, snippets: Snippet[]): string | null {
  if (!prefix) return '入力する文字を決めてください'
  if (!/^[A-Za-z0-9]+$/.test(prefix)) return '入力する文字は半角の英数字だけにしてください'
  if (prefix !== original && snippets.some((s) => s.prefix === prefix)) return `「${prefix}」はすでに使われています`
  return null
}
