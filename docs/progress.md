# 進捗

各フェーズの「やったこと／未解決事項／手で確認する手順」を記録する（CLAUDE.md §1, §3）。

---

## P0 雛形 — 2026-12-21 完了

### やったこと
- 開発環境: Rust ツールチェーンが未導入だったため、rustup（winget `Rustlang.Rustup`）で stable-x86_64-pc-windows-msvc（rustc 1.100.1）を導入。
- フロントエンド: `create-vite@9.4.1` の `svelte-ts` テンプレートから設定ファイルだけを取り込み、デモ用アセットは削除。
  - Vite 8.4 / Svelte 5.63 / TypeScript 6.0 / vitest 5.1 / @tauri-apps/api 2.13
  - `vite.config.ts` に Tauri 向け設定（ポート 5173 固定、`src-tauri` を監視対象外）と vitest 設定を追加。
- バックエンド: `tauri init` で `src-tauri/` を生成し、クレート名を `texture`（lib は `texture_lib`）、識別子を `com.texture.editor`、初期ウィンドウを 1400×900（最小 800×500）に変更。Tauri 2.13。
- 画面（SPEC.md §3 の骨組み）:
  - ツールバー（`src/lib/layout/Toolbar.svelte`）: ビルド / レシピ / SyncTeX / TikZパネル。TikZパネル以外は無効表示。
  - 左ペイン（ファイル / アウトライン）・エディタ・右ペイン（PDF / TikZ）・下部パネル（問題 / ビルドログ）。中身は案内文のみ。
  - タブ見出しは3か所で使うため `PaneTabs.svelte` に共通化。
  - 区切り線 `Splitter.svelte`: ドラッグ、またはフォーカスして矢印キーで幅・高さを変更。
  - サイズ計算は純関数 `src/lib/layout/panes.ts` に分離（最小幅の確保、ウィンドウ縮小時は右ペイン → 左ペインの順に縮める）。vitest 11件。
- CI: `.github/workflows/ci.yml`（windows-latest）で `npm run check` → `npm run test` → `npm run build` → `cargo fmt --check` → `cargo test` → `cargo clippy -D warnings`。
- `CLAUDE.md` §2 のコマンド一覧を実際のスクリプト名に更新。

### 手元での確認結果
- `npm run check`: エラー 0・警告 0
- `npm run test`: 11 件成功
- `cargo fmt --check` / `cargo test` / `cargo clippy --all-targets -- -D warnings`: すべて成功（Rust のテストはまだ 0 件）
- `npm run tauri dev`: ウィンドウが開き、空の3ペイン＋ツールバー＋下部パネルが表示されることをスクリーンショットで確認。3本の区切り線のドラッグでサイズが変わることも確認。

### 未解決事項
- **レイアウトの保存**（SPEC.md §3「レイアウトは設定に保存」）は未実装。`config.toml` を読み書きする `config.rs` を作る段階で対応する。現状は起動ごとに既定値に戻る。
- CI は GitHub 上ではまだ一度も動いていない（リモート未設定）。push 後に結果を確認すること。
- アプリアイコンは Tauri の既定のまま。識別子 `com.texture.editor` も仮。インストーラを作る P9 で見直す。
- ライトテーマは P9。現在はダーク固定。
- rustup は利用者の PATH に `%USERPROFILE%\.cargo\bin` を追加するが、導入前から開いていたターミナルには反映されない。新しいターミナルを開くこと。

### 手で確認する手順
1. **新しい**ターミナルを開き、`cargo --version` が表示されることを確認する。
2. `npm install`
3. `npm run tauri dev` を実行する（初回は Rust のコンパイルに数分かかる）。
4. 「TeXture」ウィンドウが開き、次が表示されること:
   - 上部: ツールバー（ビルド ▶ / upLaTeX / SyncTeX → / TikZパネル）
   - 左: 「ファイル」「アウトライン」タブ、中央: 「ファイルが開かれていません」、右: 「PDF」「TikZ」タブ
   - 下部: 「問題」「ビルドログ」タブ
5. 各タブをクリックすると表示が切り替わること。「TikZパネル」ボタンで右ペインが TikZ タブに切り替わること。
6. ペイン間の区切り線をドラッグすると幅・高さが変わること。エディタが 320px 未満にはならないこと。
7. ウィンドウを小さくしても、エディタが潰れず右ペインから縮むこと。
8. `npm run test` と `cargo test --manifest-path src-tauri/Cargo.toml` が成功すること。
