// パッケージの一覧の絞り込みと並べ替え、フォルダの編集（SPEC.md §4.9）。

import type { Package, PackageFolders } from '../ipc'

export type Sort = 'relevance' | 'name' | 'updated'

export const SORTS: { value: Sort; label: string }[] = [
  { value: 'relevance', label: '関連度順' },
  { value: 'name', label: '名前順' },
  { value: 'updated', label: '更新の新しい順' },
]

/** ツリーで開いているフォルダ */
export type Scope =
  | { kind: 'topic'; category: string; key: string }
  | { kind: 'favorites' }
  | { kind: 'used' }
  | { kind: 'recent' }
  | { kind: 'folder'; name: string }

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

/** `packages` は関連の強い順（検索していなければ名前順） */
export function arrange(packages: Package[], sort: Sort, installedOnly: boolean): Package[] {
  const shown = installedOnly ? packages.filter((p) => p.installed) : [...packages]
  if (sort === 'name') shown.sort((a, b) => collator.compare(a.name, b.name))
  // TeX Live の更新番号の順。TeX Live に無いものは分からないので後ろ
  if (sort === 'updated') shown.sort((a, b) => b.revision - a.revision)
  return shown
}

/** topic に属するパッケージ。`key` が空なら、分類の無いもの（TeX Live に無くて、分類を調べていないだけのものは除く） */
export function inTopic(packages: Package[], key: string): Package[] {
  return key === ''
    ? packages.filter((p) => p.topics.length === 0 && p.revision > 0)
    : packages.filter((p) => p.topics.includes(key))
}

/** topic ごとのパッケージの数 */
export function countTopics(packages: Package[]): Map<string, number> {
  const counts = new Map<string, number>()
  const add = (key: string) => counts.set(key, (counts.get(key) ?? 0) + 1)
  for (const p of packages) {
    p.topics.forEach(add)
    if (p.topics.length === 0 && p.revision > 0) add('')
  }
  return counts
}

const RECENT_SIZE = 20

export function toggle(names: string[], name: string): string[] {
  return names.includes(name) ? names.filter((n) => n !== name) : [...names, name]
}

export function withRecent(folders: PackageFolders, name: string): PackageFolders {
  return { ...folders, recent: [name, ...folders.recent.filter((n) => n !== name)].slice(0, RECENT_SIZE) }
}

/** 名前の前後の空白を除いたもの。空か、ほかのフォルダと同じなら理由を返す */
export function checkFolderName(folders: PackageFolders, name: string, current?: string): { name: string } | { error: string } {
  const trimmed = name.trim()
  if (!trimmed) return { error: 'フォルダの名前を入力してください' }
  if (trimmed !== current && folders.folder.some((f) => f.name === trimmed)) {
    return { error: `「${trimmed}」はもうあります` }
  }
  return { name: trimmed }
}
