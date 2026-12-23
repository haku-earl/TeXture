/// <reference types="vitest/config" />
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig, type Plugin } from 'vite'

/**
 * PDF.js が実行時に読むファイル（和文フォントの CMap・標準フォント・wasm・ICC）を /pdfjs/ に置く。
 * 開発中は node_modules から配り、ビルドでは dist/pdfjs/ に写す
 */
function pdfjsResources(): Plugin {
  const base = fileURLToPath(new URL('./node_modules/pdfjs-dist/', import.meta.url))
  const dirs = ['cmaps', 'standard_fonts', 'wasm', 'iccs']
  return {
    name: 'texture-pdfjs-resources',
    configureServer(server) {
      server.middlewares.use('/pdfjs/', (req, res, next) => {
        const [dir, file, ...rest] = decodeURIComponent((req.url ?? '').split('?')[0])
          .replace(/^\//, '')
          .split('/')
        if (!dirs.includes(dir) || !file || rest.length > 0 || file.startsWith('.')) return next()
        try {
          const body = readFileSync(join(base, dir, file))
          if (file.endsWith('.wasm')) res.setHeader('Content-Type', 'application/wasm')
          res.end(body)
        } catch {
          next()
        }
      })
    },
    generateBundle() {
      for (const dir of dirs) {
        for (const file of readdirSync(join(base, dir))) {
          this.emitFile({
            type: 'asset',
            fileName: `pdfjs/${dir}/${file}`,
            source: readFileSync(join(base, dir, file)),
          })
        }
      }
    },
  }
}

/** MathJax の配布物はソースマップの元のファイルを含まないので、開発中に 1 ファイルずつ出る警告を防ぐ */
function mathjaxWithoutSourcemaps(): Plugin {
  return {
    name: 'texture-mathjax-sourcemaps',
    apply: 'serve',
    load(id) {
      const file = id.split('?')[0]
      if (file.includes('/node_modules/@mathjax/') && file.endsWith('.js')) {
        return { code: readFileSync(file, 'utf-8').replace(/\/\/# sourceMappingURL=.*\s*$/, ''), map: null }
      }
    },
  }
}

// https://vite.dev/config/
// Tauri 向けの設定: https://v2.tauri.app/start/frontend/vite/
export default defineConfig({
  plugins: [svelte(), pdfjsResources(), mathjaxWithoutSourcemaps()],
  // Rust 側のエラー表示を Vite が消さないようにする
  clearScreen: false,
  server: {
    // tauri.conf.json の devUrl と一致させる。使用中なら別ポートに逃げずに失敗させる
    port: 5173,
    strictPort: true,
    watch: {
      // Rust 側の変更で Vite が再読込しないようにする
      ignored: ['**/src-tauri/**'],
    },
  },
  // 後から読む字形のファイルが同じ実体に登録されるように、開発中もまとめない（mhchemparser は CommonJS なので変換が要る）
  optimizeDeps: {
    exclude: ['@mathjax/src', '@mathjax/mathjax-newcm-font'],
    include: ['@mathjax/src > mhchemparser'],
  },
  worker: { format: 'es' },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: {
    // デスクトップアプリでローカルから読み込むので、PDF.js・CodeMirror を含む大きなチャンクでも問題ない
    chunkSizeWarningLimit: 2000,
  },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
})
