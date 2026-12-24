// 3ペイン＋下部パネルのサイズ計算。DOM に依存しない純関数だけを置く。

/** 区切り線（ドラッグハンドル）の太さ [px] */
export const SPLITTER_SIZE = 4

export interface PaneLayout {
  /** 左ペイン（ファイルツリー / アウトライン）の幅 [px] */
  left: number
  /** 右ペイン（PDF / TikZ）の幅 [px] */
  right: number
  /** 下部パネル（問題 / ビルドログ）の高さ [px] */
  bottom: number
}

export interface PaneLimits {
  /** 左右ペインの最小幅 */
  minSide: number
  /** 中央（エディタ）の最小幅 */
  minCenter: number
  /** 下部パネルの最小高さ */
  minBottom: number
  /** 上段（3ペイン部分）の最小高さ */
  minMain: number
}

export const DEFAULT_LAYOUT: PaneLayout = { left: 240, right: 560, bottom: 180 }

const LAYOUT_KEY = 'texture.layout'

/** 前回の大きさ。無いか読めなければ既定の大きさ */
export function parseLayout(saved: string | null): PaneLayout {
  try {
    const value = JSON.parse(saved ?? 'null')
    const read = (key: keyof PaneLayout) =>
      Number.isFinite(value?.[key]) && value[key] > 0 ? (value[key] as number) : DEFAULT_LAYOUT[key]
    return { left: read('left'), right: read('right'), bottom: read('bottom') }
  } catch {
    return { ...DEFAULT_LAYOUT }
  }
}

export const loadLayout = () => parseLayout(localStorage.getItem(LAYOUT_KEY))
export const saveLayout = (layout: PaneLayout) => localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout))

/** たたんだ下部パネルの高さ（見出しの行だけ） [px] */
export const COLLAPSED_HEIGHT = 30
const COLLAPSED_KEY = 'texture.bottomCollapsed'
export const loadCollapsed = () => localStorage.getItem(COLLAPSED_KEY) === 'true'
export const saveCollapsed = (collapsed: boolean) => localStorage.setItem(COLLAPSED_KEY, String(collapsed))

export const DEFAULT_LIMITS: PaneLimits = {
  minSide: 160,
  minCenter: 320,
  minBottom: 80,
  minMain: 200,
}

function clamp(value: number, min: number, max: number): number {
  // 上限が下限を下回るとき（ウィンドウが小さすぎるとき）は下限を優先する
  return Math.round(Math.max(min, Math.min(value, max)))
}

/**
 * 左右どちらかのペインの幅を、反対側のペインとエディタの最小幅を守れる範囲に収める。
 * @param requested ドラッグで要求された幅
 * @param otherSide 反対側のペインの現在の幅
 * @param containerWidth 3ペイン全体の幅（区切り線を含む）
 */
export function clampSideWidth(
  requested: number,
  otherSide: number,
  containerWidth: number,
  limits: PaneLimits = DEFAULT_LIMITS,
): number {
  const max = containerWidth - otherSide - limits.minCenter - SPLITTER_SIZE * 2
  return clamp(requested, limits.minSide, max)
}

/**
 * 下部パネルの高さを、上段の最小高さを守れる範囲に収める。
 * @param containerHeight ツールバーを除いた作業領域全体の高さ（区切り線を含む）
 */
export function clampBottomHeight(
  requested: number,
  containerHeight: number,
  limits: PaneLimits = DEFAULT_LIMITS,
): number {
  const max = containerHeight - limits.minMain - SPLITTER_SIZE
  return clamp(requested, limits.minBottom, max)
}

/**
 * ウィンドウが縮んだときにレイアウトを収め直す。
 * エディタの幅を確保するため、右ペイン → 左ペインの順に縮める。
 */
export function fitLayout(
  layout: PaneLayout,
  containerWidth: number,
  containerHeight: number,
  limits: PaneLimits = DEFAULT_LIMITS,
): PaneLayout {
  const right = clampSideWidth(layout.right, layout.left, containerWidth, limits)
  const left = clampSideWidth(layout.left, right, containerWidth, limits)
  const bottom = clampBottomHeight(layout.bottom, containerHeight, limits)
  return { left, right, bottom }
}
