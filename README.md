# TeXture

日本語の LaTeX 文書（upLaTeX）を書くための、Windows 用の軽量エディタです。
編集、ビルド、PDF の確認を 1 つの画面で行えます。

## おもな機能

- **ビルド**: `latexmk` で PDF を作ります。保存したときの自動ビルドと、upLaTeX / XeLaTeX / LuaLaTeX の切り替えに対応しています。
- **PDF プレビュー**: ソースと PDF の対応する場所へ、互いに移動できます（SyncTeX）。
- **日本語のエラー表示**: TeX のエラーと警告を、対処のヒントを付けて日本語で示します。押すとその行へ移ります。
- **補完とスニペット**: 命令、環境、ラベル、文献、ファイル名に加え、文書の中で定義した命令や環境も候補に出ます。スニペットは画面で編集できます。
- **数式プレビュー**: 書いている数式を、その場に表示します。自作のマクロも反映します。
- **TikZ の作図補助**: 図だけをすぐに表示し、プレビューの上でクリックやドラッグをして、座標、直線、折れ線、多角形、長方形、円を入力できます。
- **パッケージ検索**: 「定理を色付きの枠で囲みたい」のような日本語や、分類のツリーから、パッケージと文書クラスを探せます。
- **そのほか**: アウトライン、フォルダ全体の検索・置換、ライトとダークのテーマ

## 必要なもの

- Windows 11
- [TeX Live](https://www.tug.org/texlive/)（2025 で確認）。次のコマンドを `PATH` から実行できること:
  `uplatex` `dvipdfmx` `latexmk` `synctex` `dvisvgm` `pbibtex` `mendex` `kpsewhich` `texdoc`

MiKTeX での動作は確認していません。

## インストール

インストーラは 2 種類あり、どちらも画面に沿って進めます。入れる場所は途中で変えられます。

| ファイル | 既定の場所 | 管理者権限 |
|---|---|---|
| `TeXture_<版>_x64-setup.exe`（おすすめ） | `%LOCALAPPDATA%\TeXture` | 不要 |
| `TeXture_<版>_x64_ja-JP.msi` | `C:\Program Files\TeXture` | 必要 |

インストーラには署名が無いため、Windows の警告が出ることがあります。

## 使い方

1. 文書のあるフォルダを開き、左の一覧から `.tex` ファイルを選びます。
2. `Ctrl+S` で保存すると、続けてビルドが始まり、右側に PDF が出ます。
3. `Ctrl+Alt+J` でカーソルの行を PDF に表示し、PDF の上で `Ctrl`+クリックするとソースに戻ります。

すべてのショートカットは `F1`、設定は `Ctrl+,` で開きます。

設定は `%APPDATA%\TeXture\config.toml`、自分のスニペットは `%APPDATA%\TeXture\snippets\` に保存されます。

### 他人の文書を開くときの注意

組み込みのレシピは `-shell-escape` を付けてビルドします。これは、**文書の中から任意のコマンドを実行できる設定**です。
信頼できない文書は、ビルドしないでください。または、設定ファイルでこの引数を外したレシピに置き換えてください。保存したときのビルドは最初から有効になっているので、合わせて設定で切ってください。

## 開発

Node.js 22、Rust（1.94 以降）、Microsoft C++ Build Tools が必要です。

```bash
npm install            # 依存関係を入れる
npm run tauri dev      # 開発モードで起動する
npm run tauri build    # インストーラを作る（src-tauri/target/release/bundle/）
npm run check          # 型を検査する
npm run test           # フロントエンドのテスト
cargo test --manifest-path src-tauri/Cargo.toml   # Rust のテスト
```

Rust のテストの前に、一度 `npm run build` が必要です。
依存するライブラリを変えたら、`npm run licenses` でライセンスの一覧を作り直してください。

### 新しい版を出す

1. `package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml` の版をそろえて上げ、`npm install` と `cargo check --manifest-path src-tauri/Cargo.toml` で lockfile にも反映し、コミットして push します。
2. `git tag v0.1.0`、`git push origin v0.1.0` のように、版と同じ番号のタグを push します。
3. GitHub Actions がインストーラを作り、下書きの Release に添付します。内容を確かめて公開します。

Tauri 2、Rust、Svelte 5、CodeMirror 6、PDF.js、MathJax を使っています。仕様は [SPEC.md](SPEC.md)、これまでの経過と制限は [docs/progress.md](docs/progress.md) にあります。

## ライセンス

[MIT License](LICENSE.md) です。

使用しているライブラリには、それぞれのライセンス（MIT、Apache-2.0、BSD、MPL-2.0 など）が適用されます。一覧と全文は [THIRD_PARTY_LICENSES.txt](src-tauri/licenses/THIRD_PARTY_LICENSES.txt) にあり、インストール先のフォルダにも入ります。パッケージの分類とその説明は [CTAN](https://ctan.org/) の情報をもとにしています。
