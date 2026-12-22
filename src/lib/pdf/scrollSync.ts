// スクロールの追従（エディタ → PDF）で、エディタの行から PDF で探す行を決める。
//
// ふつうの行はその行をそのまま探す。tikzpicture の中は、行ごとに図の中の線や文字の位置が返り、
// そのまま追うと PDF が行ったり来たりするので、図全体の範囲をコードの進み具合に応じて進む。

export interface Landmarks {
  /** \begin{document} の行（1 から）。無ければ 0（分割したファイルなど、すべて本文） */
  body: number
  /** tikzpicture の最初と最後の行 */
  pictures: { begin: number; end: number }[]
}

export interface ScrollTarget {
  /** synctex で探す行（1 から） */
  line: number
  /** その行が組まれた範囲のどこまで進んだか（0〜1） */
  fraction: number
  /** 図全体の範囲を使う（行の文字列では探さない） */
  picture: boolean
}

/** ソースの行から、プリアンブルの終わりと図の範囲を取り出す */
export function findLandmarks(lines: readonly string[]): Landmarks {
  const result: Landmarks = { body: 0, pictures: [] }
  let begin = 0
  lines.forEach((raw, i) => {
    if (!raw.includes('\\begin') && !raw.includes('\\end')) return
    const text = raw.replace(/(?<!\\)%.*/, '')
    if (result.body === 0 && /\\begin\s*\{document\}/.test(text)) {
      result.body = i + 1
      // プリアンブルの中の図（マクロの定義など）は PDF の図に対応しない
      result.pictures = []
      begin = 0
    }
    if (begin === 0 && /\\begin\s*\{tikzpicture\}/.test(text)) begin = i + 1
    if (begin > 0 && /\\end\s*\{tikzpicture\}/.test(text)) {
      result.pictures.push({ begin, end: i + 1 })
      begin = 0
    }
  })
  return result
}

/** エディタの `line` 行目を `fraction`（0〜1）まで進んだところに対応する、PDF で探す行。プリアンブルなら null */
export function scrollTarget(marks: Landmarks, line: number, fraction: number): ScrollTarget | null {
  if (line < marks.body) return null
  const picture = marks.pictures.find((p) => p.begin <= line && line <= p.end)
  if (!picture) return { line, fraction, picture: false }
  return {
    line: picture.begin,
    fraction: (line - picture.begin + fraction) / (picture.end - picture.begin + 1),
    picture: true,
  }
}
