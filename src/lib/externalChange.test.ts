import { describe, expect, it } from 'vitest'
import { decideExternalChange } from './externalChange'

describe('decideExternalChange', () => {
  it('内容が保存済みと同じなら何もしない（自分の保存・タイムスタンプだけの変更）', () => {
    expect(decideExternalChange({ disk: 'a', saved: 'a', saving: null, dirty: true })).toBe('ignore')
  })

  it('保存中の内容と同じなら何もしない', () => {
    expect(decideExternalChange({ disk: 'b', saved: 'a', saving: 'b', dirty: true })).toBe('ignore')
  })

  it('未保存の変更が無ければ読み込み直す', () => {
    expect(decideExternalChange({ disk: 'b', saved: 'a', saving: null, dirty: false })).toBe('reload')
  })

  it('未保存の変更があれば確認する', () => {
    expect(decideExternalChange({ disk: 'b', saved: 'a', saving: null, dirty: true })).toBe('ask')
  })

  it('保存中でも別の内容に書き換えられたら確認する', () => {
    expect(decideExternalChange({ disk: 'c', saved: 'a', saving: 'b', dirty: true })).toBe('ask')
  })
})
