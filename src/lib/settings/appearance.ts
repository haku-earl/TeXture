// 配色とフォントの反映（設定の [editor] theme / font_family / font_size）。

export interface Appearance {
  theme: 'dark' | 'light'
  fontFamily: string
  fontSize: number
}

export const MIN_FONT_SIZE = 8
export const MAX_FONT_SIZE = 40

/** 前回の見た目。設定ファイルを読み終わるまでの一瞬に、違う配色が見えないようにする */
const LAST_KEY = 'texture.appearance'

/** 指定のフォントが無いときや、無い文字に使うフォント（app.css の --font-mono と同じ並び） */
const FALLBACK = "'HackGen Console NF', 'HackGen Console', 'Cascadia Mono', Consolas, 'BIZ UDGothic', monospace"

/** CSS の font-family。名前に引用符などが混ざっていても、ほかの指定を壊さない */
export function fontStack(family: string): string {
  const name = family.replace(/["'\\;{}\n]/g, '').trim()
  return name ? `"${name}", ${FALLBACK}` : FALLBACK
}

export function clampFontSize(size: number): number {
  return Number.isFinite(size) ? Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, Math.round(size))) : 14
}

export function applyAppearance(appearance: Appearance) {
  const root = document.documentElement
  root.dataset.theme = appearance.theme
  root.style.setProperty('--font-mono', fontStack(appearance.fontFamily))
  root.style.setProperty('--editor-font-size', `${clampFontSize(appearance.fontSize)}px`)
  localStorage.setItem(LAST_KEY, JSON.stringify(appearance))
}

export function applyLastAppearance() {
  try {
    const last = JSON.parse(localStorage.getItem(LAST_KEY) ?? 'null')
    if (last) applyAppearance(last)
  } catch {
    // 読めなければ、設定ファイルを読むまで既定の見た目で表示する
  }
}

/** 設定画面で候補に出す等幅フォント。\ を ¥ の形で描くもの（BIZ UDゴシック、MS ゴシックなど）は含めない */
const CANDIDATES = [
  'HackGen Console NF',
  'HackGen Console',
  'HackGen',
  'UDEV Gothic',
  'UDEV Gothic NF',
  'PlemolJP Console',
  'PlemolJP Console NF',
  'Cica',
  'Myrica M',
  'MyricaM M',
  'Source Han Code JP',
  'Moralerspace Neon',
  'Cascadia Mono',
  'Consolas',
]

/** このパソコンにあるフォントか。2 種類の代替フォントと幅を比べ、どちらとも同じなら無いとみなす */
export function hasFont(family: string): boolean {
  const context = document.createElement('canvas').getContext('2d')
  const name = family.replace(/["'\\]/g, '').trim()
  if (!context || !name) return false
  const width = (font: string) => {
    context.font = `72px ${font}`
    return context.measureText('mmmiiiWWW0Oあ').width
  }
  return ['monospace', 'serif'].some((base) => width(`"${name}", ${base}`) !== width(base))
}

export const installedFonts = () => CANDIDATES.filter(hasFont)
