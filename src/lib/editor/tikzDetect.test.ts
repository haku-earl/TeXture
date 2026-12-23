import { describe, expect, it } from 'vitest'
import { maskSource } from './completion/mask'
import { coordinateAt, findPictures, frameAt, hasOwnTransform, parenthesesAround, pictureAt } from './tikzDetect'

/** `|` をカーソルとして、除いた文字列と位置を返す */
function cursor(text: string): [string, number] {
  const pos = text.indexOf('|')
  return [text.slice(0, pos) + text.slice(pos + 1), pos]
}

function frame(text: string): number | null | undefined {
  const [source, pos] = cursor(text)
  const picture = pictureAt(findPictures(maskSource(source)), pos)
  return picture ? frameAt(picture, pos) : undefined
}

describe('tikzpicture の検出', () => {
  it('図の範囲を返す', () => {
    const text = 'a\\begin{tikzpicture}[scale=2]x\\end{tikzpicture}b\\begin{circuitikz}\\end{circuitikz}'
    expect(findPictures(text).map((p) => text.slice(p.from, p.to))).toEqual([
      '\\begin{tikzpicture}[scale=2]x\\end{tikzpicture}',
      '\\begin{circuitikz}\\end{circuitikz}',
    ])
  })

  it('コメントの中と、閉じていないものは含まない', () => {
    expect(findPictures(maskSource('% \\begin{tikzpicture}\n\\end{tikzpicture}'))).toEqual([])
    expect(findPictures('\\begin{tikzpicture} \\draw (0,0);')).toEqual([])
  })

  it('図の中の図は、外側を 1 つの図とする', () => {
    const inner = '\\begin{tikzpicture}\\end{tikzpicture}'
    expect(findPictures(`\\begin{tikzpicture}\\node{${inner}};\\end{tikzpicture}`)).toHaveLength(1)
  })

  it('カーソルのある scope の番号', () => {
    const text = (at: number) => {
      const parts = ['A', '\\begin{scope}[shift={(1,0)}]B', '\\begin{scope}C\\end{scope}', 'D\\end{scope}', 'E']
      parts[at] = parts[at].replace(/[A-E]/, '|')
      return `\\begin{tikzpicture}[scale=0.07, font=\\footnotesize]${parts.join('')}\\end{tikzpicture}`
    }
    expect([0, 1, 2, 3, 4].map((at) => frame(text(at)))).toEqual([0, 1, 2, 1, 0])
  })

  it('オプションの中や axis の中では座標系が無い', () => {
    expect(frame('\\begin{tikzpicture}[sc|ale=2]\\end{tikzpicture}')).toBeNull()
    expect(frame('\\begin{tikzpicture}\\begin{axis}[]|\\end{axis}\\end{tikzpicture}')).toBeNull()
    expect(frame('\\begin{tikzpicture}\\end{tikzpicture} |')).toBeUndefined()
  })

  it('命令の中だけの移動や回転', () => {
    const moved = (text: string) => {
      const [source, pos] = cursor(`\\begin{tikzpicture}${text}\\end{tikzpicture}`)
      return hasOwnTransform(source, findPictures(source)[0], pos)
    }
    expect(moved('\\draw[thick, rotate=30] (0,0) -- (|1,1);')).toBe(true)
    expect(moved('\\draw[shift={(1,2)}] (|1,1);')).toBe(true)
    expect(moved('\\draw[rotate=30] (0,0); \\draw (|1,1);')).toBe(false)
    expect(moved('\\draw[thick] (0,0) node[rotate=90] {a} -- (|1,1);')).toBe(false)
    expect(moved('\\node[rotate=90] at (|1,1) {a};')).toBe(false)
  })
})

describe('座標', () => {
  const at = (text: string) => {
    const [source, pos] = cursor(text)
    const found = coordinateAt(source, pos)
    return found && [source.slice(found.from, found.to), found.kind, found.a, found.b]
  }

  it('数値の座標', () => {
    expect(at('\\draw (0,0) -- (|109.7, -20);')).toEqual(['(109.7, -20)', 'xy', { value: 109.7, unit: null }, { value: -20, unit: null }])
    expect(at('(1cm|,.5)')).toEqual(['(1cm,.5)', 'xy', { value: 1, unit: 'cm' }, { value: 0.5, unit: null }])
    expect(at('(30:2|)')).toEqual(['(30:2)', 'polar', { value: 30, unit: null }, { value: 2, unit: null }])
  })

  it('両端も含む', () => {
    expect(at('|(1,2)')).not.toBeNull()
    expect(at('(1,2)|')).not.toBeNull()
    expect(at('--(1,2)|')).not.toBeNull()
    expect(at('(1,2) |')).toBeNull()
  })

  it('相対座標・変数・名前は対象にしない', () => {
    for (const text of ['++(1|,0)', '+ (1|,0)', '$(A)-(1|,0)$', '(\\x|,1)', '(A|)', '(0:90:1|)']) expect(at(text)).toBeNull()
  })

  it('カーソルを囲む括弧', () => {
    const around = (text: string) => {
      const [source, pos] = cursor(text)
      const found = parenthesesAround(source, pos)
      return found && source.slice(found.from, found.to)
    }
    expect(around('\\draw (1|,2) -- (3,4);')).toBe('(1,2)')
    expect(around('\\draw (|) -- (3,4);')).toBe('()')
    expect(around('\\draw (1,2)| -- (3,4);')).toBeNull()
    expect(around('\\draw (1,2) -- | (3,4);')).toBeNull()
    expect(around('\\draw |(1,2);')).toBeNull()
    expect(around('({\\L| + 1}, 0)')).toBeNull()
  })
})
