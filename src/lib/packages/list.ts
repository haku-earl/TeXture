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

/** パネルのタブ */
export type Kind = 'package' | 'class'

export const KINDS: { value: Kind; label: string }[] = [
  { value: 'package', label: 'パッケージ' },
  { value: 'class', label: '文書クラス' },
]

/** そのタブに出すもの。両方のタブに出るものもある */
export function ofKind(packages: Package[], kind: Kind): Package[] {
  return packages.filter((p) => (kind === 'class' ? p.inClassTab : !p.isClass))
}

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

/** 後のほうで読み込む決まりのあるもの。この順で最後に回す */
const LAST = ['hyperref', 'cleveref']

export interface Skipped {
  name: string
  reason: string
}

/** フォルダの中身をまとめて挿入するときの、`\\usepackage` に書く名前と、飛ばすもの。`used` は読み込み済みの名前 */
export function chooseInsertion(packages: Package[], used: string[]): { items: Package[]; skipped: Skipped[] } {
  const skipped: Skipped[] = []
  const items = packages.filter((p) => {
    const reason = !p.installed
      ? '未インストール'
      : p.isClass
        ? '文書クラス'
        : p.styles.length === 0
          ? '\\usepackage で読み込むものではない'
        : used.includes(p.styles[0])
          ? '読み込み済み'
          : null
    if (reason) skipped.push({ name: p.name, reason })
    return reason === null
  })
  // sort は元の順を保つので、LAST に無いものはフォルダに入れた順のまま
  items.sort((a, b) => LAST.indexOf(a.styles[0]) - LAST.indexOf(b.styles[0]))
  return { items, skipped }
}

/** 「未インストール: a、b／読み込み済み: c」の形にまとめる */
export function describeSkipped(skipped: Skipped[]): string {
  const reasons = [...new Set(skipped.map((s) => s.reason))]
  const names = (reason: string) => skipped.filter((s) => s.reason === reason).map((s) => s.name)
  return reasons.map((reason) => `${reason}: ${names(reason).join('、')}`).join('／')
}

/** 入れたら名前が変わったもの（CTAN と TeX Live で名前が違うもの）を、お気に入りとフォルダでも直す */
export function rename(folders: PackageFolders, names: Map<string, string>): PackageFolders {
  const fix = (list: string[]) => [...new Set(list.map((n) => names.get(n) ?? n))]
  return {
    favorites: fix(folders.favorites),
    recent: fix(folders.recent),
    folder: folders.folder.map((f) => ({ ...f, packages: fix(f.packages) })),
  }
}
