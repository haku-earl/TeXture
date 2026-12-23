//! ログのファイル名を絶対パスにし、行番号の無いメッセージの場所をソースから探す。

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

use super::{Message, Severity};
use crate::project::normalize;

/// ソースから場所を探す手がかり
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub enum Search {
    /// 閉じ忘れた引数の中身（`Runaway argument?` の次の行）
    Argument(String),
    /// 重複したラベルの名前
    Label(String),
    /// 見つからなかったファイルやパッケージの名前
    File(String),
    /// 文献のキー（.bib の中の項目）
    Entry(String),
    /// 引用のキー（`\cite` の中）
    Citation(String),
    /// 命令（最後に書かれたところ）
    Command(&'static str),
}

/// TeX が自動で作るファイル（利用者が開いて直すものではない）
const GENERATED: [&str; 6] = ["aux", "toc", "lof", "lot", "out", "bbl"];
/// 引数の中身を探すときに使う文字数（長いものから試す）
const ARGUMENT_LENGTHS: std::ops::RangeInclusive<usize> = 3..=20;

pub fn locate(messages: Vec<Message>, inputs: &[String], cwd: &Path) -> Vec<Located> {
    let mut sources = Sources {
        files: inputs.iter().map(|p| absolute(cwd, p)).collect(),
        lines: HashMap::new(),
    };
    let mut last_error = None;
    messages
        .into_iter()
        .map(|mut m| {
            let mut place = place(&mut m, &mut sources, cwd);
            // 「Emergency stop」の原因は前のエラーにあるので、そこを示す。
            // 前にエラーが無く、ファイルの終わりまで読んでいたら、\end{document} が無い
            if m.text.starts_with("Emergency stop") {
                if let Some(last) = &last_error {
                    place = Place::clone(last);
                    m.near = None;
                } else if m.raw.contains("no legal \\end found") {
                    m.text = "No \\end{document}".to_string();
                    place.line = place.file.as_deref().and_then(last_line);
                }
            }
            if m.severity == Severity::Error && place.line.is_some() {
                last_error = Some(place.clone());
            }
            Located { message: m, place }
        })
        .collect()
}

/// 場所を決めたメッセージ
pub struct Located {
    pub message: Message,
    pub place: Place,
}

#[derive(Debug, Clone, Default)]
pub struct Place {
    pub file: Option<PathBuf>,
    pub line: Option<u32>,
}

fn place(m: &mut Message, sources: &mut Sources, cwd: &Path) -> Place {
    // パッケージなど、利用者のものではないファイルは、絶対パスで書かれている
    let external = |f: &String| Path::new(f).is_absolute() && !absolute(cwd, f).starts_with(cwd);
    let own = m.files.iter().rposition(|f| !external(f));
    let in_package = m.files.last().is_some_and(external);
    if in_package && m.search.is_none() {
        // パッケージの中で起きたエラーは、それを読み込んでいる行を示す
        let loaded = &m.files[own.map_or(0, |i| i + 1)];
        m.search = Path::new(loaded)
            .file_stem()
            .map(|s| Search::File(s.to_string_lossy().into_owned()));
    }
    if in_package {
        m.near = None;
        m.line = None;
    }
    // 行の書かれていないパッケージの警告も、それを読み込んでいる行を示す
    if m.line.is_none() && m.search.is_none() && !m.files.is_empty() {
        m.search = Some(Search::File(m.source.clone()));
    }
    if m.line.is_none()
        && let Some((file, line)) = m.search.as_ref().and_then(|s| sources.find(s))
    {
        return Place {
            file: Some(file),
            line: Some(line),
        };
    }
    match own.map(|i| absolute(cwd, &m.files[i])) {
        Some(file) if !is_generated(&file) => Place {
            file: Some(file),
            line: m.line,
        },
        _ => Place::default(),
    }
}

/// ファイルの、空でない最後の行
fn last_line(path: &Path) -> Option<u32> {
    let text = fs::read(path).ok()?;
    let text = String::from_utf8_lossy(&text).trim_end().to_string();
    u32::try_from(text.lines().count()).ok().filter(|&n| n > 0)
}

/// ログに書かれたファイル名を絶対パスにする
fn absolute(cwd: &Path, file: &str) -> PathBuf {
    normalize(&cwd.join(file))
}

fn is_generated(path: &Path) -> bool {
    path.extension()
        .is_some_and(|e| GENERATED.iter().any(|g| e.eq_ignore_ascii_case(g)))
}

/// 読み込まれた .tex・.bib ファイルとその行（コメントを除く）
struct Sources {
    files: Vec<PathBuf>,
    lines: HashMap<PathBuf, Vec<String>>,
}

impl Sources {
    fn find(&mut self, search: &Search) -> Option<(PathBuf, u32)> {
        self.load();
        match search {
            Search::Entry(key) => self.first(|l| is_entry(l, key)),
            Search::Citation(key) => self.first(|l| l.contains("\\cite") && in_braces(l, key)),
            Search::Command(command) => self.positions(|l| l.contains(command)).pop(),
            // 重複したラベルは、後から定義されたほうを示す
            Search::Label(name) => {
                let label = format!("\\label{{{name}}}");
                self.positions(|l| l.contains(&label)).pop()
            }
            Search::File(name) => {
                let stem = Path::new(name).with_extension("");
                self.first(|l| in_braces(l, name))
                    .or_else(|| self.first(|l| in_braces(l, &stem.to_string_lossy())))
            }
            Search::Argument(text) => {
                let start = argument_start(text);
                ARGUMENT_LENGTHS
                    .rev()
                    .filter(|&n| n <= start.len())
                    .find_map(|n| {
                        let part: String = start[..n].iter().collect();
                        // 引数の始まりの括弧があるところを優先する
                        let with_brace = format!("{{{part}");
                        self.first(|l| without_spaces(l).contains(&with_brace))
                            .or_else(|| self.first(|l| without_spaces(l).contains(&part)))
                    })
            }
        }
    }

    fn load(&mut self) {
        for path in &self.files {
            self.lines.entry(path.clone()).or_insert_with(|| {
                let bytes = fs::read(path).unwrap_or_default();
                String::from_utf8_lossy(&bytes)
                    .lines()
                    .map(|l| strip_comment(l).to_string())
                    .collect()
            });
        }
    }

    fn first(&self, matches: impl Fn(&str) -> bool) -> Option<(PathBuf, u32)> {
        self.positions(matches).into_iter().next()
    }

    /// 条件に合う行（ファイルが読み込まれた順）
    fn positions(&self, matches: impl Fn(&str) -> bool) -> Vec<(PathBuf, u32)> {
        let mut found = Vec::new();
        for path in &self.files {
            for (i, line) in self.lines[path].iter().enumerate() {
                if matches(line) {
                    found.push((path.clone(), i as u32 + 1));
                }
            }
        }
        found
    }
}

fn strip_comment(line: &str) -> &str {
    let bytes = line.as_bytes();
    let end = (0..bytes.len())
        .find(|&i| bytes[i] == b'%' && (i == 0 || bytes[i - 1] != b'\\'))
        .unwrap_or(line.len());
    &line[..end]
}

fn without_spaces(text: &str) -> String {
    text.chars().filter(|c| !c.is_whitespace()).collect()
}

/// `{a,name,b}` のように、括弧の中の項目として書かれているか
fn in_braces(line: &str, name: &str) -> bool {
    line.split('{').skip(1).any(|part| {
        part.split('}')
            .next()
            .unwrap_or_default()
            .split(',')
            .any(|item| item.trim().trim_start_matches("./") == name)
    })
}

/// `@article{key,` のように、文献の項目が始まる行か（BibTeX はキーの大文字と小文字を区別しない）
fn is_entry(line: &str, key: &str) -> bool {
    line.trim_start().starts_with('@')
        && line.split_once('{').is_some_and(|(_, rest)| {
            let name = rest.split(',').next().unwrap_or_default();
            name.trim().eq_ignore_ascii_case(key)
        })
}

/// 閉じ忘れた引数の始まりの文字（空白と、最初の段落の終わりより後ろを除く）
fn argument_start(text: &str) -> Vec<char> {
    let text = text.trim_start().trim_start_matches('{');
    let end = ["\\par ", "\\ETC."]
        .iter()
        .filter_map(|mark| text.find(mark))
        .min()
        .unwrap_or(text.len());
    without_spaces(&text[..end]).chars().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 引数の始まりを取り出す() {
        let start = |s: &str| argument_start(s).into_iter().collect::<String>();
        assert_eq!(
            start("{閉じていない見出し\\par 本文です。\\end {document} "),
            "閉じていない見出し"
        );
        assert_eq!(start("{2$ の括弧\\frac \\ETC."), "2$の括弧\\frac");
        assert_eq!(start(" a &= b \\\\ "), "a&=b\\\\");
    }

    #[test]
    fn 括弧の中の名前() {
        assert!(in_braces(r"\usepackage[a4]{geometry, xcolor}", "xcolor"));
        assert!(in_braces(r"\input{./章/第1章}", "章/第1章"));
        assert!(!in_braces(r"\usepackage{xcolor-extra}", "xcolor"));
        assert!(!in_braces("xcolor の説明", "xcolor"));
    }

    #[test]
    fn 文献の始まり() {
        assert!(is_entry("@article{yamada2020,", "yamada2020"));
        assert!(is_entry(" @Book { Yamada , title = {題名},", "yamada"));
        assert!(!is_entry("@article{yamada2020b,", "yamada2020"));
        assert!(!is_entry("  title = {yamada2020},", "yamada2020"));
    }

    #[test]
    fn コメントを除く() {
        assert_eq!(strip_comment(r"50\% です % \label{a}"), r"50\% です ");
        assert_eq!(strip_comment("% 全部"), "");
    }
}
