// ソースのうち命令として読まない部分（コメント・\verb・verbatim など）を、同じ長さの空白に置き換える。
// 位置と行番号が変わらないので、置き換えた後の文字列で探した位置をそのまま使える。

/** 中身をそのまま表示する（または出力しない）環境 */
const VERBATIM = 'verbatim\\*?|Verbatim|lstlisting|minted|comment|filecontents\\*?'

const TOKEN = new RegExp(`\\\\begin\\{(${VERBATIM})\\}|\\\\(?:verb|lstinline)\\*?(?![A-Za-z])|\\\\[\\s\\S]|%`, 'g')

const blank = (text: string) => text.replace(/[^\n]/g, ' ')

/** `[...]` があればその後ろの位置、無ければ `at` のまま */
function skipOptions(text: string, at: number): number {
  if (text[at] !== '[') return at
  const close = text.indexOf(']', at)
  return close < 0 ? at : close + 1
}

export function maskSource(text: string): string {
  let out = ''
  let done = 0
  /** from〜to を空白にする */
  const hide = (from: number, to: number) => {
    out += text.slice(done, from) + blank(text.slice(from, to))
    done = to
  }
  TOKEN.lastIndex = 0
  for (let m = TOKEN.exec(text); m; m = TOKEN.exec(text)) {
    let end = TOKEN.lastIndex
    if (m[0] === '%') {
      const newline = text.indexOf('\n', m.index)
      end = newline < 0 ? text.length : newline
      hide(m.index, end)
    } else if (m[1]) {
      // [caption=..., label=...] は残す
      const start = skipOptions(text, end)
      const close = text.indexOf(`\\end{${m[1]}}`, start)
      if (close < 0) continue
      hide(start, close)
      end = close
    } else if (m[0].length > 2) {
      // \verb|...| と \lstinline[...]{...}
      const start = skipOptions(text, end)
      const open = text[start]
      if (!open || open === '\n') continue
      const close = text.indexOf(open === '{' ? '}' : open, start + 1)
      const newline = text.indexOf('\n', start)
      if (close < 0 || (newline >= 0 && newline < close)) continue
      end = close + 1
      hide(m.index, end)
    }
    TOKEN.lastIndex = end
  }
  return out + text.slice(done)
}

/** `at` から空白（改行を含む）を飛ばした位置 */
export function skipSpace(text: string, at: number): number {
  while (at < text.length && /\s/.test(text[at])) at++
  return at
}

export interface Group {
  /** 括弧を除いた中身 */
  text: string
  from: number
  /** 閉じ括弧の次の位置 */
  end: number
}

/** `at` にある `{...}`（または `[...]`）を読む。中の括弧の対応と \{ \} を考える。無ければ null */
export function readGroup(text: string, at: number, open: '{' | '['): Group | null {
  if (text[at] !== open) return null
  const close = open === '{' ? '}' : ']'
  let depth = 0
  for (let i = at + 1; i < text.length; i++) {
    const c = text[i]
    if (c === '\\') i++
    else if (c === close && depth === 0) return { text: text.slice(at + 1, i), from: at + 1, end: i + 1 }
    else if (c === '{') depth++
    else if (c === '}') depth--
    if (depth < 0) return null
  }
  return null
}
