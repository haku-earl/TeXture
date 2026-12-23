# CLAUDE.md

このリポジトリは独自TeXエディタ **TeXture**の実装です。
**作業を始める前に必ず `SPEC.md` を読むこと。** 仕様（何を作るか）は `SPEC.md`、本書は作業の進め方を定める。
仕様と本書が矛盾する場合は、作業を止めて利用者に確認する。

---

## 1. 作業ルール

- **フェーズ順に実装する**（本書 §3）。各フェーズの受け入れ条件を満たしてから次へ進むこと。
- フェーズ完了ごとに `git commit` し、`docs/progress.md` に「やったこと／未解決事項」を追記する。
- `SPEC.md` の技術選定から外れる場合（ライブラリ変更など）は、**実装前に理由を示して確認を取る**。
- ライブラリは各時点の最新安定版を使い、バージョンは lockfile で固定する。
- 過剰な抽象化をしない。まず動くものを作り、重複が3回出たら共通化する。
- Rust 側のロジック（ログ解析・SyncTeX 出力解析・座標変換）には必ずユニットテストを書く。
- UI 文言は日本語。コード内コメントは日本語でよい。
- 仕様の変更が必要になったら、コードより先に `SPEC.md` を更新し、その差分を利用者に示して承認を得る。

## 2. よく使うコマンド

```bash
npm install              # 依存関係のインストール
npm run tauri dev        # 開発モードで起動（Vite :5173 + Rust）
npm run tauri build      # インストーラのビルド
npm run check            # 型チェック (svelte-check + tsc)
npm run test             # フロントエンドのテスト (vitest run)。監視モードは npm run test:watch
cargo test --manifest-path src-tauri/Cargo.toml   # Rust のテスト
cargo test --manifest-path src-tauri/Cargo.toml -- --ignored   # TeX Live で実際にビルドする結合テスト（CI では実行しない）
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo fmt --manifest-path src-tauri/Cargo.toml    # Rust の整形（CI は --check で検査）
```
CI（`.github/workflows/ci.yml`、windows-latest）は上の check / test / fmt / clippy を実行する。
`tauri::generate_context!` が `dist/` を参照するため、Rust 側のビルド前に `npm run build` が一度必要。

前提ツール（PATH 上にあること）: `uplatex` `dvipdfmx` `latexmk` `synctex` `dvisvgm` `pbibtex` `mendex` `kpsewhich` `texdoc`

## 3. 実装フェーズと受け入れ条件

| フェーズ | 内容 | 受け入れ条件 |
|---|---|---|
| **P0** 雛形 | Tauri 2 + Svelte 5 + Vite の初期化、3ペインレイアウト、CI（`cargo test` と `vitest`） | `npm run tauri dev` で空の3ペインが表示される |
| **P1** 編集 | フォルダを開く、ファイルツリー、CodeMirror で編集・保存、stex ハイライト、外部変更検知 | 日本語（IME）入力が問題なく行え、保存・再読込が正しく動く |
| **P2** ビルド | レシピ実行、ログのストリーミング表示、ルートファイル解決、保存時ビルド、キャンセル | 利用者の既存文書（jsarticle + uplatex + out/）が VSCode と同じ PDF にビルドされる |
| **P3** PDF + SyncTeX | PDF.js 表示、再読込時の位置保持、順方向・逆方向検索 | 日本語パスを含むマルチファイル文書で、双方向ジャンプが行単位で正しく動く |
| **P4** ログ解析・日本語化 | Rust のログパーサ、辞書、問題パネル、エディタ波線 | SPEC.md §4.6 の最低限リストのエラーをすべて日本語で表示し、クリックで該当行へ飛ぶ |
| **P5** 補完・スニペット | 静的DB、文書内定義の抽出、ラベル・引用・ファイル補完、スニペット | 自作 tcolorbox 環境が `\begin{` で候補に出る。`\ref{` で全ラベルが出る |
| **P6** 数式プレビュー | MathJax 組み込み、数式範囲検出、マクロ登録 | プリアンブルの自作マクロを含む align 環境が正しくプレビューされる |
| **P7** TikZ補助 | ライブプレビュー、グリッド、座標ピック、座標ハイライト、製図スニペット | プレビュー上のクリックで挿入した座標が、再コンパイル後に同じ位置に描かれる |
| **P8** パッケージ検索 | tlpdb 解析、tantivy インデックス、埋め込みモデルによる意味検索、CTAN API 取得とキャッシュ、検索パネル、カテゴリツリー・お気に入り・自分用フォルダ | オフライン状態で「定理を色付きの枠で囲みたい」と入力すると上位5件に `tcolorbox` が出る。「今の文書から探す」で代替パッケージが表示される。キーワードを入力せずにツリーをたどって「枠・ボックス・装飾」から `tcolorbox` にたどり着ける |
| **P9** 仕上げ | アウトライン、検索置換、設定画面、テーマ、インストーラ（MSI / NSIS） | 1週間 VSCode を使わずにレポート1本を書き上げられる |

フェーズと `SPEC.md` の対応: P1→§4.1・§4.8 / P2→§4.2 / P3→§4.3 / P4→§4.6 / P5→§4.4 / P6→§4.5 / P7→§4.7 / P8→§4.9 / P9→§4.8・§4.10

各フェーズ完了時に、利用者が手で確認する手順を `docs/progress.md` に書くこと。

## 4. リポジトリ構成

```
texture/
├─ CLAUDE.md                 # 本書（作業ルール）
├─ SPEC.md                   # 仕様書
├─ docs/progress.md          # フェーズごとの進捗
├─ src/                      # フロントエンド (Svelte + TS)
│  ├─ lib/editor/            # CodeMirror 拡張群
│  │  ├─ language.ts         # 構文ハイライト
│  │  ├─ completion/         # 補完・スニペット
│  │  ├─ mathPreview.ts      # 数式インラインプレビュー
│  │  ├─ diagnostics.ts      # エラー波線 (@codemirror/lint)
│  │  └─ tikzDetect.ts       # カーソル位置の tikzpicture 検出
│  ├─ lib/math/              # MathJax の描画（Web Worker）
│  ├─ lib/pdf/               # PDF.js ビューア・SyncTeX ハイライト
│  ├─ lib/tikz/              # TikZ パネル UI・座標ピック
│  ├─ lib/ipc.ts             # Tauri コマンド呼び出しの型付きラッパ
│  └─ App.svelte
├─ src-tauri/
│  ├─ src/
│  │  ├─ main.rs
│  │  ├─ commands/           # Tauri コマンド（fs, build, synctex, tikz）
│  │  ├─ build/              # latexmk 実行・ストリーミング
│  │  ├─ log_parser/         # TeXログ解析 + 日本語化辞書
│  │  ├─ synctex.rs          # synctex CLI ラッパ + 出力パーサ
│  │  ├─ tikz.rs             # standalone コンパイル・SVG化
│  │  ├─ project.rs          # ルートファイル解決・ファイル監視
│  │  └─ config.rs
│  └─ resources/
│     ├─ errors_ja.toml      # エラー日本語化辞書
│     └─ commands.json       # 補完用コマンドDB
└─ tests/fixtures/           # テスト用 .tex / .log / synctex 出力
```

## 5. テスト方針

- **Rust**: ログパーサ（fixtures のログ → 期待JSON のスナップショット、`insta` crate）、synctex 出力パーサ、座標変換、ルートファイル解決。
- **フロント**: `vitest` で数式範囲検出、`tikzpicture` 範囲検出、マクロ抽出、補完候補生成。
- **結合**: `tests/fixtures/docs/` に以下の文書を用意し、実際に TeX Live でビルドして確認する。
  - `basic-jsarticle/`（単一ファイル、数式・図・表）
  - `multi-file/`（`\input` 分割、`% !TEX root`、日本語ファイル名）
  - `tcolorbox-env/`（自作環境定義を含む）
  - `tikz-drawing/`（製図風の tikzpicture）
  - `errors/`（意図的にエラーを含む文書群）

## 6. 既知の難所と方針

| 難所 | 方針 |
|---|---|
| TeXログの曖昧さ（ファイル境界が括弧で表現される） | `-file-line-error` を前提にし、括弧追跡は補助扱い。解析不能な部分は原文表示にフォールバック |
| Windows のパス・文字コード | すべて UTF-8 で扱い、`synctex` に渡すパスは正規化する。日本語パスを fixtures に必ず含める |
| 大きな文書での補完・プレビュー性能 | 文書全体の定義の抽出は保存時とファイル切替時のみ、差分更新。編集中のファイルだけは、候補を出すたびに今の内容を読み直す（未保存でも反映）。MathJax は Web Worker 化を検討 |
| パッケージ検索の初回インデックス作成時間 | バックグラウンドで実行し進捗を表示。完了まではキーワード検索のみで動作させる |
| `texlive.tlpdb` の場所 | `kpsewhich -var-value=SELFAUTOPARENT` から `tlpkg/texlive.tlpdb` を求める。MiKTeX 環境では CTAN API のみで動作させる |
| TikZ プレビューの速度 | 一時ディレクトリを使い回し、プリアンブル部分を `mylatexformat` でフォーマット化（プリコンパイル）して高速化する案を P7 後半で検討 |
| `.latexmkrc` との競合 | 存在すれば尊重し、アプリ側の引数を最小限にする |
