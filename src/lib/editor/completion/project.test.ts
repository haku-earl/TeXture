import { CompletionContext } from '@codemirror/autocomplete'
import { EditorState } from '@codemirror/state'
import { expect, it, vi } from 'vitest'
import { completionSource } from './index'
import { CompletionProject } from './project'

const MAIN = 'C:\\文書\\main.tex'
const CHAPTER = 'C:\\文書\\章\\一.tex'
const saved = '\\newcommand{\\old}{x}\n\\section{序}\\label{sec:a}\n'

vi.mock('../../ipc', () => ({
  projectSources: async () => [
    { path: MAIN, text: saved },
    { path: CHAPTER, text: '\\section{一}\\label{sec:b}' },
  ],
  installedPackages: async () => ({ packages: ['amsmath'], classes: [] }),
}))

async function opened(): Promise<CompletionProject> {
  const p = new CompletionProject()
  await p.refresh('C:\\文書', MAIN, { path: MAIN, text: saved }, [])
  return p
}

/** 編集中の main.tex で、`|` の位置の候補の名前 */
async function names(p: CompletionProject, text: string, path = MAIN): Promise<string[]> {
  const pos = text.indexOf('|')
  const state = EditorState.create({ doc: text.replace('|', '') })
  const result = await completionSource(p, path)(new CompletionContext(state, pos, false))
  return result?.options.map((o) => o.label) ?? []
}

it('保存していないラベル・環境・命令も候補に出る。ほかのファイルのものは残る', async () => {
  const p = await opened()
  expect(await names(p, `${saved}\\begin{align}x\\label{eq:new}\\end{align}\\ref{|}`)).toEqual(['sec:a', 'eq:new', 'sec:b'])
  expect(await names(p, `${saved}\\newtheorem{mythm}{定理}\\begin{|}`)).toContain('mythm')
  expect(await names(p, `${saved}\\newcommand{\\fresh}{x}\\fr|`)).toContain('\\fresh')
})

it('消した・名前を変えたラベルは、保存前でも候補から消える', async () => {
  const p = await opened()
  expect(await names(p, '\\section{序}\\label{sec:c}\\ref{|}')).toEqual(['sec:c', 'sec:b'])
})

it('打っている途中の命令は候補に出さない', async () => {
  const p = await opened()
  const found = await names(p, `${saved}\\newcommand{\\fres|}{x}`)
  expect(found).not.toContain('\\fres')
  expect(found).toContain('\\old')
})

it('パスの大文字・小文字が違っても同じファイルとして扱う', async () => {
  const p = await opened()
  expect(await names(p, '\\label{x}\\ref{|}', 'c:\\文書\\MAIN.tex')).toEqual(['x', 'sec:b'])
})

it('文書全体を読む前と、フォルダを閉じた後は何もしない', async () => {
  const p = new CompletionProject()
  expect(await names(p, '\\label{x}\\ref{|}')).toEqual([])
  const q = await opened()
  q.clear()
  expect(await names(q, '\\label{x}\\ref{|}')).toEqual([])
})
