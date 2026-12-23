// .bib の文献の一覧（\cite の補完に使う）。

import { readGroup, skipSpace } from './mask'

export interface Citation {
  key: string
  /** 「著者 (年) 題名」 */
  detail: string
}

const FIELD = /([A-Za-z][\w-]*)\s*=\s*/g

/** 項目の値: `{...}`、`"..."`、または数字やマクロ名 */
function readValue(body: string, at: number): { text: string; end: number } {
  const group = readGroup(body, at, '{')
  if (group) return group
  if (body[at] === '"') {
    let depth = 0
    for (let i = at + 1; i < body.length; i++) {
      if (body[i] === '{') depth++
      else if (body[i] === '}') depth--
      else if (body[i] === '"' && depth === 0) return { text: body.slice(at + 1, i), end: i + 1 }
    }
    return { text: '', end: body.length }
  }
  const text = /^[^,\s]*/.exec(body.slice(at))![0]
  return { text, end: at + text.length }
}

const plain = (text: string) => text.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim()

/** 「A and B and C」→「A ほか」 */
function shortAuthor(author: string): string {
  const names = plain(author).split(/\s+and\s+/)
  const first = names[0].includes(',') ? names[0].split(',')[0] : names[0]
  return names.length > 1 ? `${first} ほか` : first
}

export function parseBib(text: string): Citation[] {
  const found: Citation[] = []
  const entry = /@([A-Za-z]+)\s*(?=\{)/g
  for (let m = entry.exec(text); m; m = entry.exec(text)) {
    if (/^(string|comment|preamble)$/i.test(m[1])) continue
    const group = readGroup(text, entry.lastIndex, '{')
    // 閉じていない文献でも、キーだけは出す
    const body = group?.text ?? text.slice(entry.lastIndex + 1, entry.lastIndex + 200)
    const key = /^\s*([^\s,{}=]+)\s*(?:,|$)/.exec(body)
    if (!key) continue
    const fields = new Map<string, string>()
    if (group) {
      FIELD.lastIndex = key[0].length
      for (let f = FIELD.exec(body); f; f = FIELD.exec(body)) {
        const value = readValue(body, skipSpace(body, FIELD.lastIndex))
        fields.set(f[1].toLowerCase(), value.text)
        FIELD.lastIndex = value.end
      }
      entry.lastIndex = group.end
    }
    const author = fields.get('author') ?? fields.get('editor') ?? fields.get('organization')
    const year = fields.get('year') ?? fields.get('date')?.slice(0, 4)
    const parts = [author && shortAuthor(author), year && `(${plain(year)})`, plain(fields.get('title') ?? '')]
    found.push({ key: key[1], detail: parts.filter(Boolean).join(' ') })
  }
  return found
}
