// パス文字列の扱い（Windows の \ と POSIX の / の両方に対応する）。

/** エディタで開けるファイルの拡張子（SPEC.md §4.1） */
export const EDITABLE_EXTENSIONS = ['.tex', '.bib', '.sty', '.cls', '.tikz']
/** 拡張子ではなく名前で判定するもの */
export const EDITABLE_NAMES = ['.latexmkrc', 'latexmkrc']

const SEPARATOR = /[\\/]/

function isDriveRoot(path: string): boolean {
  return /^[A-Za-z]:[\\/]?$/.test(path)
}

function trimTrailingSeparators(path: string): string {
  let end = path.length
  while (end > 1 && SEPARATOR.test(path[end - 1]) && !isDriveRoot(path.slice(0, end))) end--
  return path.slice(0, end)
}

/** 末尾の要素（ファイル名・フォルダ名） */
export function basename(path: string): string {
  const trimmed = trimTrailingSeparators(path)
  const parts = trimmed.split(SEPARATOR)
  return parts[parts.length - 1] || trimmed
}

/** 親フォルダのパス。ドライブ直下なら `C:\` を返す */
export function dirname(path: string): string {
  const trimmed = trimTrailingSeparators(path)
  const index = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'))
  if (index < 0) return ''
  const parent = trimmed.slice(0, index)
  return /^[A-Za-z]:$/.test(parent) ? trimmed.slice(0, index + 1) : parent || trimmed.slice(0, 1)
}

/**
 * パスを比較用のキーにする。Windows のパスは大文字小文字を区別せず、区切りを \ に揃える。
 */
export function pathKey(path: string): string {
  const isWindows = /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\')
  return isWindows ? path.replace(/\//g, '\\').toLowerCase() : path
}

export function samePath(a: string, b: string): boolean {
  return pathKey(a) === pathKey(b)
}

/** エディタで開ける種類のファイルか */
export function isEditable(name: string): boolean {
  const lower = name.toLowerCase()
  if (EDITABLE_NAMES.includes(lower)) return true
  return EDITABLE_EXTENSIONS.some((ext) => lower.endsWith(ext))
}

/** `folder` の中なら `folder` からの相対パス、そうでなければそのまま */
export function relativeTo(path: string, folder: string): string {
  const base = trimTrailingSeparators(folder)
  const key = pathKey(path)
  const baseKey = pathKey(base)
  const prefix = baseKey.endsWith('\\') || baseKey.endsWith('/') ? baseKey : baseKey + (key.includes('\\') ? '\\' : '/')
  return key.startsWith(prefix) ? path.slice(prefix.length) : path
}
