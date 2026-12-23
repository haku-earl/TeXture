// 数式の描画を Web Worker に頼む。

import type { MathContext, MathResult } from './mathjax'
import type { MathRequest, MathResponse } from './worker'

export type RenderMath = (tex: string, display: boolean, context: MathContext) => Promise<MathResult>

let worker: Worker | null = null
let nextId = 0
const waiting = new Map<number, (result: MathResult) => void>()

function start(): Worker {
  const created = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  created.onmessage = ({ data }: MessageEvent<MathResponse>) => {
    waiting.get(data.id)?.(data.result)
    waiting.delete(data.id)
  }
  created.onerror = (event) => {
    console.error('数式プレビューの処理が止まりました', event.message)
    for (const resolve of waiting.values()) resolve({ kind: 'syntax', message: '描画の処理が止まりました' })
    waiting.clear()
    created.terminate()
    worker = null
  }
  return created
}

/** 最初の数式で待たせないよう、先に読み込んでおく */
export function prepareRenderer() {
  worker ??= start()
}

export const renderInWorker: RenderMath = (tex, display, context) =>
  new Promise((resolve) => {
    worker ??= start()
    const id = nextId++
    waiting.set(id, resolve)
    worker.postMessage({ id, tex, display, context } satisfies MathRequest)
  })
