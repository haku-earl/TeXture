import { describe, expect, it } from 'vitest'
import type { BuildFinished, Problem } from '../ipc'
import { classifyLine, finishedSummary, formatDuration, untranslatedSummary } from './logText'

describe('classifyLine', () => {
  it('-file-line-error 形式と ! で始まる行はエラー', () => {
    expect(classifyLine('./main.tex:3: Undefined control sequence.')).toBe('error')
    expect(classifyLine('./章/第1章.tex:12: LaTeX Error: Environment foo undefined.')).toBe('error')
    expect(classifyLine('c:/texlive/2025/texmf-dist/tex/latex/x.sty:3: Missing $ inserted.')).toBe('error')
    expect(classifyLine('! Emergency stop.')).toBe('error')
    expect(classifyLine('Latexmk: Errors, so I did not complete making targets')).toBe('error')
  })
  it('警告', () => {
    expect(classifyLine('LaTeX Warning: Reference `fig:a\' on page 1 undefined on input line 5.')).toBe('warning')
    expect(classifyLine('Package hyperref Warning: Token not allowed')).toBe('warning')
    expect(classifyLine('Overfull \\hbox (12.3pt too wide) in paragraph at lines 3--4')).toBe('warning')
  })
  it('それ以外', () => {
    expect(classifyLine("Latexmk: applying rule 'latex'...")).toBe('normal')
    expect(classifyLine('Output written on out/main.dvi (1 page, 300 bytes).')).toBe('normal')
    expect(classifyLine('l.12 \\foo')).toBe('normal')
    expect(classifyLine('')).toBe('normal')
  })
})

describe('finishedSummary', () => {
  const base: BuildFinished = {
    id: 1,
    status: 'success',
    exitCode: 0,
    durationMs: 3210,
    pdf: null,
    pdfUpdated: false,
    problems: [],
    message: null,
  }
  it('成功', () => {
    expect(finishedSummary(base)).toBe('✔ ビルドが完了しました（3.2 秒）')
  })
  it('失敗（-f で PDF だけは更新された）', () => {
    expect(finishedSummary({ ...base, status: 'failure', exitCode: 12, pdfUpdated: true })).toBe(
      '✖ エラーで終了しました（終了コード 12、3.2 秒）。PDF は更新されています',
    )
  })
  it('中止・起動できない', () => {
    expect(finishedSummary({ ...base, status: 'cancelled' })).toBe('■ ビルドを中止しました')
    expect(finishedSummary({ ...base, status: 'error', message: 'latexmk を起動できません' })).toBe(
      '✖ latexmk を起動できません',
    )
  })
  it('時間の表示', () => {
    expect(formatDuration(0)).toBe('0.0 秒')
    expect(formatDuration(12345)).toBe('12.3 秒')
  })
})

describe('untranslatedSummary', () => {
  it('辞書に無いものだけを数える', () => {
    const problems = [true, false, true].map((untranslated) => ({ untranslated }) as Problem)
    expect(untranslatedSummary(problems)).toContain('2 件')
    expect(untranslatedSummary([])).toBeNull()
  })
})
