// Tauri コマンド呼び出しの型付きラッパ。Rust 側は src-tauri/src/commands/ にある。

import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'

export type Eol = 'lf' | 'crlf'

/** 正規化済み（BOM なし・改行 LF）のテキストと、保存時に戻すための書式 */
export interface TextFile {
  text: string
  eol: Eol
  bom: boolean
}

export interface DirEntry {
  name: string
  path: string
  isDir: boolean
}

export type ChangeKind = 'create' | 'modify' | 'remove' | 'rename' | 'other'

export interface FsChange {
  kind: ChangeKind
  paths: string[]
}

export function readDir(path: string): Promise<DirEntry[]> {
  return invoke('read_dir', { path })
}

export function readTextFile(path: string): Promise<TextFile> {
  return invoke('read_text_file', { path })
}

export function writeTextFile(path: string, text: string, eol: Eol, bom: boolean): Promise<void> {
  return invoke('write_text_file', { path, text, eol, bom })
}

/** フォルダ以下の監視を始める。前に開いていたフォルダの監視は止まる */
export function watchFolder(path: string): Promise<void> {
  return invoke('watch_folder', { path })
}

export function onFsChange(handler: (change: FsChange) => void): Promise<UnlistenFn> {
  return listen<FsChange>('fs-change', (event) => handler(event.payload))
}
