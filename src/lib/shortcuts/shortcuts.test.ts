import { describe, expect, it } from 'vitest'
import { editorKeymap } from '../editor/setup'
import { EDITOR_GROUPS, filterShortcuts, GROUPS } from './shortcuts'

const ARROWS: Record<string, string> = { '↑': 'arrowup', '↓': 'arrowdown' }

/** 修飾キーの順と書き方の違いをそろえる（`Mod-Shift-k` と `Ctrl+Shift+K`） */
function normalize(key: string): string {
  const parts = key.split(/[+-](?=.)/)
  const name = parts.pop()!.toLowerCase()
  const modifiers = parts.map((p) => p.toLowerCase().replace('mod', 'ctrl')).sort()
  return [...modifiers, ARROWS[name] ?? name].join('+')
}

describe('ショートカットの一覧', () => {
  it('エディタのものは、実際の割り当てにある', () => {
    const bound = new Set<string>()
    for (const b of editorKeymap) {
      if (!b.key) continue
      if (b.run) bound.add(normalize(b.key))
      if (b.shift) bound.add(normalize(`Shift-${b.key}`))
    }
    const missing = EDITOR_GROUPS.flatMap((g) => g.items.flatMap((i) => i.keys)).filter((k) => !bound.has(normalize(k)))
    expect(missing).toEqual([])
  })

  it('キーと説明から絞り込む', () => {
    const labels = (q: string) => filterShortcuts(GROUPS, q).flatMap((g) => g.items.map((i) => i.label))
    expect(labels('ctrl+alt+b')).toEqual(['ビルドする'])
    expect(labels('円')).toEqual(['円を描く'])
    expect(labels('PDF クリック')).toEqual(['ソースの対応する行へ移動する'])
    expect(filterShortcuts(GROUPS, '無い言葉')).toEqual([])
    expect(filterShortcuts(GROUPS, '')).toEqual(GROUPS)
  })
})
