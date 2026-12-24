// LaTeX の補完（SPEC.md §4.4）。

import {
  acceptCompletion,
  autocompletion,
  closeCompletion,
  type CompletionContext,
  type CompletionResult,
  completionStatus,
  selectedCompletion,
} from '@codemirror/autocomplete'
import { type Extension, Prec } from '@codemirror/state'
import { type EditorView, keymap } from '@codemirror/view'
import {
  citationCompletions,
  commandCompletions,
  environmentCompletions,
  fileCompletions,
  labelCompletions,
  packageCompletions,
  relativeNames,
  snippetCompletions,
} from './candidates'
import { type ArgumentContext, argumentContext, commandStart, inComment, inMath, openEnvironments } from './context'
import type { CompletionProject } from './project'

/** 引数の中で打ち続けている間は、同じ候補を絞り込む */
const NAME = /^[^{},\\\n]*$/
const FILE_NAME = /^[^{}\\\n]*$/

/** TikZ のパスで、座標や node の後に線をつなぐ記号があるか（`(1,0) -- ` など） */
const afterPathOperator = (before: string) => /[)}]\s*(--|\|-|-\||\.\.)\s*$/.test(before)

async function argumentCompletions(
  context: CompletionContext,
  argument: ArgumentContext,
  project: CompletionProject,
): Promise<CompletionResult | null> {
  const { from, kind } = argument
  const { data, base } = project
  switch (kind) {
    case 'begin':
      return { from, options: environmentCompletions(data), validFor: FILE_NAME }
    case 'end': {
      const name = openEnvironments(context.state, from).at(-1)
      return name ? { from, options: fileCompletions([name]), validFor: FILE_NAME } : null
    }
    case 'label':
      return { from, options: labelCompletions(data), validFor: NAME }
    case 'citation':
      return { from, options: citationCompletions(data), validFor: NAME }
    case 'tex':
    case 'bib':
    case 'graphics': {
      if (!base) return null
      const names = relativeNames(await project.files(), kind, base, data.graphicsPaths)
      return { from, options: fileCompletions(names), validFor: FILE_NAME }
    }
    case 'package':
    case 'class': {
      const [installed, files] = await Promise.all([project.installed(), project.files()])
      const local = base ? relativeNames(files, kind, base) : []
      const names = kind === 'package' ? installed.packages : installed.classes
      return { from, options: packageCompletions(names, local), validFor: NAME }
    }
  }
}

/** `path` は編集中のファイル */
export function completionSource(project: CompletionProject, path: string) {
  return (context: CompletionContext): CompletionResult | null | Promise<CompletionResult | null> => {
    const { state, pos } = context
    if (inComment(state, pos)) return null

    const command = commandStart(state, pos)
    if (command !== null) {
      // 打っている途中の命令は除く（`\newcommand{\fo` の `\fo` を候補に出さない）
      const typing = ' '.repeat(pos - command)
      project.sync(path, state.sliceDoc(0, command) + typing + state.sliceDoc(pos))
      return {
        from: command,
        options: commandCompletions(project.data, inMath(state, pos)),
        validFor: /^\\[A-Za-z@]*\*?$/,
      }
    }

    const argument = argumentContext(state, pos)
    if (argument) {
      project.sync(path, state.doc.toString())
      return argumentCompletions(context, argument, project)
    }

    // スニペットは、2 文字以上打った語が prefix の始まりと一致したときだけ出す（文章を書く邪魔をしない）
    const word = context.matchBefore(/[A-Za-z][A-Za-z0-9]*$/)
    if (!word && !context.explicit) return null
    const typed = word?.text ?? ''
    const from = word?.from ?? pos
    if ((typed.length < 2 && !context.explicit) || /[A-Za-z0-9@\\]/.test(state.sliceDoc(from - 1, from))) return null
    const options = snippetCompletions(project.snippets, typed, inMath(state, from))
    if ('cycle'.startsWith(typed) && afterPathOperator(state.sliceDoc(Math.max(0, from - 100), from))) {
      options.unshift({ label: 'cycle', detail: '始点に戻って閉じる', type: 'keyword' })
    }
    return options.length > 0 ? { from, options } : null
  }
}

/** 命令を最後まで打ち終えていて、確定しても何も変わらないときの Enter は、改行にする（`\hline` の後など） */
function newlineIfComplete(view: EditorView): boolean {
  const selected = selectedCompletion(view.state)
  if (completionStatus(view.state) !== 'active' || !selected || selected.apply) return false
  const { head } = view.state.selection.main
  if (view.state.sliceDoc(Math.max(0, head - selected.label.length), head) === selected.label) closeCompletion(view)
  return false
}

export function latexCompletion(project: CompletionProject, path: string): Extension {
  return [
    // Tab でも確定する（VSCode と同じ）。スニペットの次の場所への移動より優先する
    Prec.highest(
      keymap.of([
        { key: 'Enter', run: newlineIfComplete },
        { key: 'Tab', run: acceptCompletion },
      ]),
    ),
    autocompletion({ override: [completionSource(project, path)], icons: false }),
  ]
}
