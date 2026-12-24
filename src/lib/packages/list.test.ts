import { describe, expect, it } from 'vitest'
import type { Package } from '../ipc'
import { arrange, checkFolderName, countTopics, inTopic, toggle, withRecent } from './list'

function pkg(name: string, more: Partial<Package> = {}): Package {
  return {
    name,
    key: name,
    caption: '',
    description: '',
    topics: [],
    revision: 1,
    styles: [name],
    classes: [],
    installed: true,
    bundle: null,
    ...more,
  }
}

const names = (packages: Package[]) => packages.map((p) => p.name)

describe('一覧', () => {
  const list = [pkg('b10', { revision: 5 }), pkg('B9', { revision: 9 }), pkg('a', { installed: false, revision: 0 })]

  it('並べ替えと絞り込み', () => {
    expect(names(arrange(list, 'relevance', false))).toEqual(['b10', 'B9', 'a'])
    expect(names(arrange(list, 'name', false))).toEqual(['a', 'B9', 'b10'])
    expect(names(arrange(list, 'updated', false))).toEqual(['B9', 'b10', 'a'])
    expect(names(arrange(list, 'name', true))).toEqual(['B9', 'b10'])
    // 元の並びは変えない
    expect(names(list)).toEqual(['b10', 'B9', 'a'])
  })

  it('分類', () => {
    const packages = [pkg('x', { topics: ['boxing', 'colour'] }), pkg('y', { topics: ['boxing'] }), pkg('z'), pkg('w', { revision: 0 })]
    expect(names(inTopic(packages, 'boxing'))).toEqual(['x', 'y'])
    expect(names(inTopic(packages, ''))).toEqual(['z'])
    expect([...countTopics(packages)]).toEqual([['boxing', 2], ['colour', 1], ['', 1]])
  })
})

describe('フォルダ', () => {
  const folders = { favorites: [], recent: ['a', 'b'], folder: [{ name: '製図用', packages: [] }] }

  it('入れる・外す', () => {
    expect(toggle(['a'], 'b')).toEqual(['a', 'b'])
    expect(toggle(['a', 'b'], 'a')).toEqual(['b'])
  })

  it('最近挿入したものは新しい順で、重複しない', () => {
    expect(withRecent(folders, 'b').recent).toEqual(['b', 'a'])
    const many = Array.from({ length: 30 }, (_, i) => `p${i}`).reduce(withRecent, folders)
    expect(many.recent).toHaveLength(20)
    expect(many.recent[0]).toBe('p29')
  })

  it('名前の検査', () => {
    expect(checkFolderName(folders, ' レポート用 ')).toEqual({ name: 'レポート用' })
    expect(checkFolderName(folders, '  ')).toHaveProperty('error')
    expect(checkFolderName(folders, '製図用')).toHaveProperty('error')
    expect(checkFolderName(folders, '製図用', '製図用')).toEqual({ name: '製図用' })
  })
})
