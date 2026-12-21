// LaTeX の構文ハイライト。初期は legacy-modes の stex を使う（SPEC.md §2）。
//
// stex が返すトークンと色の対応:
//   tag       → \コマンド, ^ _ & など       keyword → $ $$ \( \[ などの数式の区切り
//   atom      → \begin{環境名} の環境名     variableName.special → 数式中の文字
//   bracket   → { } [ ]                   comment → % コメント
//   number    → 数式中の数字               error   → 数式中の未知の文字（和文など）。色は付けない

import { HighlightStyle, LanguageSupport, StreamLanguage, syntaxHighlighting } from '@codemirror/language'
import { stex } from '@codemirror/legacy-modes/mode/stex'
import { tags as t } from '@lezer/highlight'

export const latexLanguage = StreamLanguage.define(stex)

export const latexHighlightStyle = HighlightStyle.define([
  { tag: t.tagName, color: '#7aa2f7' },
  { tag: t.keyword, color: '#e0af68' },
  { tag: t.atom, color: '#bb9af7' },
  { tag: t.special(t.variableName), color: '#9ece6a' },
  { tag: t.number, color: '#ff9e64' },
  { tag: t.bracket, color: '#89ddff' },
  { tag: t.comment, color: '#6b7280' },
])

export function latex(): LanguageSupport {
  return new LanguageSupport(latexLanguage, [
    syntaxHighlighting(latexHighlightStyle),
    // 括弧の自動補完は ( [ { だけにする（' や " は英文のアポストロフィや ``引用'' と衝突するため）
    latexLanguage.data.of({ closeBrackets: { brackets: ['(', '[', '{'] } }),
  ])
}
