//! ビルド（SPEC.md §4.2）。ここではレシピの選択とコマンドの組み立て（純粋な処理）を行い、
//! プロセスの実行・ストリーミング・キャンセルは `runner` が行う。

pub mod runner;

use std::path::{Path, PathBuf};

use crate::config::{BuildConfig, Recipe};
use crate::project::magic_value;

/// `.latexmkrc` があるときのレシピ名（表示用）
pub const LATEXMKRC_RECIPE: &str = ".latexmkrc";

/// 実行するビルドの内容
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Plan {
    /// 使ったレシピの名前
    pub recipe: String,
    pub program: String,
    pub args: Vec<String>,
    /// 実行するフォルダ（ルートファイルのフォルダ）
    pub cwd: PathBuf,
    /// ルートファイル名（`%DOC%`）
    pub doc: String,
    /// 拡張子を除いたルートファイル名（`%DOCFILE%`）
    pub doc_file: String,
    /// PDF の出力先。None なら実行前に latexmk に問い合わせる（`.latexmkrc` があるとき）
    pub pdf_dir: Option<PathBuf>,
    /// TeX の `.log` の出力先（中間ファイルの出力先）。None は `pdf_dir` と同じく問い合わせる
    pub log_dir: Option<PathBuf>,
    /// ログに出す補足（レシピを選んだ理由など）
    pub notes: Vec<String>,
}

impl Plan {
    pub fn pdf_path(&self) -> Option<PathBuf> {
        self.pdf_dir
            .as_ref()
            .map(|d| d.join(format!("{}.pdf", self.doc_file)))
    }

    pub fn log_path(&self) -> Option<PathBuf> {
        self.log_dir
            .as_ref()
            .map(|d| d.join(format!("{}.log", self.doc_file)))
    }

    /// ログに表示するコマンド行
    pub fn command_line(&self) -> String {
        std::iter::once(&self.program)
            .chain(&self.args)
            .map(|a| {
                if a.is_empty() || a.contains(char::is_whitespace) {
                    format!("\"{a}\"")
                } else {
                    a.clone()
                }
            })
            .collect::<Vec<_>>()
            .join(" ")
    }
}

/// コマンド中のプレースホルダの値
pub struct Vars<'a> {
    pub doc: &'a str,
    pub doc_file: &'a str,
    pub outdir: &'a str,
    pub auxdir: &'a str,
}

/// プレースホルダを展開する。値が空の `%OUTDIR%` / `%AUXDIR%` を含む引数は、引数ごと省く
pub fn expand(command: &[String], vars: &Vars) -> Vec<String> {
    command
        .iter()
        .filter_map(|arg| {
            let mut arg = arg.clone();
            for (name, value) in [("%OUTDIR%", vars.outdir), ("%AUXDIR%", vars.auxdir)] {
                if arg.contains(name) {
                    if value.is_empty() {
                        return None;
                    }
                    arg = arg.replace(name, value);
                }
            }
            Some(
                arg.replace("%DOCFILE%", vars.doc_file)
                    .replace("%DOC%", vars.doc),
            )
        })
        .collect()
}

/// 使うレシピを決める: ツールバーで選んだもの → マジックコメント `% !TEX program` → 既定のレシピ。
/// 戻り値の 2 つ目はログに出す補足
pub fn choose_recipe(
    config: &BuildConfig,
    requested: Option<&str>,
    magic_program: Option<&str>,
) -> Result<(Recipe, Option<String>), String> {
    if let Some(name) = requested {
        return config
            .find_recipe(name)
            .map(|r| (r, None))
            .ok_or_else(|| format!("レシピ「{name}」が見つかりません"));
    }
    let default = || {
        config.find_recipe(&config.default_recipe).ok_or_else(|| {
            format!(
                "既定のレシピ「{}」が見つかりません（設定の build.default_recipe を確認してください）",
                config.default_recipe
            )
        })
    };
    match magic_program {
        Some(program) => match config.find_recipe(program) {
            Some(r) => {
                let note = format!(
                    "マジックコメント（% !TEX program）により、レシピ「{}」を使います",
                    r.name
                );
                Ok((r, Some(note)))
            }
            None => {
                let r = default()?;
                let note = format!(
                    "マジックコメントのレシピ「{program}」が無いため、既定のレシピ「{}」を使います",
                    r.name
                );
                Ok((r, Some(note)))
            }
        },
        None => default().map(|r| (r, None)),
    }
}

/// ルートファイルのフォルダに latexmk の設定ファイルがあるか
pub fn has_latexmkrc(dir: &Path) -> bool {
    [".latexmkrc", "latexmkrc"]
        .iter()
        .any(|name| dir.join(name).is_file())
}

/// ビルドの内容を組み立てる。`root_text` はルートファイルの中身（マジックコメントを読むため）
pub fn plan(
    config: &BuildConfig,
    root: &Path,
    root_text: &str,
    requested: Option<&str>,
    latexmkrc: bool,
) -> Result<Plan, String> {
    let cwd = root
        .parent()
        .ok_or_else(|| format!("ルートファイルのフォルダが分かりません: {}", root.display()))?
        .to_path_buf();
    let doc = name_of(root, root.file_name())?;
    let doc_file = name_of(root, root.file_stem())?;
    let outdir = config.outdir.replace("%DOCFILE%", &doc_file);
    let auxdir = config.auxdir.replace("%DOCFILE%", &doc_file);
    let vars = Vars {
        doc: &doc,
        doc_file: &doc_file,
        outdir: &outdir,
        auxdir: &auxdir,
    };

    let mut notes = Vec::new();
    let (recipe, command, dirs) = if latexmkrc {
        notes.push(
            "フォルダに .latexmkrc があるので、その設定を優先します（レシピの代わりに設定の build.latexmkrc_command を使います）"
                .to_string(),
        );
        (
            LATEXMKRC_RECIPE.to_string(),
            config.latexmkrc_command.clone(),
            None,
        )
    } else {
        let magic = magic_value(root_text, "program");
        let (recipe, note) = choose_recipe(config, requested, magic.as_deref())?;
        notes.extend(note);
        // latexmk は、aux dir を指定しなければ out dir に中間ファイルも置く
        let log_dir = if auxdir.is_empty() { &outdir } else { &auxdir };
        let dirs = (join_dir(&cwd, &outdir), join_dir(&cwd, log_dir));
        (recipe.name, recipe.command, Some(dirs))
    };
    let (pdf_dir, log_dir) = dirs.unzip();

    let mut args = expand(&command, &vars);
    if args.is_empty() {
        return Err(format!("レシピ「{recipe}」のコマンドが空です"));
    }
    let program = args.remove(0);
    Ok(Plan {
        recipe,
        program,
        args,
        cwd,
        doc,
        doc_file,
        pdf_dir,
        log_dir,
        notes,
    })
}

/// 出力先のフォルダ。空文字は `cwd` そのもの
pub fn join_dir(cwd: &Path, dir: &str) -> PathBuf {
    if dir.is_empty() {
        cwd.to_path_buf()
    } else {
        cwd.join(dir)
    }
}

fn name_of(root: &Path, name: Option<&std::ffi::OsStr>) -> Result<String, String> {
    name.map(|n| n.to_string_lossy().into_owned())
        .ok_or_else(|| format!("ルートファイルの名前が分かりません: {}", root.display()))
}

/// `latexmk -dir-report-only` の出力から、(aux dir, out dir, out2 dir) を取り出す。空文字はカレントフォルダ
pub fn parse_dir_report(output: &str) -> Option<(String, String, String)> {
    let mut lines = output.lines();
    lines.find(|l| l.contains("Combining forms of aux dir, out dir, out2 dir"))?;
    let values: Vec<String> = lines
        .next()?
        .split('\'')
        .skip(1)
        .step_by(2)
        .map(|s| s.trim_end_matches(['/', '\\']).to_string())
        .collect();
    match values.as_slice() {
        [aux, out, out2] => Some((aux.clone(), out.clone(), out2.clone())),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::{self, Config};

    fn args(items: &[&str]) -> Vec<String> {
        items.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn プレースホルダの展開() {
        let command = args(&[
            "latexmk",
            "-auxdir=%AUXDIR%",
            "-outdir=%OUTDIR%",
            "%DOC%",
            "%DOCFILE%.pdf",
        ]);
        let vars = Vars {
            doc: "レポート.tex",
            doc_file: "レポート",
            outdir: "レポート_pdf",
            auxdir: "out",
        };
        assert_eq!(
            expand(&command, &vars),
            args(&[
                "latexmk",
                "-auxdir=out",
                "-outdir=レポート_pdf",
                "レポート.tex",
                "レポート.pdf"
            ])
        );
    }

    #[test]
    fn 出力先が空なら引数ごと省く() {
        let command = args(&[
            "latexmk",
            "-emulate-aux-dir",
            "-auxdir=%AUXDIR%",
            "-outdir=%OUTDIR%",
            "%DOC%",
        ]);
        let vars = Vars {
            doc: "main.tex",
            doc_file: "main",
            outdir: "",
            auxdir: "out",
        };
        assert_eq!(
            expand(&command, &vars),
            args(&["latexmk", "-emulate-aux-dir", "-auxdir=out", "main.tex"])
        );
    }

    #[test]
    fn レシピの選択の優先順位() {
        let c = BuildConfig::default();
        let (r, note) = choose_recipe(&c, Some("xelatex"), Some("lualatex")).unwrap();
        assert_eq!((r.name.as_str(), note), ("xelatex", None));

        let (r, note) = choose_recipe(&c, None, Some("LuaLaTeX")).unwrap();
        assert_eq!(r.name, "lualatex");
        assert!(note.unwrap().contains("マジックコメント"));

        let (r, note) = choose_recipe(&c, None, None).unwrap();
        assert_eq!((r.name.as_str(), note), ("uplatex", None));
    }

    #[test]
    fn 無いレシピ() {
        let c = BuildConfig::default();
        assert!(choose_recipe(&c, Some("無い"), None).is_err());
        // マジックコメントのレシピが無ければ既定に戻す
        let (r, note) = choose_recipe(&c, None, Some("pdflatex")).unwrap();
        assert_eq!(r.name, "uplatex");
        assert!(note.unwrap().contains("pdflatex"));
        // 既定のレシピが無いのは設定の誤り
        let c = BuildConfig {
            default_recipe: "無い".into(),
            ..BuildConfig::default()
        };
        assert!(
            choose_recipe(&c, None, None)
                .unwrap_err()
                .contains("default_recipe")
        );
    }

    #[test]
    fn 既定の設定でのビルド内容() {
        let root = Path::new(r"C:\文書\レポート\main.tex");
        let p = plan(&BuildConfig::default(), root, "", None, false).unwrap();
        assert_eq!(p.recipe, "uplatex");
        assert_eq!(p.program, "latexmk");
        assert_eq!(p.cwd, Path::new(r"C:\文書\レポート"));
        assert_eq!(p.args.last().unwrap(), "main.tex");
        // 出力先が未設定なので -auxdir / -outdir は付かず、PDF はルートと同じフォルダ
        assert!(
            !p.args
                .iter()
                .any(|a| a.starts_with("-auxdir") || a.starts_with("-outdir"))
        );
        assert_eq!(
            p.pdf_path().unwrap(),
            Path::new(r"C:\文書\レポート\main.pdf")
        );
        assert_eq!(
            p.log_path().unwrap(),
            Path::new(r"C:\文書\レポート\main.log")
        );
        assert!(p.args.contains(&"$latex='uplatex'".to_string()));
    }

    #[test]
    fn vscode_と同じ出力先() {
        let c = config::parse("[build]\noutdir = \"%DOCFILE%_pdf\"\nauxdir = \"out\"\n")
            .unwrap()
            .build;
        let root = Path::new(r"C:\文書\20261221.tex");
        let p = plan(&c, root, "", None, false).unwrap();
        assert!(p.args.contains(&"-auxdir=out".to_string()));
        assert!(p.args.contains(&"-outdir=20261221_pdf".to_string()));
        assert_eq!(
            p.pdf_path().unwrap(),
            Path::new(r"C:\文書\20261221_pdf\20261221.pdf")
        );
        assert_eq!(
            p.log_path().unwrap(),
            Path::new(r"C:\文書\out\20261221.log")
        );
    }

    #[test]
    fn 中間ファイルの出力先が無ければログも_outdir_に出る() {
        let c = config::parse("[build]\noutdir = \"pdf\"\n").unwrap().build;
        let p = plan(&c, Path::new(r"C:\文書\main.tex"), "", None, false).unwrap();
        assert_eq!(p.log_path().unwrap(), Path::new(r"C:\文書\pdf\main.log"));
    }

    #[test]
    fn マジックコメントでレシピを切り替える() {
        let root = Path::new(r"C:\文書\main.tex");
        let text = "% !TEX program = xelatex\n\\documentclass{bxjsarticle}\n";
        let p = plan(&BuildConfig::default(), root, text, None, false).unwrap();
        assert_eq!(p.recipe, "xelatex");
        assert!(p.args.contains(&"-xelatex".to_string()));
        assert_eq!(p.notes.len(), 1);
        // ツールバーで選んだレシピが優先
        let p = plan(&BuildConfig::default(), root, text, Some("uplatex"), false).unwrap();
        assert_eq!(p.recipe, "uplatex");
    }

    #[test]
    fn latexmkrc_があれば最小限の引数() {
        let root = Path::new(r"C:\文書\main.tex");
        let text = "% !TEX program = xelatex\n";
        let p = plan(&Config::default().build, root, text, Some("uplatex"), true).unwrap();
        assert_eq!(p.recipe, LATEXMKRC_RECIPE);
        assert_eq!(
            p.args,
            args(&[
                "-synctex=1",
                "-interaction=nonstopmode",
                "-file-line-error",
                "main.tex"
            ])
        );
        assert_eq!((p.pdf_dir, p.log_dir), (None, None));
    }

    #[test]
    fn 空のコマンドはエラー() {
        let c = config::parse("[[build.recipe]]\nname = \"uplatex\"\ncommand = []\n")
            .unwrap()
            .build;
        assert!(plan(&c, Path::new(r"C:\a\main.tex"), "", None, false).is_err());
    }

    #[test]
    fn コマンド行の表示() {
        let p = plan(
            &BuildConfig::default(),
            Path::new(r"C:\a\main.tex"),
            "",
            None,
            false,
        )
        .unwrap();
        let line = p.command_line();
        assert!(line.starts_with(
            "latexmk -f -pdfdvi -e $latex='uplatex' -e \"$dvipdf='dvipdfmx %O -o %D %S'\""
        ));
    }

    #[test]
    fn latexmkrc_の検出() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!has_latexmkrc(dir.path()));
        std::fs::write(dir.path().join("latexmkrc"), "").unwrap();
        assert!(has_latexmkrc(dir.path()));
    }

    #[test]
    fn 出力先の問い合わせ結果を読む() {
        let output = "Rc files read:\r\n  .latexmkrc\r\nLatexmk: This is Latexmk\r\n  'build', 'build', 'build'\r\nLatexmk: Combining forms of aux dir, out dir, out2 dir:\r\n  'out/', '結果/', '結果/'\r\nLatexmk: Base name of generated files:\r\n  'main'\r\n";
        assert_eq!(
            parse_dir_report(output),
            Some(("out".into(), "結果".into(), "結果".into()))
        );
        let output = "Latexmk: Combining forms of aux dir, out dir, out2 dir:\n  '', '', ''\n";
        assert_eq!(
            parse_dir_report(output),
            Some((String::new(), String::new(), String::new()))
        );
        assert_eq!(parse_dir_report("Latexmk: error\n"), None);
    }
}
