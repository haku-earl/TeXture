import { describe, expect, it } from 'vitest'
import { findLandmarks, scrollTarget } from './scrollSync'

const SOURCE = `\\documentclass{jsarticle}
\\newcommand{\\mark}{\\begin{tikzpicture}\\draw (0,0) -- (1,1);\\end{tikzpicture}}
\\begin{document}
本文。
\\begin{figure}[H]
  \\begin{tikzpicture}[scale = 0.1]
    \\draw (0, 0) -- (1, 0);
    % \\end{tikzpicture} コメントの中は数えない
  \\end{tikzpicture}
\\end{figure}
次の本文。
\\begin{tikzpicture}
\\end{document}`.split('\n')

describe('findLandmarks', () => {
  it('プリアンブルの終わりと、閉じている図の範囲', () => {
    expect(findLandmarks(SOURCE)).toEqual({ body: 3, pictures: [{ begin: 6, end: 9 }] })
  })

  it('\\begin{document} の無い分割ファイルは、すべて本文', () => {
    expect(findLandmarks(['\\section{章}', '本文。'])).toEqual({ body: 0, pictures: [] })
  })
})

describe('scrollTarget', () => {
  const marks = findLandmarks(SOURCE)

  it('ふつうの行はそのまま', () => {
    expect(scrollTarget(marks, 4, 0.5)).toEqual({ line: 4, fraction: 0.5, picture: false })
    expect(scrollTarget(marks, 10, 0)).toEqual({ line: 10, fraction: 0, picture: false })
  })

  it('図の中では図の最初の行を探し、コードの進み具合に応じて進む', () => {
    expect(scrollTarget(marks, 6, 0)).toEqual({ line: 6, fraction: 0, picture: true })
    expect(scrollTarget(marks, 8, 0)).toEqual({ line: 6, fraction: 0.5, picture: true })
    expect(scrollTarget(marks, 9, 1)).toEqual({ line: 6, fraction: 1, picture: true })
  })

  it('プリアンブルでは動かさない', () => {
    expect(scrollTarget(marks, 1, 0)).toBeNull()
    expect(scrollTarget(marks, 2, 0.5)).toBeNull()
  })
})
