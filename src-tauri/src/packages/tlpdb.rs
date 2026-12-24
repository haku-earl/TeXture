//! TeX Live のデータベース `texlive.tlpdb` を読む（SPEC.md §4.9）。
//! 空行で区切られたかたまりが 1 つのパッケージで、各行は「項目名 値」。改行は環境によって CRLF のことがある。

use std::path::PathBuf;
use std::process::{Command, Stdio};

use crate::build::runner::detach;

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Entry {
    pub name: String,
    /// CTAN での名前。TeX Live の名前と違うときだけ書かれている
    pub catalogue: Option<String>,
    pub caption: String,
    pub description: String,
    pub topics: Vec<String>,
    /// 似たパッケージとして CTAN に登録されているもの
    pub also: Vec<String>,
    /// TeX Live の更新番号。大きいほど新しい
    pub revision: u32,
    /// 入っている .sty と .cls（拡張子なし）
    pub styles: Vec<String>,
    pub classes: Vec<String>,
}

pub fn parse(text: &str) -> Vec<Entry> {
    let mut entries = Vec::new();
    let mut entry = Entry::default();
    let mut category = "";
    let mut in_runfiles = false;
    // 最後のかたまりも空行で終わらせる
    for line in text.lines().chain([""]) {
        if line.is_empty() {
            // 「名前.windows」のような実行ファイルと、分類用のまとまり（collection- など）は除く
            if !entry.name.is_empty()
                && !entry.name.contains('.')
                && matches!(category, "Package" | "ConTeXt" | "TLCore")
            {
                entries.push(std::mem::take(&mut entry));
            }
            entry = Entry::default();
            category = "";
            in_runfiles = false;
            continue;
        }
        if let Some(file) = line.strip_prefix(' ') {
            if in_runfiles {
                add_file(&mut entry, file);
            }
            continue;
        }
        let (key, value) = line.split_once(' ').unwrap_or((line, ""));
        in_runfiles = key == "runfiles";
        let words = || value.split_whitespace().map(str::to_string).collect();
        match key {
            "name" => entry.name = value.to_string(),
            "category" => category = value,
            "catalogue" => entry.catalogue = Some(value.to_string()),
            "shortdesc" => entry.caption = value.to_string(),
            "longdesc" => {
                if !entry.description.is_empty() {
                    entry.description.push(' ');
                }
                entry.description.push_str(value);
            }
            // 同じ分類が 2 回書かれているものがある
            "catalogue-topics" => {
                for topic in value.split_whitespace() {
                    if !entry.topics.iter().any(|t| t == topic) {
                        entry.topics.push(topic.to_string());
                    }
                }
            }
            "catalogue-also" => entry.also = words(),
            "revision" => entry.revision = value.parse().unwrap_or(0),
            _ => {}
        }
    }
    entries
}

fn add_file(entry: &mut Entry, file: &str) {
    let name = file.rsplit('/').next().unwrap_or(file);
    if let Some(style) = name.strip_suffix(".sty") {
        // 「array-2023-11-01.sty」のような、古い版を残したものは除く
        if !is_dated(style) {
            entry.styles.push(style.to_string());
        }
    } else if let Some(class) = name.strip_suffix(".cls")
        && !is_dated(class)
    {
        entry.classes.push(class.to_string());
    }
}

fn is_dated(name: &str) -> bool {
    let tail: Vec<&str> = name.rsplit('-').take(3).collect();
    let numbers = |s: &&&str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    name.contains('-')
        && (tail.iter().filter(numbers).count() == 3
            || tail[0].len() == 4 && tail[0].starts_with("20") && numbers(&&tail[0]))
}

/// kpsewhich に登録されているフォルダ
fn folder(variable: &str) -> Option<PathBuf> {
    let mut command = Command::new("kpsewhich");
    command
        .arg(format!("-var-value={variable}"))
        .stdin(Stdio::null());
    detach(&mut command);
    let output = command.output().ok()?;
    let path = String::from_utf8_lossy(&output.stdout).trim().to_string();
    (!path.is_empty()).then(|| PathBuf::from(path))
}

fn database_in(root: PathBuf) -> Option<PathBuf> {
    let path = root.join("tlpkg").join("texlive.tlpdb");
    path.is_file().then_some(path)
}

/// データベースの場所。TeX Live でなければ None
pub fn locate() -> Option<PathBuf> {
    database_in(folder("SELFAUTOPARENT")?)
}

/// 利用者のフォルダ（TEXMFHOME）
pub fn user_tree() -> Option<PathBuf> {
    folder("TEXMFHOME")
}

/// `tlmgr --usermode` で入れたもののデータベース。まだ入れたことが無ければ None
pub fn user_database() -> Option<PathBuf> {
    database_in(user_tree()?)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "name 00texlive.config\ncategory TLCore\n\nname foo\ncategory Package\nrevision 123\ncatalogue latex-foo\nshortdesc Coloured boxes\nlongdesc First line\nlongdesc second line\ndocfiles size=1\n texmf-dist/doc/latex/foo/doc.sty\nrunfiles size=2\n texmf-dist/tex/latex/foo/foo.sty\n texmf-dist/tex/latex/foo/foo-2020-01-02.sty\n texmf-dist/tex/latex/foo/foo-2021.sty\n texmf-dist/tex/latex/foo/foo-ja.cls\ncatalogue-also bar baz\ncatalogue-topics boxing decoration boxing\n\nname foo.windows\ncategory Package\n\nname collection-x\ncategory Collection\nshortdesc c\n\nname last\ncategory ConTeXt\n";

    #[test]
    fn かたまりごとに読む() {
        let found = parse(SAMPLE);
        assert_eq!(
            found.iter().map(|e| e.name.as_str()).collect::<Vec<_>>(),
            ["foo", "last"]
        );
        let foo = &found[0];
        assert_eq!(foo.catalogue.as_deref(), Some("latex-foo"));
        assert_eq!(foo.caption, "Coloured boxes");
        assert_eq!(foo.description, "First line second line");
        assert_eq!(foo.topics, ["boxing", "decoration"]);
        assert_eq!(foo.also, ["bar", "baz"]);
        assert_eq!(foo.revision, 123);
        // 説明書のフォルダのものと、日付の付いた古い版は入れない
        assert_eq!(foo.styles, ["foo"]);
        assert_eq!(foo.classes, ["foo-ja"]);
    }

    #[test]
    fn 改行が_crlf_でも同じ() {
        assert_eq!(parse(&SAMPLE.replace('\n', "\r\n")), parse(SAMPLE));
    }

    #[test]
    fn 壊れた内容でも止まらない() {
        assert!(parse("").is_empty());
        assert!(parse("name\ncategory Package\n\n x\n").is_empty());
    }
}
