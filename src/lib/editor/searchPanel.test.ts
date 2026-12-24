import { SearchQuery } from '@codemirror/search'
import { EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { countText, matchPositions } from './searchPanel'

const state = EditorState.create({ doc: '\\nu と \\textbf{x}\n\\nu' })
const query = (search: string, regexp = false) => new SearchQuery({ search, regexp, literal: true })

describe('エディタ内の検索', () => {
  it('TeX の命令を書いたとおりに探す', () => {
    expect(matchPositions(state, query('\\nu'))).toEqual([0, 17])
    expect(matchPositions(state, query('\\textbf'))).toEqual([6])
  })
  it('件数の表示', () => {
    const q = query('\\nu')
    const positions = matchPositions(state, q)
    expect(countText(q, positions, -1)).toBe('2 件')
    expect(countText(q, positions, 17)).toBe('2 / 2 件')
    expect(countText(query('無い'), [], -1)).toBe('見つかりません')
    expect(countText(query('(', true), [], -1)).toBe('正規表現に誤りがあります')
    expect(countText(query(''), [], -1)).toBe('')
  })
})
