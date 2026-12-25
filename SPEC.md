# TeXture 仕様書 (SPEC.md)

> 独自TeXエディタ **TeXture**の仕様書。「何を作るか」を定義する。
> 「どう作業するか」（作業ルール・フェーズ・テスト方針）は `CLAUDE.md` を参照。

---

## 1. 目的と前提

### 目的
普段使いの **VSCode + LaTeX Workshop を置き換える** 日本語LaTeX専用エディタを作る。汎用エディタではなく「upLaTeX 文書を書いてPDFを確認する」作業に特化し、軽く速いことを優先する。

### 利用者の環境（初期ターゲット）
| 項目 | 内容 |
|---|---|
| OS | Windows 11（将来 macOS / Linux も視野、ただし初期は Windows のみで検証） |
| TeX | TeX Live（`uplatex`, `dvipdfmx`, `latexmk`, `synctex`, `dvisvgm`, `pbibtex`, `mendex` がPATH上にある前提） |
| 既存ビルド | `latexmk` 経由で `uplatex → dvipdfmx`、`pbibtex`・`mendex` 使用（`.latexmkrc` は使わず、VSCode の設定から `-e` で指定）。中間ファイル（`.aux` `.log` など）は `out/`、PDF・DVI・SyncTeX は `<文書名>_pdf/` |
| 文書クラス | `jsarticle` / `jsbook` / `jarticle` が中心。XeLaTeX を使う文書もある |
| よく使うパッケージ | `tcolorbox`（自作環境 notice / proof / example / training）、`tikz`（`arrows.meta`、一点鎖線などの製図）、`hyperref` |

### 非目標（作らないもの）
- 独自TeXエンジンや独自PDFレンダラ
- 共同編集・クラウド同期
- 汎用プログラミング言語のサポート
- WYSIWYG 編集

## 2. 技術選定

| 層 | 採用技術 | 理由 |
|---|---|---|
| アプリ基盤 | **Tauri 2** | Electron より大幅に軽量。Rust 側でプロセス起動・ファイル監視を安全に扱える |
| バックエンド | **Rust** | `latexmk`・`synctex`・`dvisvgm` の起動、ログ解析、ファイル監視（`notify` crate） |
| フロントエンド | **TypeScript + Vite + Svelte 5** | 軽量で状態管理が簡単 |
| エディタ部品 | **CodeMirror 6** | 拡張性が高く、IME（日本語入力）の扱いが安定。補完・lint・ツールチップ・装飾の仕組みが揃っている |
| LaTeX構文 | 初期は `@codemirror/legacy-modes` の `stex`。必要になれば Lezer 文法へ移行 | まず動かすことを優先 |
| PDF表示 | **PDF.js**（`pdfjs-dist`） | ページ単位描画・テキスト層・座標取得ができ、SyncTeX のハイライトに必要 |
| 数式プレビュー | **MathJax 4（SVG出力）** | KaTeX より対応コマンドが広く、プリアンブルのマクロを登録しやすい |
| TikZプレビュー | 実TeXで `standalone` コンパイル → `dvisvgm` で SVG 化 | TikZ は実エンジンでないと正確に描けないため |
| 設定ファイル | TOML（`%APPDATA%/TeXture/config.toml`） | 手で編集しやすい |

## 3. 画面構成

```
┌───────────────────────────────────────────────────────────┐
│ ツールバー: [ビルド▶] [レシピ▼] [SyncTeX→] [TikZパネル] ...  │
├──────────┬──────────────────────────┬─────────────────────┤
│ファイル  │ エディタ (CodeMirror 6)     │ PDFビューア (PDF.js)│
│ツリー    │  - 数式インラインプレビュー  │  or                 │
│/アウトラ │  - 補完ポップアップ          │ TikZプレビュー       │
│イン      │  - エラー波線               │ (タブ切替)          │
├──────────┴──────────────────────────┴─────────────────────┤
│ 問題パネル（日本語エラー一覧） / ビルドログ（生ログ）         │
└───────────────────────────────────────────────────────────┘
```

- 左ペイン: ファイルツリーとアウトライン（`\section` 等の見出し、`\label`）をタブ切替。
- 各ペインはドラッグで幅変更可能。レイアウトは設定に保存。
- 下部の問題パネル・ビルドログは、見出しの行だけを残して折りたためる（見出しの右端のボタン、または `Ctrl+J`）。
  - たたんだままでも見出しに問題の件数を出す。ビルドに失敗しても勝手には開かない。見出しか、ツールバーの状態の表示を押すと開く。
  - たたんだかどうかは次の起動まで覚える。

## 4. 機能仕様

### 4.1 ファイル・プロジェクト管理
- フォルダを開く → ツリー表示。`.tex` `.bib` `.sty` `.cls` `.tikz` `.latexmkrc` を編集可能。
- **ルートファイル解決**（マルチファイル文書対応）。優先順位:
  1. 開いているファイル先頭のマジックコメント `% !TEX root = main.tex`
  2. `\documentclass` を含むファイルならそれ自身
  3. フォルダ内で `\documentclass` を含むファイルが1つだけならそれ
  4. それ以外はユーザーに選ばせ、フォルダ単位で記憶
- 外部での変更を `notify` で検知し、未保存の変更がなければ自動再読込、あれば確認ダイアログ。
- 自動保存（既定 OFF、設定で有効化）。

### 4.2 ビルド
- 既定レシピ（設定で変更可能。ルートファイルのフォルダで実行する）:
  ```
  latexmk -f -pdfdvi -e "$latex='uplatex'" -e "$dvipdf='dvipdfmx %O -o %D %S'"
          -e "$bibtex='pbibtex %O %S'" -e "$makeindex='mendex %O -o %D %S'"
          -shell-escape -synctex=1 -interaction=nonstopmode -file-line-error
          [-emulate-aux-dir -auxdir=<中間ファイルの出力先>] [-outdir=<出力先>] <root>.tex
  ```
  - latexmk の既定は `latex`（pdfTeX）・`dvipdf`・`bibtex`・`makeindex` なので、`-e` で upLaTeX 系を指定する（指定しないと jsarticle はビルドできない）。
  - `-f` はエラーがあっても PDF まで作る（VSCode の設定と同じ）。
  - `-shell-escape` を付ける（VSCode の設定と同じ。文書から外部コマンドを実行できるので、他人の文書をビルドするときは注意）。
  - 出力先は設定 `outdir`（PDF・DVI・SyncTeX）と `auxdir`（`.aux` `.log` などの中間ファイル）で自分で決める。**未設定ならルートファイルと同じフォルダ**（latexmk の既定）。
    未設定の項目に対応する引数（`-outdir=` など）は付けない。VSCode と同じ配置にするには `outdir = "%DOCFILE%_pdf"`、`auxdir = "out"`。
  - プロジェクトに `.latexmkrc` があれば **それを優先**し、上記の `-f -pdfdvi -e ... -auxdir -outdir` を付けず `-synctex=1 -interaction=nonstopmode -file-line-error` だけを付ける（設定 `latexmkrc_command` で変更可）。latexmk はこれらを rc の `$latex` 等の `%O` の位置に挿入するので、rc でエンジンを定義していても有効。出力先は `latexmk -dir-report-only` で問い合わせる。
- レシピは複数登録可能（例: upLaTeX / XeLaTeX / LuaLaTeX）。マジックコメント `% !TEX program = xelatex` で切替。
- 保存時ビルド（既定 ON）、`Ctrl+Alt+B` で手動ビルド、実行中ビルドは新しいビルド要求で**キャンセルして再実行**。
- stdout/stderr を Tauri イベントでフロントへ逐次送信し、ビルドログペインに表示。
- 完了後: ログ解析（§4.6）→ PDF 再読込（§4.3）。

### 4.3 PDFプレビュー + SyncTeX
- 出力先（既定はルートファイルと同じフォルダ）の `<root>.pdf` を PDF.js で表示。再ビルド後は**スクロール位置とズームを保持**して再読込。
- **順方向検索**（ソース → PDF）: `Ctrl+Alt+J` または設定で「カーソル移動に追従」。
  - `synctex view -i <line>:<col>:<file> -o <pdf> -d <出力先>` を実行し、出力の `Page:` `x:` `y:` `h:` `v:` `W:` `H:` を解析。
  - 該当位置へスクロールし、矩形を半透明でハイライト（1.5秒でフェードアウト）。
- **スクロールに追従**（エディタ → PDF）: 設定で有効にすると、エディタのスクロールに合わせて PDF もスクロールする（既定は無効）。
  - エディタの表示領域の上から 1/3 にある行を、PDF でも上から 1/3 の高さに表示する。位置は順方向検索と同じ方法で求め、スクロール中の `synctex` の呼び出しは間引く。
  - ハイライトは出さない。PDF に対応する位置が無い行（プリアンブルなど）では PDF を動かさない。逆方向検索でエディタが移動した直後も動かさない。
  - PDF をスクロールしてもエディタは動かさない（一方向のみ）。
- **逆方向検索**（PDF → ソース）: PDF 上で `Ctrl+クリック`。
  - クリック座標を PDF 座標（pt、左上原点）へ変換し `synctex edit -o <page>:<x>:<y>:<pdf> -d <出力先>` を実行、`Input:` `Line:` を解析してエディタでジャンプ。
- 座標変換（PDF.js ビューポート座標 ↔ synctex 座標）は純関数として切り出し、ユニットテストを書く。
- 注意: `-outdir` 使用時の `.synctex.gz` の場所、Windows のパス区切り、日本語を含むパスで動作することを fixtures で確認する。

### 4.4 補完・スニペット
CodeMirror の `@codemirror/autocomplete` で実装。

| 種類 | トリガ | 内容 |
|---|---|---|
| コマンド | `\` の後 | `commands.json` の静的DB + 文書内で定義されたもの |
| 環境 | `\begin{` の後 | 静的DB + 文書内定義。確定時に `\end{...}` を自動挿入しカーソルを中へ |
| ラベル参照 | `\ref{` `\eqref{` `\cref{` `\autoref{` `\pageref{` の後 | プロジェクト全体の `\label{}` を走査。候補に周辺テキスト（見出しや数式の一部）を表示 |
| 引用 | `\cite{` の後 | `.bib` のキー + `\bibitem` |
| ファイル | `\input{` `\include{` `\includegraphics{` の後 | 相対パス候補 |
| `cycle` | TikZ のパスの `--` などの後 | `(0,0) -- (1,0) -- cy` で `cycle` を出す |
| パッケージ | `\usepackage{` の後 | TeX Live の `ls-R` から `.sty` 名を取得（初回のみ走査しキャッシュ） |

- **文書内定義の動的抽出**（ルートから `\input` を辿った全ファイル）:
  - `\newcommand` `\renewcommand` `\DeclareMathOperator` `\def`
  - `\newenvironment` `\newtcolorbox` `\newtcbtheorem` `\DeclareTColorBox` `\newtheorem`
  - → 利用者の自作 tcolorbox 環境（notice / proof / example / training など）が自動で補完候補に出ること。
- **スニペット**: ユーザー定義可能（`%APPDATA%/TeXture/snippets/*.toml`）。CodeMirror の snippet 構文（`${1:placeholder}`）を使う。初期同梱:
  - `fig`（figure + includegraphics + caption + label）、`tab`（table + tabular）、`eq` / `ali`（equation / align）、`enum` / `item`、`frac` / `sum` / `int` などの数式系
  - `tikz`（tikzpicture 雛形）、製図向けの一点鎖線スタイル定義、`arrows.meta` 矢印付き寸法線
- **スニペットの確認と編集**: 設定画面の「スニペット」から専用の画面を開く。
  - 同梱のものと自分のものを一覧に出し、「同梱」「同梱を変更」「自分用」の別を示す。`prefix`・説明・本文で絞り込める。
  - 選ぶと、`prefix`・説明・「数式の中だけで使う」・本文を見て、編集できる。新しいものを作ることと、複製もできる。
  - 同梱のものを編集すると、同じ `prefix` のものを自分のファイルに書いて置き換える。「同梱のものに戻す」でその変更を消せる。同梱のもの自体は消せない。
  - 自分用のものは削除できる（確認してから消す）。
  - 保存先は、すでに自分のファイルにあるものはそのファイル、新しいものは `my-snippets.toml`。ファイルのコメントやほかのスニペットは残す。書き方に誤りのあるファイルは書き換えず、その旨を示す。
  - 保存する前に、`prefix` が英数字だけか、ほかと重ならないか、本文が空でないかを確かめる。保存すると、すぐに補完の候補に反映する。
- 補完候補の絞り込みはあいまい一致（`@codemirror/autocomplete` 標準でよい）。

### 4.5 数式インラインプレビュー
- カーソルが数式内にあるとき、その数式を MathJax（SVG）で描画し、**数式の直下にツールチップ表示**する。
- 対象: `$...$`、`\(...\)`、`\[...\]`、`$$...$$`、`equation` `align` `gather` `multline` 環境（`*` 付き含む）。
- プリアンブルの `\newcommand` / `\DeclareMathOperator` を MathJax の `macros` に登録して再現する（引数付きマクロ対応）。
- 入力中は 150ms のデバウンスで再描画。
- MathJax が描けないコマンドを含む場合は「プレビュー不可: \xxx」と表示し、エラーにはしない。
- 設定でON/OFF、表示位置（ツールチップ / 行末インライン）を切替可能。

### 4.6 エラー表示の日本語化
#### ログ解析（Rust）
- `-file-line-error` 形式の `ファイル:行: メッセージ` を主に解析。
- 加えて以下を検出:
  - `! ...` で始まるエラーと、続く `l.<行番号>` 行
  - `LaTeX Warning: ...` / `Package xxx Warning: ...`（複数行にまたがるものを連結）
  - `Overfull \hbox` / `Underfull \hbox`（`at lines a--b` を取得）
  - 未定義参照・引用（`Reference ... undefined`、`Citation ... undefined`）
  - `latexmk` 自体のエラー、`dvipdfmx` のエラー・警告
- ログは79文字で折り返されるため、**折り返し行の連結処理**を実装する。
- `tests/fixtures/logs/` に実際のログ（正常・各種エラー）を置き、解析結果をスナップショットテストする。

#### 日本語化辞書（`errors_ja.toml`）
正規表現 → 日本語メッセージ + 対処のヒント。例:

```toml
[[rule]]
pattern = '^Undefined control sequence'
title   = "未定義のコマンドです"
hint    = "コマンド名の綴り、または必要なパッケージ(\\usepackage)が読み込まれているか確認してください。"
show_token = true   # l.行 の末尾トークンを「問題のコマンド」として表示

[[rule]]
pattern = '^Missing \$ inserted'
title   = "数式モードの外で数式用の記号が使われています"
hint    = "_ や ^ や \\alpha などは $...$ の中で使ってください。$ の閉じ忘れも確認してください。"

[[rule]]
pattern = "^Environment (.+) undefined"
title   = "環境「$1」が定義されていません"
hint    = "環境名の綴りや、定義しているパッケージ・\\newtcolorbox 等の記述を確認してください。"
```

最低限カバーするもの: Undefined control sequence / Missing $ inserted / Missing } inserted / Extra } / Extra alignment tab / Misplaced alignment tab / File not found / Environment undefined / \begin と \end の不一致 / Paragraph ended before ... / Too many }'s / Emergency stop / Unicode・和文フォント関連 / Reference・Citation undefined / Overfull・Underfull / Label multiply defined / Font shape undefined。

#### 表示
- 問題パネル: 種別アイコン・日本語タイトル・ファイル:行・ヒント・「原文を表示」トグル。クリックで該当行へ。
- エディタ: `@codemirror/lint` で波線 + ホバーで日本語説明。
- 辞書に無いエラーは原文のまま表示（未翻訳として件数をログに残し、辞書の追加候補にする）。

### 4.7 TikZ作図補助
TikZ パネル（PDFビューアとタブ切替）で以下を提供する。

1. **ライブプレビュー**
   - カーソルが `tikzpicture` 環境内にあるとき、その環境だけを抜き出して一時ディレクトリでコンパイルし表示する。
   - 一時ファイルの構成:
     ```latex
     \documentclass[uplatex,border=2pt,class=jsarticle]{standalone}  % 文書に合わせる。出力先は dvipdfmx ではなく dvisvgm 用にする
     <元文書のプリアンブルから \usepackage{tikz}・\usetikzlibrary・\tikzset・関連する \newcommand を抽出>
     \begin{document}
     <tikzpicture 環境>
     \end{document}
     ```
   - プリアンブル抽出がうまくいかない場合に備え、設定で「プレビュー用プリアンブル」を手動指定できるようにする。
   - `uplatex` → `dvisvgm --no-fonts`（または `--font-format=woff2`）で SVG 化して表示。編集停止後 500ms でデバウンス、実行中ジョブはキャンセル。
   - コンパイルエラー時は直前の成功画像を薄く表示し、日本語エラー（§4.6 の辞書を流用）を重ねて出す。
2. **グリッドと座標ピック**
   - グリッド表示トグル（1cm / 0.5cm / 1mm）。
   - プレビュー上をクリックすると TikZ 座標 `(x,y)`（cm、設定の刻みにスナップ）をカーソル位置に挿入。
   - 座標変換の実装: プレビュー用に環境末尾へバウンディングボックス出力コードを差し込み、ログへ書き出す。
     ```latex
     \pgftransformreset   % scale などの影響を受けないようにする（グループの中で行う）
     \pgfpointanchor{current bounding box}{south west}
     \typeout{TEXTURE-BBOX-SW:\the\pgf@x,\the\pgf@y}
     \pgfpointanchor{current bounding box}{north east}
     \typeout{TEXTURE-BBOX-NE:\the\pgf@x,\the\pgf@y}
     ```
     （`\makeatletter` が必要。`border` 分のオフセットも考慮する）
     SVG の viewBox とバウンディングボックスを対応させて線形変換する。この変換は純関数としてテストを書く。
   - `scale`・`rotate`・`shift` などのある図でも正しい座標になるよう、図と各 `scope` の座標系（(0,0) (1,0) (0,1) の位置）も書き出して使う。
3. **座標のハイライト**
   - エディタで `(x,y)` 形式の座標にカーソルを置くと、プレビュー上の該当点にマーカーを表示する。
4. **作図スニペット**
   - 製図向け: 中心線（一点鎖線）、隠れ線（破線）、寸法線（`arrows.meta` の両矢印＋寸法値）、円弧、`\foreach` による繰り返し、`angle` / `angle'` を用いた角度記入。
5. **縮尺の調節**（座標を実寸で書き、紙面に収まる大きさにする）
   - パネルに `scale` の入力欄と −／＋ ボタンを置く。変えると、ソースの `\begin{tikzpicture}[...]` の `scale` を書き換える（無ければ書き足す。ほかのオプションは変えない）。座標・文字の大きさ・線の太さは変わらない。`Ctrl+Z` で戻せる。
   - 実寸の単位（1 = 1mm / 1cm）を選ぶと、縮尺を「1:2」のような比でも表示する（1 = 1mm なら `scale=0.1` が 1:1）。
   - **幅に合わせる**: ボタンを押すと、図の幅が目標の幅（パネルで指定。既定は 12cm）になる `scale` を求めて書き換える。`scale` は有効数字 2 桁に切り下げる。
   - **自動**: 有効にすると（既定は無効）、編集が止まってプレビューが更新されたとき、図が目標の幅を超えていれば「幅に合わせる」と同じ書き換えをする。目標より小さい図は拡大しない。
   - `scale` が数値でないとき（命令で書かれているなど）や、`xscale`・`yscale` があるときは書き換えず、理由を表示する。
6. **表示の移動と、図の外への入力**
   - グリッドは図のまわりだけでなくパネル全体に表示し、見えている場所ならどこでも座標や図形を入力できる。
   - 中ボタンのドラッグ、またはホイール（`Shift` で左右）で表示を動かす。動かせる範囲に限りは無い。`Ctrl`+ホイールは、マウスの位置を中心に拡大・縮小する。
   - 動かしたり拡大したりした後は、図が更新されても TikZ の原点の位置と倍率を保つ。「全体」ボタンを押すか、別の図に移ると、図の全体が入る表示に戻る。
7. **図形の入力**（直線・折れ線と多角形・長方形・円）
   - プレビュー上をドラッグすると図形を描く。ドラッグ中は形と座標を重ねて表示し、`Esc` で取り消せる。ドラッグせずにクリックしたときは、2 のとおり座標だけを入れる。
   - 描く図形はパネルのボタン（直線・長方形・円。既定は直線）で選ぶ。ボタンを切り替えなくても、`Shift`+ドラッグで長方形、`Ctrl`+ドラッグで円を描ける。
   - 長方形と円は、始点と終点から形を決める方法を、ボタンの隣の一覧で選ぶ。選んだものは覚えておき、`Shift`・`Ctrl` で描くときにも使う。

     | 図形 | 描き方 | 形 | 入力する命令 |
     |---|---|---|---|
     | 直線 | — | 始点から終点まで | `\draw (x1,y1) -- (x2,y2);` |
     | 長方形 | 対角（既定） | 始点と終点が向かい合う角 | `\draw (x1,y1) rectangle (x2,y2);` |
     | 長方形 | 中心から | 始点が対角線の交点、終点が角の 1 つ | 同上（始点について終点と対称な点と、終点を書く） |
     | 円 | 中心から（既定） | 始点が中心、終点までの距離が半径 | `\draw (x,y) circle (r);` |
     | 円 | 直径 | 始点と終点を結ぶ線が直径 | 同上（中心は 2 点の中点） |
     | 円 | 内接 | 始点と終点を対角とする長方形に内接する楕円 | `\draw (x,y) ellipse (a and b);`（正方形なら `circle`） |

   - 始点と終点は刻みに合わせる。そこから計算する中心と半径は刻みに合わせず、円が指定した点を通るように必要な桁まで書く。
   - **折れ線と多角形**: 「折れ線」を選んでいる間は、クリックするたびに頂点を足す（座標だけの入力はしない）。`Shift`・`Ctrl`+ドラッグの長方形と円は、頂点を置き始める前なら描ける。
     - 始点をもう一度クリックするか「閉じる」を押すと、`\draw (x1,y1) -- (x2,y2) -- (x3,y3) -- cycle;` として閉じる（頂点が 3 つ以上のとき）。
     - 最後の頂点をもう一度クリックする（ダブルクリック）か、`Enter` か「終わる」を押すと、閉じずに `-- (x3,y3);` で終わる。
     - `Backspace` で最後の頂点を、`Esc` で全部を取り消す。
   - 幅か高さが 0 の長方形・楕円や、始点と終点が同じ図形は入力しない。
   - パネルの「線のオプション」欄に書いたもの（`thick`、`外形線` など。既定は空）は、`\draw[...]` として付ける。
   - 命令は、カーソルのある命令の次の行に、字下げをそろえて書き足す（書きかけの命令の途中には入れない）。カーソルは足した命令の後ろに移る。`Ctrl+Z` 1 回で取り消せる。

### 4.8 エディタ基本機能
- 構文ハイライト、括弧の対応表示、`$` の対応表示、行番号、折り返し表示、ミニマップは不要。
- 検索・置換（正規表現対応、プロジェクト全体検索）。
- コメントトグル `Ctrl+/`（`%` を付け外し）。
- 見出しの折りたたみ（`\section` 単位、環境単位）。
- 全角スペースの可視化、行末空白の可視化（設定で切替）。
- テーマ: ライト / ダーク。フォントは設定で変更可（既定: 等幅の和文対応フォント）。
- キーバインドは VSCode + LaTeX Workshop に寄せる（移行の負担を減らすため）。
- **ショートカットの一覧**: `F1` かツールバーの「ショートカット」で開く。キーとマウスの操作を用途ごとに並べ、操作の名前やキーで絞り込める。表示だけで、割り当ての変更はできない。

### 4.9 パッケージ検索（機能からパッケージを探す）
「こういうことをしたい」という説明（日本語可）から、その機能を持つパッケージや似た機能のパッケージを探すパネル。

#### データソース
| ソース | 内容 | 用途 |
|---|---|---|
| **TeX Live の `texlive.tlpdb`**（ローカル） | 全パッケージの `shortdesc` / `longdesc` / `catalogue-topics` など | **オフラインで動く主データ**。起動時に解析しインデックス化 |
| **CTAN JSON API 2.0**（オンライン・任意） | `https://www.ctan.org/json/2.0/pkg/<key>`（詳細・説明文・ドキュメントURL・topics）、`/json/2.0/topics`（トピック一覧）、`/json/2.0/topic/<key>?ref=true`（トピックに属するパッケージ一覧） | 詳細表示と、TeX Live 未収録パッケージの補完。取得結果はキャッシュし、更新は手動 or 週1 |
| **`kpsewhich <name>.sty`**（ローカル） | インストール済みかどうか | 結果に「インストール済み」バッジを表示 |
| **`texdoc -l <name>`**（ローカル） | ドキュメントの所在 | 「マニュアルを開く」ボタン |

#### 検索方式
1. **日本語→英語のキーワード辞書**（`resources/pkg_synonyms_ja.toml`、例: 「枠」→ box, frame / 「表」→ table, tabular / 「化学式」→ chemistry）で、日本語の検索文に含まれる言葉を英語に置き換える。パッケージの説明文が英語のため。辞書で読み取れた言葉と、読み取れなかった部分は画面に示す。
2. **キーワード検索**: Rust の全文検索エンジン `tantivy` で、パッケージ名・shortdesc・longdesc・topics を BM25 で検索する。
3. **トピック展開**: 上位結果と同じ CTAN topic に属するパッケージを「似た機能のパッケージ」として別枠に表示する。
- 埋め込みモデルによる意味検索は入れない。2026-12-24 に試したところ、日本語の文のままでは英語の説明文にうまく一致せず、英語のキーワード検索に足しても効果は小さかった（記録は `docs/progress.md`）。辞書で精度が足りなければ改めて検討する。
- 検索はこのパソコンの中だけで行い、検索の言葉や文書の内容は外部に送らない。

#### カテゴリから探す（フォルダ型ブラウズ）
キーワードを入力しなくても、フォルダをたどるようにパッケージを探せるツリー表示を提供する。

- **3階層のツリー**: 大分類（日本語）→ CTAN topic → パッケージ
  ```
  📁 数式
  │  ├─ 📁 数式全般 (maths)
  │  ├─ 📁 定理環境 (maths-theorem) ...
  📁 科学・工学
  📁 図・グラフィックス
  │  ├─ 📁 グラフィックス全般 (graphics)
  │  ├─ 📁 TikZ・PGF (pgf-tikz) ...
  📁 表・データ
  📁 枠・ボックス・装飾
  📁 文章・箇条書き・注
  📁 ページレイアウト・見出し
  📁 目次・索引・参照
  📁 参考文献
  📁 文字・フォント
  📁 日本語・多言語
  📁 文書クラス・テンプレート
  📁 プレゼンテーション・ポスター
  📁 教育・試験
  📁 プログラミング・コード表示
  📁 PDF・リンク・電子文書
  📁 人文・社会
  📁 音楽・ゲーム・趣味
  📁 マクロ・パッケージ作成
  📁 文書の管理・コンパイル
  📁 解説書・学習
  📁 TeX の種類・環境
  📁 その他
  ```
  - パッケージが 1 つも無い topic は表示しない。topic の無いパッケージは「その他」の「分類なし」に入れる。
- CTAN の topic 自体は階層を持たない平らな分類（数百個）なので、**大分類は自前で定義する**。対応表を `resources/pkg_categories_ja.toml` に置く:
  ```toml
  [[category]]
  name   = "枠・ボックス・装飾"
  topics = [["boxing", "枠・ボックス"], ["decoration", "飾り枠・強調"]]   # [CTAN topic key, 日本語名]
  ```
  - どの大分類にも入らない topic は自動で「その他」へ入れ、件数をログに出して対応表の追加候補にする。
  - 各 topic には CTAN の英語説明（`details`）と、対応表で付けた日本語名を併記する。
- **自動フォルダ**（ツリーの先頭に固定表示）
  - 📌 **お気に入り**: パッケージカードの☆で登録
  - 📄 **この文書で使用中**: 現在の文書の `\usepackage` 一覧
  - 🕘 **最近挿入したもの**
- **自分用フォルダ**: ユーザーが自由にフォルダを作り、パッケージを入れられる（例:「レポート用」「製図用」）。`%APPDATA%/TeXture/pkg_folders.toml` に保存。
- **絞り込み**: フォルダを開いた状態で検索欄に入力すると、そのフォルダ内だけを検索する。「インストール済みのみ」トグル、並べ替え（名前順 / 更新日順 / 関連度順）。
- 1つのパッケージは複数の topic を持つため、複数のフォルダに現れてよい。

#### 表示と操作
- 結果カード: パッケージ名、shortdesc（英語原文）、topics、インストール済みか、最終更新日（CTAN取得時）。
- ボタン: `\usepackage{...}` をプリアンブルに挿入 / `texdoc` でマニュアルを開く / CTAN のページを開く。
- **まとめて挿入**: 自分用フォルダとお気に入りでは、中のパッケージの `\usepackage{...}` を一度にプリアンブルへ挿入できる。
  - 1 行に 1 つずつ、フォルダに入れた順に書く。後のほうで読み込む決まりのある `hyperref`、`cleveref` は、この順で最後に回す。
  - 読み込み済みのもの、未インストールのもの、`\usepackage` で読み込むものでない（文書クラスなど）ものは飛ばし、飛ばした名前と理由を示す。
  - 1 回の `Ctrl+Z` でまとめて戻せる。
- **タブ**: パネルの中を「パッケージ」と「文書クラス」のタブに分ける。検索・ツリー・フォルダ・「今の文書から探す」は、どちらのタブでも使え、そのタブのものだけを出す。一覧を出しているときは、タブに件数を示す。
  - 文書クラスのタブには、おもな中身が文書クラスのもの（`jlreq`、`jsclasses` など）と、CTAN で文書クラスに分類されているものを出す。
  - パッケージのタブには、おもな中身が文書クラスのもの以外を出す。両方を含むもの（`standalone` など）は両方に出す。
- **文書クラス**: 文書クラスを含むパッケージのカードには `\documentclass{...}` のボタンを出し、ルートファイルの文書クラスを替える。クラスが複数あるとき（`jsclasses` など）は選べる。
  - `\documentclass` があれば、クラスの名前だけを替え、`[...]` のオプションは残す。残したオプションを知らせに示す。
  - `\documentclass` が無ければ、ファイルの先頭に `\documentclass[uplatex,dvipdfmx]{...}` を書き足す。
  - 今のクラスと同じなら何もしない。1 回の `Ctrl+Z` で戻せる。
  - 文書クラスは 1 つの文書に 1 つなので、「まとめて挿入」では替えない。
  - 今の文書のクラスには「使用中」と表示する。
- **インストール**: 自分用フォルダとお気に入りの「まとめてインストール」、未インストールのカードの「インストール」で、`tlmgr` を使って TeX Live に無いパッケージを入れる。
  - 入れる前に、入れるもの・入れられないもの・行き先・取得元を一覧で示し、確認を取る。自動では入れない。
  - 行き先は利用者のフォルダ（`TEXMFHOME`。`tlmgr --usermode`）とし、管理者権限を求めない。
  - 取得元は TeX Live の設定に従う。手元の TeX Live の年版の配布が終わっているときは、その年版の最終版の保管庫（`tlnet-final`）を使う。
  - TeX Live に収録されていないものと、利用者モードで入れられないもの（実行ファイルやフォントの登録が要るものなど）は自動では入れず、CTAN のページを開くボタンを出す。
  - 進み具合を表示し、途中で中止できる。1 つ失敗しても残りを続け、終わりに入ったものと失敗したものを示す。
- **今の文書から探す**: プリアンブルの `\usepackage` 一覧を読み、各パッケージについて同じトピックの代替パッケージを表示する（例: `framed` を使っている → `tcolorbox`, `mdframed` を提示）。
- 説明文の日本語訳は任意機能とし、設定で翻訳APIを登録した場合のみ有効にする（既定はOFF。オフラインで完結することを優先）。

### 4.10 設定（`config.toml` 例）
```toml
[build]
on_save = true
default_recipe = "uplatex"
# 出力先（ルートファイルのフォルダからの相対。%DOCFILE% は拡張子を除いたファイル名）。
# 空ならルートファイルと同じフォルダ。空の項目を含む引数（"-outdir=%OUTDIR%" など）はコマンドから省く
# 既定はどちらも空。下は VSCode と同じ配置にする場合の例
outdir = "%DOCFILE%_pdf"   # PDF・DVI・SyncTeX
auxdir = "out"             # 中間ファイル（.aux .log など）
# プロジェクトに .latexmkrc があるときのコマンド（レシピの代わりに使う）
latexmkrc_command = ["latexmk", "-synctex=1", "-interaction=nonstopmode", "-file-line-error", "%DOC%"]

[[build.recipe]]
name = "uplatex"
command = ["latexmk", "-f", "-pdfdvi",
           "-e", "$latex='uplatex'", "-e", "$dvipdf='dvipdfmx %O -o %D %S'",
           "-e", "$bibtex='pbibtex %O %S'", "-e", "$makeindex='mendex %O -o %D %S'",
           "-shell-escape", "-synctex=1", "-interaction=nonstopmode", "-file-line-error",
           "-emulate-aux-dir", "-auxdir=%AUXDIR%", "-outdir=%OUTDIR%", "%DOC%"]

[[build.recipe]]
name = "xelatex"
command = ["latexmk", "-f", "-xelatex", "-shell-escape", "-synctex=1", "-interaction=nonstopmode", "-file-line-error",
           "-emulate-aux-dir", "-auxdir=%AUXDIR%", "-outdir=%OUTDIR%", "%DOC%"]

[editor]
font_family = "HackGen Console NF"
font_size = 14
theme = "dark"
math_preview = "tooltip"   # "tooltip" | "inline" | "off"

[pdf]
sync_on_cursor = false     # カーソルの行が変わるたびに順方向検索する
sync_on_scroll = false     # エディタのスクロールに PDF を追従させる

[tikz]
preamble = ''              # TikZ プレビュー用のプリアンブル。空なら文書のプリアンブルを使う
```

### 4.11 配布
- インストーラ（NSIS / MSI）には、TeXture のライセンス（`LICENSE.txt`）と、使っている第三者のライセンスの一覧（`THIRD_PARTY_LICENSES.txt`）を入れ、インストール先に置く。
- 第三者の一覧は `npm run licenses` が lockfile から作る。ライセンス文の見つからない部品があれば失敗し、一覧が古ければ CI が失敗する。
- `v` で始まるタグを push すると、GitHub Actions がインストーラを作り、下書きの Release に添付する。公開は人が行う。タグとアプリの版が違えば失敗する。
