// 数式の描画を画面と別のスレッドで行う（長い式でも入力が止まらないようにする）。

import { type MathContext, type MathResult, renderMath } from './mathjax'

export interface MathRequest {
  id: number
  tex: string
  display: boolean
  context: MathContext
}

export interface MathResponse {
  id: number
  result: MathResult
}

self.onmessage = async ({ data }: MessageEvent<MathRequest>) => {
  const result = await renderMath(data.tex, data.display, data.context)
  self.postMessage({ id: data.id, result } satisfies MathResponse)
}
