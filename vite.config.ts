/// <reference types="vitest/config" />
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vite'

// https://vite.dev/config/
// Tauri 向けの設定: https://v2.tauri.app/start/frontend/vite/
export default defineConfig({
  plugins: [svelte()],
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
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
})
