import { describe, expect, it } from 'vitest'
import { applyChanges, findAll, type Query, replacements, toRegExp } from './find'

const query = (text: string, options: Partial<Query> = {}): Query => ({
  text,
  caseSensitive: false,
  wholeWord: false,
  regexp: false,
  ...options,
})
const lines = (text: string, q: Query) => findAll(text, toRegExp(q), 100).matches.map((m) => m.line)
const replace = (text: string, q: Query, template: string) =>
  applyChanges(text, replacements(text, toRegExp(q), template, q.regexp))

describe('検索', () => {
  it('TeX の命令をそのまま探せる（\\t や \\n をタブや改行と読まない）', () => {
    expect(lines('a\tb\n\\textbf{x}\n\\nu', query('\\textbf{'))).toEqual([2])
    expect(lines('\n\\nu $x^2$', query('\\nu'))).toEqual([2])
    expect(lines('$x^2$', query('$x^2$'))).toEqual([1])
  })
  it('大文字小文字と単語単位', () => {
    expect(lines('Tikz\ntikz', query('tikz'))).toEqual([1, 2])
    expect(lines('Tikz\ntikz', query('tikz', { caseSensitive: true }))).toEqual([2])
    expect(lines('eq equation\neq', query('eq', { wholeWord: true }))).toEqual([1, 2])
    expect(lines('subfigure\nfigure', query('figure', { wholeWord: true }))).toEqual([2])
  })
  it('前後の文字を付け、上限を超えても数は数える', () => {
    const { count, matches } = findAll(`${'長'.repeat(50)}定理の定理\n定理`, toRegExp(query('定理')), 2)
    expect(count).toBe(3)
    expect(matches).toHaveLength(2)
    expect(matches[0].before).toBe(`…${'長'.repeat(10)}`)
    expect(matches[0].after).toBe('の定理')
    expect(matches[1].line).toBe(1)
  })
  it('長さの無い一致は無視し、誤った正規表現は例外', () => {
    expect(lines('abc', query('x*', { regexp: true }))).toEqual([])
    expect(() => toRegExp(query('(', { regexp: true }))).toThrow()
    expect(() => toRegExp(query('('))).not.toThrow()
  })
})

describe('置換', () => {
  it('普通の検索では $ や \\ もそのまま入る', () => {
    expect(replace('A と A', query('A'), '$1\\nu$')).toBe('$1\\nu$ と $1\\nu$')
  })
  it('正規表現では $1 と $& を展開する', () => {
    const q = query('\\\\ref\\{(eq:[^}]*)\\}', { regexp: true })
    expect(replace('式\\ref{eq:a}と図\\ref{fig:b}', q, '\\eqref{$1}')).toBe('式\\eqref{eq:a}と図\\ref{fig:b}')
    expect(replace('ab', query('(a)(b)', { regexp: true }), '$2$10$$[$&]$3')).toBe('ba0$[ab]$3')
  })
  it('1 件だけ', () => {
    expect(replacements('aba', toRegExp(query('a')), 'x', false, 2)).toEqual([{ from: 2, to: 3, insert: 'x' }])
  })
})
