import { expect, it } from 'vitest'
import { extractMacros, usesPhysics } from './macros'
import { maskSource } from './mask'

const macros = (text: string) => extractMacros(maskSource(text))

it('\\newcommand の仲間', () => {
  expect(macros('\\newcommand{\\R}{\\mathbb{R}}')).toEqual(['\\newcommand{\\R}{\\mathbb{R}}'])
  expect(macros('\\newcommand\\R{\\mathbb{R}}')).toEqual(['\\newcommand{\\R}{\\mathbb{R}}'])
  expect(macros('\\newcommand*{\\norm} [2][2] {\\|#2\\|_{#1}}')).toEqual(['\\newcommand{\\norm}[2][2]{\\|#2\\|_{#1}}'])
  expect(macros('\\renewcommand{\\vec}[1]{\\bm{#1}}')).toEqual(['\\newcommand{\\vec}[1]{\\bm{#1}}'])
  expect(macros('\\providecommand{\\a}{b}')).toEqual(['\\providecommand{\\a}{b}'])
})

it('\\def と \\let', () => {
  expect(macros('\\def\\bra#1{\\langle#1|}')).toEqual(['\\def\\bra#1{\\langle#1|}'])
  expect(macros('\\let\\eps\\varepsilon \\let\\x=y')).toEqual(['\\let\\eps=\\varepsilon', '\\let\\x=y'])
})

it('演算子と括弧', () => {
  expect(macros('\\DeclareMathOperator*{\\argmax}{arg\\,max}')).toEqual(['\\DeclareMathOperator*{\\argmax}{arg\\,max}'])
  expect(macros('\\DeclarePairedDelimiter{\\abs}{\\lvert}{\\rvert}')).toEqual(['\\DeclarePairedDelimiter{\\abs}{\\lvert}{\\rvert}'])
})

it('xparse は \\newcommand で表せるものだけ', () => {
  expect(macros('\\NewDocumentCommand{\\pd}{O{} m m}{\\frac{#1#2}{#3}}')).toEqual(['\\newcommand{\\pd}[3][]{\\frac{#1#2}{#3}}'])
  expect(macros('\\NewDocumentCommand\\f{m}{#1}')).toEqual(['\\newcommand{\\f}[1]{#1}'])
  expect(macros('\\NewDocumentCommand\\f{s m}{#2}')).toEqual([])
  expect(macros('\\NewDocumentCommand\\f{o m}{\\IfNoValueTF{#1}{a}{b}}')).toEqual([])
})

it('コメント・内部用の命令・書きかけの定義は読まない', () => {
  expect(macros('% \\newcommand{\\a}{b}')).toEqual([])
  expect(macros('\\newcommand{\\a@b}{c}\\def\\a@b{c}')).toEqual([])
  expect(macros('\\newcommand{\\a')).toEqual([])
  expect(macros('\\newcommand{\\a}{b')).toEqual([])
})

it('physics を読み込んでいるか', () => {
  expect(usesPhysics('\\usepackage{amsmath, physics}')).toBe(true)
  expect(usesPhysics('\\usepackage[a]{physics}')).toBe(true)
  expect(usesPhysics('\\usepackage{physics2}')).toBe(false)
})
