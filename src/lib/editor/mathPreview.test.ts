import { describe, expect, it } from 'vitest'
import { previewContent } from './mathPreview'

describe('表示する内容', () => {
  it('描けたら SVG だけ', () => {
    expect(previewContent({ kind: 'ok', html: '新' }, '前')).toEqual({ html: '新', note: null })
  })

  it('MathJax に無い命令は名前を知らせる', () => {
    expect(previewContent({ kind: 'unsupported', name: '\\foo' }, '前', '$\\foo + ')).toEqual({ html: null, note: 'プレビュー不可: \\foo' })
  })

  it('打っている途中の命令と、書きかけの式では、前の表示を残す', () => {
    expect(previewContent({ kind: 'unsupported', name: '\\fr' }, '前', '$x + \\fr').html).toBe('前')
    expect(previewContent({ kind: 'syntax', message: '途中' }, '前')).toEqual({ html: '前', note: 'プレビュー不可: 途中' })
  })
})
