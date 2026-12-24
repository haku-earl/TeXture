import { describe, expect, it } from 'vitest'
import { changeClass, insertUsepackage, usedClass, usedPackages } from './usepackage'

function insert(text: string, ...names: string[]): string {
  const edit = insertUsepackage(text, names.length > 0 ? names : ['new'])
  return typeof edit === 'string' ? edit : text.slice(0, edit.from) + edit.insert + text.slice(edit.from)
}

describe('usedPackages', () => {
  it('オプション・カンマ区切り・改行・日付があっても読む', () => {
    expect(
      usedPackages(
        '\\documentclass{jsarticle}\n\\usepackage[dvipdfmx]{graphicx, xcolor}\n\\usepackage{\n  amsmath,\n  bm\n}[2020/01/01]\n\\RequirePackage{amsmath}',
      ),
    ).toEqual(['graphicx', 'xcolor', 'amsmath', 'bm'])
  })

  it('コメントと verbatim の中は読まない', () => {
    expect(usedPackages('% \\usepackage{a}\n\\begin{verbatim}\n\\usepackage{b}\n\\end{verbatim}\n\\usepackage{c} % d')).toEqual(['c'])
  })

  it('命令の引数は名前とみなさない', () => {
    expect(usedPackages('\\newcommand{\\load}[1]{\\usepackage{#1}}')).toEqual([])
  })
})

describe('insertUsepackage', () => {
  const END = '\n\\begin{document}\n\\usepackage{late}\n\\end{document}'

  it('最後の \\usepackage の次の行に入れる', () => {
    expect(insert(`\\documentclass{a}\n\\usepackage{b}\n\\usepackage{c}\n\\title{t}${END}`)).toBe(
      `\\documentclass{a}\n\\usepackage{b}\n\\usepackage{c}\n\\usepackage{new}\n\\title{t}${END}`,
    )
  })

  it('後ろのコメントは元の行に残す', () => {
    expect(insert(`\\documentclass{a}\n\\usepackage{b} % 注\n${END}`)).toBe(
      `\\documentclass{a}\n\\usepackage{b} % 注\n\\usepackage{new}\n${END}`,
    )
  })

  it('\\usepackage が無ければ \\documentclass の次', () => {
    expect(insert(`\\documentclass[12pt]{a}${END}`)).toBe(`\\documentclass[12pt]{a}\n\\usepackage{new}${END}`)
    expect(insert('\\documentclass{a}')).toBe('\\documentclass{a}\n\\usepackage{new}')
  })

  it('同じ行に命令が続いていれば、次の行へ送る', () => {
    expect(insert('\\documentclass{a}\\newcommand{\\x}{\n1}')).toBe(
      '\\documentclass{a}\n\\usepackage{new}\n\\newcommand{\\x}{\n1}',
    )
  })

  it('命令の定義の中には入れない', () => {
    expect(insert('\\documentclass{a}\n\\AtBeginDocument{\n\\RequirePackage{b}\n}')).toBe(
      '\\documentclass{a}\n\\usepackage{new}\n\\AtBeginDocument{\n\\RequirePackage{b}\n}',
    )
  })

  it('まとめて入れる。すでにあるものと重複は除く', () => {
    expect(insert(`\\documentclass{a}\n\\usepackage{b} % 注${END}`, 'x', 'b', 'y', 'x')).toBe(
      `\\documentclass{a}\n\\usepackage{b} % 注\n\\usepackage{x}\n\\usepackage{y}${END}`,
    )
    expect(insert('\\documentclass{a}\n\\usepackage{x,y}', 'y', 'x')).toBe('used')
  })

  it('すでにあるとき、プリアンブルが無いとき', () => {
    expect(insert('\\documentclass{a}\n\\usepackage{x,new}')).toBe('used')
    // コメントにしてあるものは数えない
    expect(insert('\\documentclass{a}\n%\\usepackage{new}')).toContain('\n\\usepackage{new}\n%')
    expect(insert('\\section{x}')).toBe('noPreamble')
  })
})

describe('changeClass', () => {
  function change(text: string, name: string): string {
    const edit = changeClass(text, name)
    return typeof edit === 'string' ? edit : text.slice(0, edit.from) + edit.insert + text.slice(edit.to)
  }

  it('名前だけを替え、オプションと日付を残す', () => {
    const text = '% \\documentclass{old}\n\\documentclass[uplatex, % 注\n dvipdfmx]\n{ jsarticle }[2020/01/01]\n\\begin{document}'
    expect(change(text, 'jlreq')).toBe(
      '% \\documentclass{old}\n\\documentclass[uplatex, % 注\n dvipdfmx]\n{jlreq}[2020/01/01]\n\\begin{document}',
    )
    expect(changeClass('\\documentclass[a,b]{x}', 'y')).toMatchObject({ before: 'x', options: 'a,b' })
    expect(change('\\documentclass{x}', 'y')).toBe('\\documentclass{y}')
  })

  it('無ければ先頭に書き足す', () => {
    expect(change('', 'jlreq')).toBe('\\documentclass[uplatex,dvipdfmx]{jlreq}\n')
    expect(change('\\section{a}', 'jlreq')).toBe('\\documentclass[uplatex,dvipdfmx]{jlreq}\n\\section{a}')
  })

  it('同じクラス、読み取れないとき', () => {
    expect(change('\\documentclass[a]{jlreq}', 'jlreq')).toBe('used')
    expect(change('\\documentclass{\\myclass}', 'jlreq')).toBe('unreadable')
    expect(change('\\documentclass[a', 'jlreq')).toBe('unreadable')
  })

  it('使っているクラス', () => {
    expect(usedClass('%\\documentclass{a}\n\\documentclass[x]{b}')).toBe('b')
    expect(usedClass('\\section{x}')).toBeNull()
  })
})
