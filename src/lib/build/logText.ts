// ビルドログの表示用の小さな処理。本格的なログ解析は P4（Rust 側）で行う。

import type { BuildFinished } from '../ipc'

export type LineKind = 'error' | 'warning' | 'normal'

/** `-file-line-error` 形式（`./main.tex:12: ...`、`c:/texlive/.../x.sty:3: ...`） */
const FILE_LINE_ERROR = /^(?:[A-Za-z]:)?[^:]*:\d+: /
const ERROR = /^! |^Latexmk: Errors|^dvipdfmx:fatal|^Latexmk: .*(?:failed|Failure)/
const WARNING = /Warning:|^(?:Overfull|Underfull) \\[hv]box|^dvipdfmx:warning/

/** ログの 1 行を色分けのために分類する */
export function classifyLine(text: string): LineKind {
  if (ERROR.test(text) || FILE_LINE_ERROR.test(text)) return 'error'
  if (WARNING.test(text)) return 'warning'
  return 'normal'
}

export function formatDuration(ms: number): string {
  return `${(ms / 1000).toFixed(1)} 秒`
}

/** ビルド結果の 1 行の説明 */
export function finishedSummary(f: BuildFinished): string {
  const time = formatDuration(f.durationMs)
  switch (f.status) {
    case 'success':
      return `✔ ビルドが完了しました（${time}）`
    case 'failure': {
      const code = f.exitCode === null ? '' : `終了コード ${f.exitCode}、`
      const pdf = f.pdfUpdated ? '。PDF は更新されています' : ''
      return `✖ エラーで終了しました（${code}${time}）${pdf}`
    }
    case 'cancelled':
      return '■ ビルドを中止しました'
    case 'error':
      return `✖ ${f.message ?? 'ビルドを始められませんでした'}`
  }
}
