//! 補完のために読むファイル（SPEC.md §4.4）。
//! ルートファイルから `\input` などを辿った全ファイルと、ファイル名の補完に使うフォルダ内の一覧。
//! 中身の解析（定義・ラベルの抽出）はフロントエンド（`src/lib/editor/completion/`）で行う。

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use regex::Regex;
use serde::Serialize;

use crate::commands::fs::decode_text;
use crate::project::{normalize, read_lossy, strip_comment};

/// 辿るファイル数の上限（循環は別に防いでいる。巨大なフォルダでの保険）
const MAX_SOURCES: usize = 1000;
/// ファイル名の補完で潜る深さと、返す数の上限
const LIST_DEPTH: usize = 6;
const LIST_LIMIT: usize = 5000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SourceFile {
    pub path: String,
    pub text: String,
}

/// 別のファイルを読み込む命令。(命令, 引数の中身 か 括弧の無い `\input name`)
static INCLUDE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"\\(input|include|subfile|subfileinclude|bibliography|addbibresource|usepackage|RequirePackage|documentclass|LoadClass)(?:\s*\[[^\]]*\])?(?:\s*\{([^{}]*)\}|\s+([^\s{}\\\[]+))",
    )
    .unwrap()
});

/// 命令が読むファイルの拡張子
fn extension(command: &str) -> &'static str {
    match command {
        "bibliography" | "addbibresource" => "bib",
        "usepackage" | "RequirePackage" => "sty",
        "documentclass" | "LoadClass" => "cls",
        _ => "tex",
    }
}

/// 本文が読み込むファイル名と、その拡張子
fn includes(text: &str) -> Vec<(String, &'static str)> {
    // 引数が複数行にわたることがある（\usepackage{a,\n b}）ので、コメントを除いてつなぐ
    let code: String = text
        .lines()
        .map(strip_comment)
        .collect::<Vec<_>>()
        .join("\n");
    INCLUDE
        .captures_iter(&code)
        .flat_map(|c| {
            let ext = extension(&c[1]);
            let names = c.get(2).or(c.get(3)).map_or("", |m| m.as_str());
            names
                .split(',')
                .map(|n| n.trim().trim_matches('"').to_string())
                .filter(|n| !n.is_empty() && !n.contains('#'))
                .map(|n| (n, ext))
                .collect::<Vec<_>>()
        })
        .collect()
}

/// `name` をルートのフォルダ、次に読み込んだ側のファイルのフォルダから探す（TeX と同じく拡張子を補ったものが先）
fn find(name: &str, ext: &str, dirs: [&Path; 2]) -> Option<PathBuf> {
    dirs.iter().find_map(|dir| {
        let path = normalize(&dir.join(name));
        let mut with_ext = path.clone().into_os_string();
        with_ext.push(format!(".{ext}"));
        [PathBuf::from(with_ext), path]
            .into_iter()
            .find(|p| p.is_file())
    })
}

/// 大文字小文字だけが違う同じファイルを 2 度読まないためのキー
fn key(path: &Path) -> String {
    let text = path.to_string_lossy();
    if cfg!(windows) {
        text.to_lowercase()
    } else {
        text.into_owned()
    }
}

/// ルートファイルと、そこから読み込まれる .tex / .bib と、フォルダ内にある自作の .sty / .cls。
/// 読み込まれる順に並べる（TeX Live のパッケージはフォルダ内に無いので含まれない）
pub fn collect(root: &Path) -> Vec<SourceFile> {
    let base = root.parent().unwrap_or(Path::new(".")).to_path_buf();
    let mut seen = HashSet::from([key(root)]);
    let mut files = Vec::new();
    // 後で読むものを積む。先に書かれたものから処理するため逆順に積む
    let mut stack = vec![root.to_path_buf()];
    while let Some(path) = stack.pop() {
        if files.len() >= MAX_SOURCES {
            break;
        }
        let Some(text) = read_lossy(&path) else {
            continue;
        };
        if !path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("bib"))
        {
            let dir = path.parent().unwrap_or(&base);
            let next: Vec<PathBuf> = includes(&text)
                .iter()
                .filter_map(|(name, ext)| find(name, ext, [&base, dir]))
                .filter(|p| seen.insert(key(p)))
                .collect();
            stack.extend(next.into_iter().rev());
        }
        files.push(SourceFile {
            path: path.to_string_lossy().into_owned(),
            text: text.trim_start_matches('\u{feff}').replace("\r\n", "\n"),
        });
    }
    files
}

/// ファイル名の補完に出す拡張子（\input と \includegraphics と \bibliography で使うもの）
const LISTED: [&str; 11] = [
    "tex", "tikz", "pgf", "bib", "sty", "cls", "pdf", "png", "jpg", "jpeg", "eps",
];

/// `folder` 以下のファイル（浅いものから、名前順）。`.` で始まるフォルダは見ない
pub fn list(folder: &Path) -> Vec<String> {
    walk(folder, &LISTED)
        .iter()
        .map(|p| p.to_string_lossy().into_owned())
        .collect()
}

/// フォルダ全体の検索で読む拡張子（エディタで開けるもの）
const SEARCHED: [&str; 5] = ["tex", "bib", "sty", "cls", "tikz"];
/// これより大きいファイルは検索しない（データを .tex に書き出したものなど）
const SEARCH_MAX_BYTES: u64 = 4 * 1024 * 1024;

/// フォルダ全体の検索のために読んだファイル
#[derive(Debug, Serialize)]
pub struct FolderTexts {
    pub files: Vec<SourceFile>,
    /// UTF-8 でないか大きすぎて、検索できないファイル
    pub skipped: Vec<String>,
}

pub fn texts(folder: &Path) -> FolderTexts {
    let mut found = FolderTexts {
        files: Vec::new(),
        skipped: Vec::new(),
    };
    for path in walk(folder, &SEARCHED) {
        let name = path.to_string_lossy().into_owned();
        let small = fs::metadata(&path).is_ok_and(|m| m.len() <= SEARCH_MAX_BYTES);
        let text = if small {
            fs::read(&path)
                .ok()
                .and_then(|bytes| decode_text(&bytes).ok())
        } else {
            None
        };
        match text {
            Some(file) => found.files.push(SourceFile {
                path: name,
                text: file.text,
            }),
            None => found.skipped.push(name),
        }
    }
    found
}

fn walk(folder: &Path, extensions: &[&str]) -> Vec<PathBuf> {
    let mut found = Vec::new();
    let mut level = vec![folder.to_path_buf()];
    for _ in 0..=LIST_DEPTH {
        let mut next = Vec::new();
        for dir in &level {
            let Ok(entries) = fs::read_dir(dir) else {
                continue;
            };
            let mut paths: Vec<PathBuf> = entries
                .flatten()
                .filter(|e| !e.file_name().to_string_lossy().starts_with('.'))
                .map(|e| e.path())
                .collect();
            paths.sort();
            for path in paths {
                if path.is_dir() {
                    next.push(path);
                } else if path
                    .extension()
                    .is_some_and(|e| extensions.iter().any(|l| e.eq_ignore_ascii_case(l)))
                {
                    found.push(path);
                    if found.len() >= LIST_LIMIT {
                        return found;
                    }
                }
            }
        }
        level = next;
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(dir: &Path, name: &str, text: &str) -> PathBuf {
        let path = dir.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, text).unwrap();
        path
    }

    fn names(dir: &Path, files: &[String]) -> Vec<String> {
        files
            .iter()
            .map(|p| {
                Path::new(p)
                    .strip_prefix(dir)
                    .unwrap()
                    .to_string_lossy()
                    .replace('\\', "/")
            })
            .collect()
    }

    fn collected(dir: &Path, root: &Path) -> Vec<String> {
        let paths: Vec<String> = collect(root).into_iter().map(|f| f.path).collect();
        names(dir, &paths)
    }

    #[test]
    fn 読み込む命令を取り出す() {
        let text = "\\documentclass[a4paper]{mycls}\n\\usepackage{amsmath, % 数式\n  myboxes}\n\\input{章/第1章} \\input chap2\n% \\input{comment}\n\\include{a}\\bibliography{x,y}\\addbibresource[glob]{z.bib}\n\\newcommand{\\in}[1]{\\input{#1}}\\inputx{no}";
        let got = includes(text);
        let expected = [
            ("mycls", "cls"),
            ("amsmath", "sty"),
            ("myboxes", "sty"),
            ("章/第1章", "tex"),
            ("chap2", "tex"),
            ("a", "tex"),
            ("x", "bib"),
            ("y", "bib"),
            ("z.bib", "bib"),
        ];
        let got: Vec<(&str, &str)> = got.iter().map(|(n, e)| (n.as_str(), *e)).collect();
        assert_eq!(got, expected);
    }

    #[test]
    fn ルートから読み込まれるファイルを順に集める() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let root = write(
            dir,
            "main.tex",
            "\\usepackage{amsmath,style/枠}\\input{章/第1章}\\input{章/第2章.tex}\\bibliography{refs}",
        );
        write(dir, "style/枠.sty", "\\newtcolorbox{notice}{}");
        // 循環と、読み込んだ側のフォルダからの相対（TeX では読めないが、subfiles などのために見る）
        write(dir, "章/第1章.tex", "\\input{main}\\input{節1}");
        write(dir, "章/節1.tex", "節\r\n二行目");
        write(dir, "章/第2章.tex", "二章");
        write(dir, "refs.bib", "@book{a, note = {\\input{使わない}}}");
        write(dir, "使わない.tex", "");

        assert_eq!(
            collected(dir, &root),
            [
                "main.tex",
                "style/枠.sty",
                "章/第1章.tex",
                "章/節1.tex",
                "章/第2章.tex",
                "refs.bib"
            ]
        );
        assert_eq!(collect(&root)[3].text, "節\n二行目");
    }

    #[test]
    fn 点を含む名前にも拡張子を補う() {
        let tmp = tempfile::tempdir().unwrap();
        let root = write(tmp.path(), "main.tex", "\\input{v1.2}");
        write(tmp.path(), "v1.2.tex", "");
        assert_eq!(collected(tmp.path(), &root), ["main.tex", "v1.2.tex"]);
    }

    #[test]
    fn ファイルの一覧は浅いものから並ぶ() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        for name in ["図/b.PNG", "図/深い/c.pdf", "a.tex", "a.aux", ".git/x.tex"] {
            write(dir, name, "");
        }
        assert_eq!(
            names(dir, &list(dir)),
            ["a.tex", "図/b.PNG", "図/深い/c.pdf"]
        );
    }

    #[test]
    fn フォルダ全体のテキストを読む_読めないものは知らせる() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "main.tex", "一行目\r\n二行目");
        write(dir.path(), "章/第1章.tex", "本文");
        write(dir.path(), "図.pdf", "x");
        fs::write(dir.path().join("sjis.tex"), [0x82, 0xa0]).unwrap();
        let found = texts(dir.path());
        let texts: Vec<_> = found.files.iter().map(|f| f.text.as_str()).collect();
        assert_eq!(texts, ["一行目\n二行目", "本文"]);
        assert_eq!(found.skipped.len(), 1);
        assert!(found.skipped[0].ends_with("sjis.tex"));
    }
}
