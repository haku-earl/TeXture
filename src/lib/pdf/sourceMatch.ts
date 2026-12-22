// 逆方向検索（PDF → ソース）の補正。
//
// synctex は和文の段落では「段落の終わりの行」を返すことが多い（和文は単語間のグルーが無く、
// 位置の記録が行全体の箱にしか付かないため）。そこで PDF 上でクリックした位置の前後の文字列を、
// synctex の行の近くのソースから探し、行と桁を決める（TeXstudio と同じ考え方）。

export interface SourceHit {
  /** 1 から数えた行 */
  line: number
  /** 0 から数えた行内の位置 */
  column: number
}

/** 前後の文字列として使う最大の長さ */
const CONTEXT = 8
/** これより短い文字列では探さない（誤った位置に飛ばないように） */
const MIN_NEEDLE = 3
/** 探す範囲。synctex は段落の終わりを返しがちなので、上を広く見る */
const SEARCH_ABOVE = 40
const SEARCH_BELOW = 5

/** PDF 側の文字列から比べない文字（空白）を除く */
export function stripPdfText(text: string): string {
  return text.replace(/\s/g, '')
}

/** 組版で文字として現れない記号 */
const SKIP = new Set(['{', '}', '~', '$', '^', '_', '&'])

/** 引数（[…] と最初の {…}）が文字として組まれない命令。\ref や \cite は番号になるので、引数の文字は PDF に無い */
const NO_TEXT_ARGUMENT = new Set([
  'begin',
  'end',
  'label',
  'ref',
  'eqref',
  'pageref',
  'cite',
  'input',
  'include',
  'includegraphics',
  'usepackage',
  'documentclass',
  'bibliography',
  'bibliographystyle',
])

/**
 * `line[i]` から始まる [...] をすべてと {...} を 1 つ飛ばした位置（空白は間に入ってよい）。
 * \begin はその後の [...]（figure の htbp など）も飛ばす。後に続く {...} は飛ばさない（自作の環境の題名など、組まれることがある）
 */
function skipArguments(line: string, i: number, name: string): number {
  const skipGroup = (open: string, close: string) => {
    let j = i
    while (/\s/.test(line[j] ?? '')) j++
    if (line[j] !== open) return false
    let depth = 0
    for (; j < line.length; j++) {
      if (line[j] === '\\') j++
      else if (line[j] === open) depth++
      else if (line[j] === close && --depth === 0) break
    }
    i = Math.min(j + 1, line.length)
    return true
  }
  while (skipGroup('[', ']'));
  skipGroup('{', '}')
  if (name === 'begin') while (skipGroup('[', ']'));
  return i
}

/**
 * ソースの 1 行から、比べる文字とその桁を取り出す（コメント・制御綴・括弧・空白を除く）。
 * 位置はすべて UTF-16 の単位で扱う（PDF 側も同じなので、サロゲートペアがあってもそろう）
 */
export function flattenLine(line: string): { text: string; columns: number[] } {
  let text = ''
  const columns: number[] = []
  const keep = (c: string, column: number) => {
    text += c
    columns.push(column)
  }
  let i = 0
  while (i < line.length) {
    const c = line[i]
    if (c === '%') break
    if (c === '\\') {
      const next = line[i + 1] ?? ''
      if (/[A-Za-z@]/.test(next)) {
        // 制御綴（\textbf など）は名前ごと飛ばす
        const start = i + 1
        i += 2
        while (i < line.length && /[A-Za-z@]/.test(line[i])) i++
        const name = line.slice(start, i)
        if (line[i] === '*') i++
        if (NO_TEXT_ARGUMENT.has(name)) i = skipArguments(line, i, name)
        continue
      }
      // \% \{ \$ などはその文字が組まれる。\\（改行）や \,（空白）は何も残らない
      if (/[%{}$&#_]/.test(next)) keep(next, i)
      i += 2
      continue
    }
    if (!SKIP.has(c) && !/\s/.test(c)) keep(c, i)
    i++
  }
  return { text, columns }
}

/**
 * `lines`（ソースの全行）の中で、PDF 上のクリック位置の前後の文字列 `before` / `after` が現れる位置を探す。
 * synctex が返した行 `line` の近くだけを探し、複数あれば `line` に近いもの（同じ距離なら上）を選ぶ。
 * 長い文字列で見つからなければ短くして探し直す。見つからなければ null（synctex の行をそのまま使う）
 */
export function refineSourcePosition(
  lines: readonly string[],
  line: number,
  before: string,
  after: string,
): SourceHit | null {
  const from = Math.max(1, line - SEARCH_ABOVE)
  const to = Math.min(lines.length, line + SEARCH_BELOW)
  let text = ''
  const lineOf: number[] = []
  const columnOf: number[] = []
  for (let n = from; n <= to; n++) {
    const flat = flattenLine(lines[n - 1])
    text += flat.text
    for (const column of flat.columns) {
      lineOf.push(n)
      columnOf.push(column)
    }
  }
  const b = stripPdfText(before).slice(-CONTEXT)
  const a = stripPdfText(after).slice(0, CONTEXT)

  // 前後を合わせた長さが長いものから探す。前と後ろの長さは別々に変える
  // （箇条書きの「3.」など PDF にだけある文字が片側に入っていても、もう片側で見つけられるように）
  for (let total = b.length + a.length; total >= MIN_NEEDLE; total--) {
    const splits: number[] = []
    for (let i = Math.max(0, total - a.length); i <= Math.min(b.length, total); i++) splits.push(i)
    // 同じ長さなら、前後の釣り合いがとれたものから
    splits.sort((x, y) => Math.abs(x - total / 2) - Math.abs(y - total / 2))
    for (const i of splits) {
      const hit = nearest(text, b.slice(b.length - i), a.slice(0, total - i), lineOf, columnOf, line)
      if (hit) return hit
    }
  }
  return null
}

/** `text` の中で `bb + aa` が現れる位置のうち、`line` に近いもの（同じ距離なら上）の、bb と aa の境目 */
function nearest(
  text: string,
  bb: string,
  aa: string,
  lineOf: readonly number[],
  columnOf: readonly number[],
  line: number,
): SourceHit | null {
  const needle = bb + aa
  let best: SourceHit | null = null
  for (let start = text.indexOf(needle); start >= 0; start = text.indexOf(needle, start + 1)) {
    const at = start + bb.length
    const hit =
      at < text.length
        ? { line: lineOf[at], column: columnOf[at] }
        : // 範囲の最後の文字の後ろをクリックした
          { line: lineOf[at - 1], column: columnOf[at - 1] + 1 }
    if (!best || Math.abs(hit.line - line) < Math.abs(best.line - line)) best = hit
  }
  return best
}

/** `\input{…}` / `\include{…}` を探す範囲（synctex の行から上へ） */
const INPUT_SEARCH_ABOVE = 40

/**
 * `line` 行目とその上で `\input` / `\include` されているファイル名（近いものから順）。
 * 分割したファイルの最後の段落は、親ファイルの次の行（`\end{document}` など）で閉じられるため、
 * synctex は親ファイルの行を返す。そのときに探し直すファイルを求める
 */
export function inputsNear(lines: readonly string[], line: number): string[] {
  const names: string[] = []
  for (let n = Math.min(line, lines.length); n >= Math.max(1, line - INPUT_SEARCH_ABOVE); n--) {
    const text = lines[n - 1].replace(/(?<!\\)%.*/, '')
    const found = [...text.matchAll(/\\(?:input|include)\s*\{([^}]+)\}/g)].map((m) => m[1].trim())
    names.push(...found.reverse())
  }
  return names
}

/** `\input` のファイル名を、ルートファイルのフォルダ `dir` からのパスにする（拡張子が無ければ .tex） */
export function resolveInput(dir: string, name: string): string {
  const sep = dir.includes('\\') ? '\\' : '/'
  const withExt = /\.[A-Za-z0-9]+$/.test(name.split(/[\\/]/).pop() ?? '') ? name : `${name}.tex`
  const relative = withExt.replace(/[\\/]/g, sep).replace(/^\.[\\/]/, '')
  return /^(?:[A-Za-z]:)?[\\/]/.test(withExt) ? withExt : `${dir.replace(/[\\/]+$/, '')}${sep}${relative}`
}
