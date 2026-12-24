// フォルダ全体の検索と置換の計算（SPEC.md §4.8）。読み方はエディタ内の検索（searchPanel.ts）に合わせる。

export interface Query {
  text: string
  caseSensitive: boolean
  wholeWord: boolean
  regexp: boolean
}

export interface Match {
  from: number
  to: number
  /** 1 から数えた行 */
  line: number
  /** 一致した部分と、その前後（一致した行の中だけ） */
  before: string
  text: string
  after: string
}

/** 一致した部分の前後に見せる文字数。行が長いときに、一致した部分が画面の外に出ないようにする */
const BEFORE = 10
const AFTER = 120

/** 検索の条件を正規表現にする。正規表現の書き方の誤りは例外になる */
export function toRegExp(query: Query): RegExp {
  let source = query.regexp ? query.text : query.text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')
  if (query.wholeWord) source = `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`
  return new RegExp(source, query.caseSensitive ? 'gmu' : 'gimu')
}

/** 長さのある一致だけを数える */
function* matches(text: string, pattern: RegExp) {
  for (const m of text.matchAll(pattern)) if (m[0].length > 0) yield m
}

/** 一致の数と、先頭から `limit` 件の一致 */
export function findAll(text: string, pattern: RegExp, limit: number): { count: number; matches: Match[] } {
  const found: Match[] = []
  let count = 0
  let line = 1
  let lineStart = 0
  for (const m of matches(text, pattern)) {
    if (++count > limit) continue
    for (let i = text.indexOf('\n', lineStart); i >= 0 && i < m.index; i = text.indexOf('\n', lineStart)) {
      line++
      lineStart = i + 1
    }
    const newline = text.indexOf('\n', m.index)
    const lineEnd = newline < 0 ? text.length : newline
    const to = m.index + m[0].length
    const before = text.slice(lineStart, m.index).trimStart()
    const shownTo = Math.min(to, lineEnd)
    found.push({
      from: m.index,
      to,
      line,
      before: before.length > BEFORE ? `…${before.slice(-BEFORE)}` : before,
      text: text.slice(m.index, shownTo),
      after: text.slice(shownTo, Math.min(lineEnd, shownTo + AFTER)),
    })
  }
  return { count, matches: found }
}

/** 置換後の文字列。正規表現のときだけ $1 や $& を展開する（\ は TeX の命令としてそのまま書く） */
function expand(template: string, m: RegExpExecArray, regexp: boolean): string {
  if (!regexp) return template
  return template.replace(/\$([$&]|\d+)/g, (whole, name: string) => {
    if (name === '$') return '$'
    if (name === '&') return m[0]
    // $12 は、12 番の括弧が無ければ $1 の後に 2
    for (let length = name.length; length > 0; length--) {
      const n = Number(name.slice(0, length))
      if (n > 0 && n < m.length) return (m[n] ?? '') + name.slice(length)
    }
    return whole
  })
}

export interface Change {
  from: number
  to: number
  insert: string
}

/** すべての一致（`only` があれば、その位置から始まるものだけ）を置き換える変更 */
export function replacements(text: string, pattern: RegExp, template: string, regexp: boolean, only?: number): Change[] {
  return [...matches(text, pattern)]
    .filter((m) => only === undefined || m.index === only)
    .map((m) => ({ from: m.index, to: m.index + m[0].length, insert: expand(template, m, regexp) }))
}

export function applyChanges(text: string, changes: Change[]): string {
  let out = ''
  let at = 0
  for (const change of changes) {
    out += text.slice(at, change.from) + change.insert
    at = change.to
  }
  return out + text.slice(at)
}
