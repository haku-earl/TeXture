import { describe, expect, it } from 'vitest'
import { maskSource } from './completion/mask'
import { findPictures, frameAt, pictureAt } from './tikzDetect'
import { insertCommand } from './tikzInsert'

const BEGIN = '\\begin{tikzpicture}[scale=2]'
const END = '\\end{tikzpicture}'

/** 図の中身の `|` の位置で `NEW;` を入れた結果。入れた後のカーソルを `|` で示す */
function insert(body: string): string | null {
  const source = BEGIN + body + END
  const pos = source.indexOf('|')
  const text = source.replace('|', '')
  const masked = maskSource(text)
  const picture = pictureAt(findPictures(masked), pos)!
  const edit = insertCommand(text, masked, picture, frameAt(picture, pos)!, pos, 'NEW;', '    ')
  if (!edit) return null
  const result = text.slice(0, edit.from) + edit.text + text.slice(edit.to)
  const marked = result.slice(0, edit.cursor) + '|' + result.slice(edit.cursor)
  return marked.slice(BEGIN.length, -END.length)
}

describe('図形の命令を書き足す場所', () => {
  it('カーソルのある命令の次の行', () => {
    expect(insert('\n  \\draw (0,0) -- |(1,1);\n  \\draw (2,2);\n')).toBe('\n  \\draw (0,0) -- (1,1);\n  NEW;|\n  \\draw (2,2);\n')
    expect(insert('\n  \\draw (0,0);|\n')).toBe('\n  \\draw (0,0);\n  NEW;|\n')
    expect(insert('\n|  \\draw (0,0);\n')).toBe('\n  \\draw (0,0);\n  NEW;|\n')
  })

  it('複数行の命令と、後ろのコメント', () => {
    expect(insert('\n  \\draw (0,0)|\n    -- (1,1); % 注;釈\n')).toBe('\n  \\draw (0,0)\n    -- (1,1); % 注;釈\n  NEW;|\n')
    expect(insert('\n  \\draw (0,0); % 注|釈\n')).toBe('\n  \\draw (0,0); % 注釈\n  NEW;|\n')
    expect(insert('\n  \\node {a;b} at| (0,0);\n')).toBe('\n  \\node {a;b} at (0,0);\n  NEW;|\n')
  })

  it('空の行には、その行に書く', () => {
    expect(insert('\n  \\draw (0,0);\n|\n  \\draw (1,1);\n')).toBe('\n  \\draw (0,0);\n  NEW;|\n  \\draw (1,1);\n')
    expect(insert('\n      |\n')).toBe('\n      NEW;|\n')
    expect(insert('\n|\n')).toBe('\n    NEW;|\n')
  })

  it('コメントの行は残す', () => {
    expect(insert('\n  % 正面図|\n  \\draw (0,0);\n')).toBe('\n  % 正面図\n  NEW;|\n  \\draw (0,0);\n')
    expect(insert('\n  % 正|面図\n  \\draw (0,0);\n')).toBe('\n  % 正面図\n  NEW;|\n  \\draw (0,0);\n')
  })

  it('同じ行に続きがあるとき', () => {
    expect(insert('\n  \\draw (0,0);| \\draw (1,1);\n')).toBe('\n  \\draw (0,0);\n  NEW;|\n  \\draw (1,1);\n')
    expect(insert('|')).toBe('\n    NEW;|\n')
    expect(insert('|\n  \\draw (0,0);\n')).toBe('\n  NEW;|\n  \\draw (0,0);\n')
  })

  it('繰り返しの途中には入れない', () => {
    const block = (bar: string, added = '') => `\n  \\foreach \\x in {1,${bar}2} {\n    \\draw (\\x,0);\n  }${added}\n`
    expect(insert(block('|'))).toBe(block('', '\n  NEW;|'))
    const single = (bar: string, added = '') => `\n  \\foreach \\x in {1,2}\n    \\draw (${bar}\\x,0);${added}\n`
    expect(insert(single('|'))).toBe(single('', '\n  NEW;|'))
    const nested = (bar: string, added = '') => `\n  \\foreach \\x in \\list \\foreach \\y in {1,2} \\draw${bar} (\\x,\\y);${added}\n`
    expect(insert(nested('|'))).toBe(nested('', '\n  NEW;|'))
  })

  it('; の無い命令', () => {
    expect(insert('\n  \\tikzset{a/.style|={thick}}\n  \\draw (0,0);\n')).toBe('\n  \\tikzset{a/.style={thick}}\n  NEW;|\n  \\draw (0,0);\n')
    expect(insert('\n  \\def\\r{1}\n  \\draw (0,0);|\n')).toBe('\n  \\def\\r{1}\n  \\draw (0,0);\n  NEW;|\n')
  })

  it('scope の中と外', () => {
    const inner = (a: string, b: string) => `\n  \\begin{scope}[xshift=1cm]\n    \\draw (0,0);${a}\n  \\end{scope}${b}\n`
    expect(insert(inner('|', ''))).toBe(inner('\n    NEW;|', ''))
    expect(insert(inner('', '|'))).toBe(inner('', '\n  NEW;|'))
  })

  it('書きかけの命令があれば入れない', () => {
    expect(insert('\n  \\draw (0,0) -- |\n')).toBeNull()
    expect(insert('\n  \\draw (0,0) -- |\n  \\draw (1,1);\n')).toBeNull()
    // カーソルより後ろなら関係ない
    expect(insert('\n  \\draw (0,0);|\n  \\draw (1,1)\n')).toBe('\n  \\draw (0,0);\n  NEW;|\n  \\draw (1,1)\n')
  })
})
