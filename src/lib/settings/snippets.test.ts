import { describe, expect, it } from 'vitest'
import type { SnippetEntry } from '../ipc'
import { filterSnippets, prefixError } from './snippets'

const entry = (prefix: string, detail: string, body: string): SnippetEntry => ({
  prefix,
  detail,
  body,
  math: false,
  builtin: true,
  file: null,
})
const all = [entry('fig', '図', '\\begin{figure}'), entry('dim', '製図: 寸法線', '\\draw')]

describe('filterSnippets', () => {
  it('prefix・説明・本文から、すべての語を含むものを探す', () => {
    const names = (q: string) => filterSnippets(all, q).map((s) => s.prefix)
    expect(names('')).toEqual(['fig', 'dim'])
    expect(names('FIG')).toEqual(['fig'])
    expect(names('図　draw')).toEqual(['dim'])
    expect(names('無い')).toEqual([])
  })
})

describe('prefixError', () => {
  it('空・英数字以外・重複を断り、自分自身は許す', () => {
    expect(prefixError('', null, all)).not.toBeNull()
    expect(prefixError('図', null, all)).not.toBeNull()
    expect(prefixError('a b', null, all)).not.toBeNull()
    expect(prefixError('fig', null, all)).toContain('すでに')
    expect(prefixError('fig', 'fig', all)).toBeNull()
    expect(prefixError('memo2', null, all)).toBeNull()
  })
})
