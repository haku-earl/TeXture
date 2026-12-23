//! 設定ファイル（`%APPDATA%/TeXture/config.toml`、SPEC.md §4.10）。
//! 書かれていない項目は既定値になる。ビルドのたびに読み直す。

use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};

/// 設定ファイルを置くフォルダ名（OS の設定フォルダの下）
pub const DIR_NAME: &str = "TeXture";
pub const FILE_NAME: &str = "config.toml";

/// 設定ファイル全体。フロントエンドにも TOML と同じ snake_case のキーで渡す
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Config {
    pub build: BuildConfig,
    pub editor: EditorConfig,
    pub pdf: PdfConfig,
    pub tikz: TikzConfig,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct BuildConfig {
    /// 保存したときにビルドする
    pub on_save: bool,
    /// ツールバーで「自動」のとき、マジックコメントが無ければ使うレシピ
    pub default_recipe: String,
    /// PDF・DVI・SyncTeX の出力先（ルートファイルのフォルダからの相対）。空ならルートファイルと同じフォルダ
    pub outdir: String,
    /// 中間ファイルの出力先。空ならルートファイルと同じフォルダ
    pub auxdir: String,
    /// プロジェクトに `.latexmkrc` があるときに、レシピの代わりに使うコマンド
    pub latexmkrc_command: Vec<String>,
    /// 利用者が書いたレシピ。組み込みと同じ名前なら置き換え、別の名前なら追加する（`recipes()` を使う）
    pub recipe: Vec<Recipe>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Recipe {
    pub name: String,
    pub command: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct EditorConfig {
    /// 入力が止まってしばらくしたら自動で保存する
    pub auto_save: bool,
    /// 全角スペースと行末空白を表示する
    pub show_whitespace: bool,
    /// カーソルのある数式のプレビュー
    pub math_preview: MathPreview,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MathPreview {
    /// 数式の下に出す
    #[default]
    Tooltip,
    /// 数式の終わりの行末に出す
    Inline,
    Off,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PdfConfig {
    /// エディタのカーソルが動いたら、PDF の対応する位置を表示する（順方向検索）
    pub sync_on_cursor: bool,
    /// エディタをスクロールしたら、PDF も対応する位置へスクロールする
    pub sync_on_scroll: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct TikzConfig {
    /// プレビュー用のプリアンブル（\documentclass の後に書くもの）。空なら文書のプリアンブルを使う
    pub preamble: String,
}

impl Default for BuildConfig {
    fn default() -> Self {
        BuildConfig {
            on_save: true,
            default_recipe: "uplatex".into(),
            outdir: String::new(),
            auxdir: String::new(),
            latexmkrc_command: strings(&[
                "latexmk",
                "-synctex=1",
                "-interaction=nonstopmode",
                "-file-line-error",
                "%DOC%",
            ]),
            recipe: Vec::new(),
        }
    }
}

impl Default for EditorConfig {
    fn default() -> Self {
        EditorConfig {
            auto_save: false,
            show_whitespace: true,
            math_preview: MathPreview::default(),
        }
    }
}

fn strings(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
}

/// 組み込みのレシピ（SPEC.md §4.2）
pub fn builtin_recipes() -> Vec<Recipe> {
    // 出力先の引数。設定が空ならビルド時に引数ごと省かれる
    const DIRS: [&str; 3] = ["-emulate-aux-dir", "-auxdir=%AUXDIR%", "-outdir=%OUTDIR%"];
    const COMMON: [&str; 4] = [
        "-shell-escape",
        "-synctex=1",
        "-interaction=nonstopmode",
        "-file-line-error",
    ];
    let recipe = |name: &str, engine: &[&str]| {
        let mut command = strings(&["latexmk", "-f"]);
        command.extend(strings(engine));
        command.extend(strings(&COMMON));
        command.extend(strings(&DIRS));
        command.push("%DOC%".into());
        Recipe {
            name: name.into(),
            command,
        }
    };
    vec![
        recipe(
            "uplatex",
            &[
                "-pdfdvi",
                "-e",
                "$latex='uplatex'",
                "-e",
                "$dvipdf='dvipdfmx %O -o %D %S'",
                "-e",
                "$bibtex='pbibtex %O %S'",
                "-e",
                "$makeindex='mendex %O -o %D %S'",
            ],
        ),
        recipe("xelatex", &["-xelatex"]),
        recipe("lualatex", &["-lualatex"]),
    ]
}

impl BuildConfig {
    /// 組み込みのレシピに利用者のレシピを重ねたもの（名前は大文字小文字を区別しない）
    pub fn recipes(&self) -> Vec<Recipe> {
        let mut all = builtin_recipes();
        for user in &self.recipe {
            match all
                .iter_mut()
                .find(|r| r.name.eq_ignore_ascii_case(&user.name))
            {
                Some(existing) => *existing = user.clone(),
                None => all.push(user.clone()),
            }
        }
        all
    }

    pub fn find_recipe(&self, name: &str) -> Option<Recipe> {
        self.recipes()
            .into_iter()
            .find(|r| r.name.eq_ignore_ascii_case(name))
    }
}

/// 設定ファイルを作るときの中身。すべてコメントなので、読み込むと既定値になる
pub const TEMPLATE: &str = r#"# TeXture の設定ファイル
# 行頭の # を外すと有効になります。書かなかった項目は既定値が使われます。
# 設定はビルドのたびと、TeXture のウィンドウに戻ってきたときに読み直されます。
# エディタの表示（show_whitespace）は、次に開いたファイルから反映されます。

[build]
# 保存したときにビルドする
# on_save = true

# ツールバーのレシピが「自動」のとき、マジックコメント（% !TEX program = xelatex など）が無ければ使うレシピ
# default_recipe = "uplatex"

# 出力先。ルートファイルのフォルダからの相対パスで、%DOCFILE% は拡張子を除いたファイル名。
# 空ならルートファイルと同じフォルダに出力します（VSCode と同じ配置の例: outdir = "%DOCFILE%_pdf", auxdir = "out"）
# outdir = ""   # PDF・DVI・SyncTeX
# auxdir = ""   # 中間ファイル（.aux .log など）

# ルートファイルのフォルダに .latexmkrc があるときは、レシピの代わりにこのコマンドを使います（.latexmkrc の設定を優先するため）
# latexmkrc_command = ["latexmk", "-synctex=1", "-interaction=nonstopmode", "-file-line-error", "%DOC%"]

# レシピ。組み込みの uplatex / xelatex / lualatex と同じ name で書くと置き換わり、別の name なら追加されます。
# %DOC% はルートファイル名、%DOCFILE% は拡張子を除いた名前、%OUTDIR% と %AUXDIR% は上の出力先です。
# 出力先が空のときは、それを含む引数（"-outdir=%OUTDIR%" など）ごと省かれます。
# 組み込みの uplatex は次のとおりです:
#
# [[build.recipe]]
# name = "uplatex"
# command = ["latexmk", "-f", "-pdfdvi",
#            "-e", "$latex='uplatex'", "-e", "$dvipdf='dvipdfmx %O -o %D %S'",
#            "-e", "$bibtex='pbibtex %O %S'", "-e", "$makeindex='mendex %O -o %D %S'",
#            "-shell-escape", "-synctex=1", "-interaction=nonstopmode", "-file-line-error",
#            "-emulate-aux-dir", "-auxdir=%AUXDIR%", "-outdir=%OUTDIR%", "%DOC%"]

[editor]
# 入力が 1 秒止まったら自動で保存する
# auto_save = false

# 全角スペースと行末空白を表示する
# show_whitespace = true

# カーソルのある数式のプレビュー。"tooltip"（数式の下）、"inline"（行末）、"off"（出さない）
# math_preview = "tooltip"

[pdf]
# エディタのカーソルを動かすたびに、PDF の対応する位置を表示する（Ctrl+Alt+J を押さなくても順方向検索する）
# sync_on_cursor = false

# エディタをスクロールしたら、PDF も対応する位置へスクロールする
# sync_on_scroll = false

[tikz]
# TikZ プレビュー用のプリアンブル（\documentclass の行の後に書くもの）。空なら文書のプリアンブルを使います。
# 文書のプリアンブルではプレビューがうまくいかないときに、図に必要なものだけを書いてください:
#
# preamble = '''
# \usepackage{tikz}
# \usetikzlibrary{arrows.meta,calc}
# '''
"#;

pub fn parse(text: &str) -> Result<Config, String> {
    toml::from_str(text).map_err(|e| e.to_string())
}

/// 読み込んだ設定。読めなかったときは既定値と、その理由
#[derive(Debug, Clone, Serialize)]
pub struct Loaded {
    pub config: Config,
    /// 組み込みと利用者のものを合わせたレシピ
    pub recipes: Vec<Recipe>,
    pub path: String,
    pub error: Option<String>,
}

/// 設定ファイルを読む。無ければ説明付きのひな形を作って既定値を返す
pub fn load_or_create(path: &Path) -> Loaded {
    let (config, error) = match fs::read_to_string(path) {
        Ok(text) => match parse(&text) {
            Ok(config) => (config, None),
            Err(e) => (
                Config::default(),
                Some(format!(
                    "設定ファイルを読み込めません（既定の設定を使います）: {}\n{e}",
                    path.display()
                )),
            ),
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            if let Some(dir) = path.parent() {
                let _ = fs::create_dir_all(dir);
            }
            if let Err(e) = fs::write(path, TEMPLATE) {
                log::warn!("設定ファイルを作れませんでした: {}: {e}", path.display());
            }
            (Config::default(), None)
        }
        Err(e) => (
            Config::default(),
            Some(format!(
                "設定ファイルを読み込めません（既定の設定を使います）: {}: {e}",
                path.display()
            )),
        ),
    };
    Loaded {
        recipes: config.build.recipes(),
        config,
        path: path.to_string_lossy().into_owned(),
        error,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ひな形を読むと既定値になる() {
        assert_eq!(parse(TEMPLATE).unwrap(), Config::default());
    }

    #[test]
    fn 空のファイルも既定値() {
        assert_eq!(parse("").unwrap(), Config::default());
    }

    #[test]
    fn 書いた項目だけが変わる() {
        let c = parse(
            r#"
[build]
on_save = false
outdir = "%DOCFILE%_pdf"
auxdir = "out"

[editor]
auto_save = true
math_preview = "inline"

[pdf]
sync_on_scroll = true
"#,
        )
        .unwrap();
        assert!(c.pdf.sync_on_scroll);
        assert!(!c.pdf.sync_on_cursor);
        assert!(!c.build.on_save);
        assert_eq!(c.build.outdir, "%DOCFILE%_pdf");
        assert_eq!(c.build.auxdir, "out");
        assert_eq!(c.build.default_recipe, "uplatex");
        assert!(c.editor.auto_save);
        assert!(c.editor.show_whitespace);
        assert_eq!(c.editor.math_preview, MathPreview::Inline);
    }

    #[test]
    fn 組み込みのレシピ() {
        let names: Vec<_> = builtin_recipes().into_iter().map(|r| r.name).collect();
        assert_eq!(names, ["uplatex", "xelatex", "lualatex"]);
        let up = BuildConfig::default().find_recipe("upLaTeX").unwrap();
        assert_eq!(up.command[0], "latexmk");
        assert!(up.command.contains(&"$latex='uplatex'".to_string()));
        assert!(up.command.contains(&"-shell-escape".to_string()));
        assert_eq!(up.command.last().unwrap(), "%DOC%");
    }

    #[test]
    fn 利用者のレシピは同じ名前なら置き換え_別の名前なら追加() {
        let c = parse(
            r#"
[[build.recipe]]
name = "UPLATEX"
command = ["latexmk", "%DOC%"]

[[build.recipe]]
name = "platex"
command = ["latexmk", "-pdfdvi", "%DOC%"]
"#,
        )
        .unwrap();
        let recipes = c.build.recipes();
        let names: Vec<_> = recipes.iter().map(|r| r.name.as_str()).collect();
        assert_eq!(names, ["UPLATEX", "xelatex", "lualatex", "platex"]);
        assert_eq!(recipes[0].command, ["latexmk", "%DOC%"]);
    }

    #[test]
    fn 書式の誤りはエラーになる() {
        assert!(parse("[build]\non_save = はい").is_err());
        assert!(parse("[build]\non_save = \"true\"").is_err());
    }

    #[test]
    fn 無ければひな形を作る_誤りがあれば既定値と理由() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("設定").join(FILE_NAME);

        let loaded = load_or_create(&path);
        assert_eq!(loaded.config, Config::default());
        assert!(loaded.error.is_none());
        assert_eq!(fs::read_to_string(&path).unwrap(), TEMPLATE);

        fs::write(&path, "[build\n").unwrap();
        let loaded = load_or_create(&path);
        assert_eq!(loaded.config, Config::default());
        assert!(
            loaded
                .error
                .unwrap()
                .contains("設定ファイルを読み込めません")
        );
        assert_eq!(loaded.recipes.len(), 3);
    }
}
