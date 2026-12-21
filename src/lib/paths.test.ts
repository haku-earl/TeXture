import { describe, expect, it } from 'vitest'
import { basename, dirname, isEditable, pathKey, samePath } from './paths'

describe('basename', () => {
  it('Windows のパス', () => {
    expect(basename('C:\\Users\\me\\レポート\\本文.tex')).toBe('本文.tex')
  })
  it('POSIX のパス', () => {
    expect(basename('/home/me/doc/main.tex')).toBe('main.tex')
  })
  it('末尾の区切りは無視する', () => {
    expect(basename('C:\\Users\\me\\レポート\\')).toBe('レポート')
  })
  it('ドライブ直下', () => {
    expect(basename('C:\\')).toBe('C:\\')
  })
})

describe('dirname', () => {
  it('Windows のパス', () => {
    expect(dirname('C:\\Users\\me\\本文.tex')).toBe('C:\\Users\\me')
  })
  it('ドライブ直下のファイル', () => {
    expect(dirname('C:\\main.tex')).toBe('C:\\')
  })
  it('POSIX のパス', () => {
    expect(dirname('/home/me/main.tex')).toBe('/home/me')
    expect(dirname('/main.tex')).toBe('/')
  })
  it('区切りが無ければ空文字', () => {
    expect(dirname('main.tex')).toBe('')
  })
})

describe('pathKey / samePath', () => {
  it('Windows では大文字小文字と区切りの違いを無視する', () => {
    expect(samePath('C:\\Doc\\Main.tex', 'c:/doc/main.tex')).toBe(true)
  })
  it('POSIX では大文字小文字を区別する', () => {
    expect(samePath('/doc/Main.tex', '/doc/main.tex')).toBe(false)
  })
  it('日本語はそのまま', () => {
    expect(pathKey('C:\\レポート\\第1章.tex')).toBe('c:\\レポート\\第1章.tex')
  })
})

describe('isEditable', () => {
  it('SPEC の拡張子', () => {
    for (const name of ['a.tex', 'refs.bib', 'my.sty', 'my.cls', 'fig.tikz']) {
      expect(isEditable(name)).toBe(true)
    }
  })
  it('大文字の拡張子', () => {
    expect(isEditable('MAIN.TEX')).toBe(true)
  })
  it('latexmkrc', () => {
    expect(isEditable('.latexmkrc')).toBe(true)
    expect(isEditable('latexmkrc')).toBe(true)
  })
  it('それ以外は開かない', () => {
    for (const name of ['main.pdf', 'main.log', 'fig.png', 'main.synctex.gz', 'tex']) {
      expect(isEditable(name)).toBe(false)
    }
  })
})
