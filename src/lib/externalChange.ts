// 開いているファイルがディスク上で変わったときの扱いを決める（SPEC.md §4.1）。

export type ExternalChangeAction =
  /** 何もしない（自分の保存による変更、または内容が同じ） */
  | 'ignore'
  /** 未保存の変更が無いので、そのまま読み込み直す */
  | 'reload'
  /** 未保存の変更があるので、利用者に確認する */
  | 'ask'

export interface ExternalChangeInput {
  /** ディスク上の現在の内容 */
  disk: string
  /** 最後に保存（または読み込み）したときの内容 */
  saved: string
  /** 保存中であれば、書き込もうとしている内容 */
  saving: string | null
  /** エディタに未保存の変更があるか */
  dirty: boolean
}

export function decideExternalChange(input: ExternalChangeInput): ExternalChangeAction {
  if (input.disk === input.saved) return 'ignore'
  // 保存の完了通知より先に監視イベントが届いた場合
  if (input.saving !== null && input.disk === input.saving) return 'ignore'
  return input.dirty ? 'ask' : 'reload'
}
