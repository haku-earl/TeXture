//! スニペット（SPEC.md §4.4）。
//! 同梱のもの（`resources/snippets.toml`）に、利用者のもの（`%APPDATA%/TeXture/snippets/*.toml`）を重ねる。

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

pub const DIR_NAME: &str = "snippets";
const EXAMPLE_NAME: &str = "my-snippets.toml";
const BUILTIN: &str = include_str!("../resources/snippets.toml");

/// 利用者のフォルダに最初に置く、説明だけのファイル
const EXAMPLE: &str = r#"# 自分用のスニペット。このフォルダの .toml はすべて読み込まれます（保存して TeXture に戻ると反映）。
# 同梱のスニペット（fig / tab / eq など）と同じ prefix で書くと、置き換わります。
#
# prefix … 入力する文字（英数字）。これを打つと候補に出ます
# detail … 候補の横に出る説明
# math   … true なら数式の中でだけ候補に出します（省略すると false）
# body   … 挿入する内容。''' で囲むと \ をそのまま書けます
#          ${1:説明} … Tab で順に移る場所。同じ番号は同時に書き換わります。${0} は最後のカーソル位置
#          行頭のタブは字下げになります。\{ と \} をそのまま出したいときは \\{ と \\} と書きます
#
# [[snippet]]
# prefix = "memo"
# detail = "メモの枠"
# body = '''
# \begin{tcolorbox}[title=${1:題名}]
# 	${0}
# \end{tcolorbox}
# '''
"#;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Snippet {
    pub prefix: String,
    #[serde(default)]
    pub detail: String,
    pub body: String,
    /// 数式の中でだけ使う
    #[serde(default)]
    pub math: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SnippetFile {
    #[serde(default)]
    snippet: Vec<Snippet>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Loaded {
    pub snippets: Vec<Snippet>,
    /// 読めなかったファイルと、その理由
    pub error: Option<String>,
}

fn parse(text: &str) -> Result<Vec<Snippet>, String> {
    let file: SnippetFile = toml::from_str(text).map_err(|e| e.to_string())?;
    let mut snippets = file.snippet;
    for s in &mut snippets {
        if s.prefix.is_empty() || !s.prefix.chars().all(|c| c.is_ascii_alphanumeric()) {
            return Err(format!(
                "prefix は英数字だけで書いてください: \"{}\"",
                s.prefix
            ));
        }
        // ''' の前の改行は、書きやすさのためのもの
        s.body = s.body.replace("\r\n", "\n");
        if s.body.ends_with('\n') {
            s.body.pop();
        }
    }
    Ok(snippets)
}

/// `added` を重ねる。同じ prefix は置き換える
fn merge(all: &mut Vec<Snippet>, added: Vec<Snippet>) {
    for s in added {
        match all.iter_mut().find(|a| a.prefix == s.prefix) {
            Some(existing) => *existing = s,
            None => all.push(s),
        }
    }
}

/// 同梱のスニペットに `dir` のものを重ねる。`dir` が無ければ、説明のファイルを入れて作る
pub fn load(dir: &Path) -> Loaded {
    let mut snippets = parse(BUILTIN).expect("同梱の snippets.toml の誤り");
    if !dir.exists()
        && let Err(e) =
            fs::create_dir_all(dir).and_then(|()| fs::write(dir.join(EXAMPLE_NAME), EXAMPLE))
    {
        log::warn!(
            "スニペットのフォルダを作れませんでした: {}: {e}",
            dir.display()
        );
    }
    let mut files: Vec<PathBuf> = fs::read_dir(dir)
        .map(|entries| entries.flatten().map(|e| e.path()).collect())
        .unwrap_or_default();
    files.retain(|p| {
        p.extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("toml"))
    });
    files.sort();
    let mut errors = Vec::new();
    for path in files {
        let parsed = fs::read_to_string(&path)
            .map_err(|e| e.to_string())
            .and_then(|text| parse(text.strip_prefix('\u{feff}').unwrap_or(&text)));
        match parsed {
            Ok(added) => merge(&mut snippets, added),
            Err(e) => errors.push(format!(
                "スニペットのファイルを読み込めません: {}\n{e}",
                path.display()
            )),
        }
    }
    Loaded {
        snippets,
        error: (!errors.is_empty()).then(|| errors.join("\n\n")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn find<'a>(loaded: &'a Loaded, prefix: &str) -> &'a Snippet {
        loaded
            .snippets
            .iter()
            .find(|s| s.prefix == prefix)
            .unwrap_or_else(|| panic!("{prefix} が無い"))
    }

    #[test]
    fn 同梱のスニペットがそろっている() {
        let tmp = tempfile::tempdir().unwrap();
        let loaded = load(&tmp.path().join("snippets"));
        assert_eq!(loaded.error, None);
        for prefix in [
            "fig", "tab", "eq", "ali", "enum", "item", "frac", "sum", "int", "tikz", "center",
            "dim",
        ] {
            find(&loaded, prefix);
        }
        assert!(find(&loaded, "frac").math);
        assert!(!find(&loaded, "fig").body.ends_with('\n'));
        let mut prefixes: Vec<&str> = loaded.snippets.iter().map(|s| s.prefix.as_str()).collect();
        let count = prefixes.len();
        prefixes.sort();
        prefixes.dedup();
        assert_eq!(prefixes.len(), count, "同梱の prefix が重複している");
    }

    #[test]
    fn フォルダが無ければ説明のファイルを作り_例はそのまま使える() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("TeXture").join("snippets");
        let before = load(&dir).snippets.len();
        let example = fs::read_to_string(dir.join(EXAMPLE_NAME)).unwrap();
        // 例の部分のコメントを外すと読める
        let start = example.find("# [[snippet]]").unwrap();
        let enabled: String = example[start..]
            .lines()
            .map(|l| {
                format!(
                    "{}\n",
                    l.strip_prefix("# ")
                        .unwrap_or(l.strip_prefix('#').unwrap_or(l))
                )
            })
            .collect();
        fs::write(dir.join(EXAMPLE_NAME), enabled).unwrap();
        let loaded = load(&dir);
        assert_eq!(loaded.error, None);
        assert_eq!(loaded.snippets.len(), before + 1);
        assert_eq!(
            find(&loaded, "memo").body,
            "\\begin{tcolorbox}[title=${1:題名}]\n\t${0}\n\\end{tcolorbox}"
        );
    }

    #[test]
    fn 利用者のものが同梱のものを置き換え_誤りのあるファイルだけを飛ばす() {
        let tmp = tempfile::tempdir().unwrap();
        let write = |name: &str, text: &str| fs::write(tmp.path().join(name), text).unwrap();
        write(
            "a.toml",
            "\u{feff}[[snippet]]\r\nprefix = \"fig\"\r\nbody = '''\r\nX\r\nY\r\n'''\r\n",
        );
        write("b.toml", "[[snippet]]\nprefix = \"bad\"\n");
        write("c.toml", "[[snippet]]\nprefix = \"図\"\nbody = \"x\"\n");
        write("memo.txt", "読まない");
        let loaded = load(tmp.path());
        assert_eq!(find(&loaded, "fig").body, "X\nY");
        let error = loaded.error.clone().unwrap();
        assert!(error.contains("b.toml") && error.contains("c.toml"));
        assert!(!error.contains("a.toml"));
        find(&loaded, "tab");
    }
}
