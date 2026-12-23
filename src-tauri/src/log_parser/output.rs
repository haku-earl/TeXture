//! latexmk の出力から、dvipdfmx・BibTeX・latexmk 自身のメッセージを取り出す。
//! BibTeX が何度か動いたら、最後の実行の分だけを使う（dvipdfmx は 1 度しか動かない。また、
//! メッセージが標準エラーに出るため、latexmk の「Running …」との順序は決まらない）。

use std::sync::LazyLock;

use regex::Regex;

use super::{Message, Search, Severity};

static DVIPDFMX: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(x?dvipdfmx):(warning|fatal): (.*)$").unwrap());
/// BibTeX が問題を見つけた場所。警告では「--line …」、.aux を読み終えたときは行が無い
static BIBTEX_PLACE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(.*?)---?(?:line (\d+) of|while reading) file (.+)$").unwrap());
/// BibTeX が始めに出す行（「This is upBibTeX, Version …」）
static BIBTEX_START: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^This is \S*BibTeX\S*, ").unwrap());
static MISSING_IMAGE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"Could not find file: (.+)$").unwrap());

/// dvips 用の命令（PostScript）。dvipdfmx は読めない
static POSTSCRIPT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(?:Unknown token |Unparsed material at end of special|Interpreting PS code failed|Interpreting special command ps:)").unwrap()
});
static INPUT_CODE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"No character mapping[\s\S]*UTF16[\s\S]*input str: <([0-9a-f]+)>").unwrap()
});

static DATABASE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^Database file #\d+: (.+)$").unwrap());
/// BibTeX のメッセージに書かれた文献のキー（「empty title in key」「… for entry key」など）。
/// キーを書き忘れた文献では空になる
static BIBTEX_ENTRY: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r#"(?: in | for | for entry |--entry ")(\S*?)(?:" refers to .*|'s crossref of .*| to crossref .*)?$"#,
    )
    .unwrap()
});
static BIBTEX_FILE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(?:I couldn't open \w+ file|This database file appears more than once:) (.+)$")
        .unwrap()
});
static BIBTEX_CITATION: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^Case mismatch error between cite keys (\S+) and ").unwrap());

/// 失敗の理由が分からないときに見せる、出力の終わりの行数
const TAIL_LINES: usize = 15;

/// フォントに無い文字の UTF-16 のバイト列。dvipdfmx は最後の 1 バイトを落とすことがあり、
/// 1 バイトだけでは文字を絞れない
fn character_code(raw: &str) -> Option<Vec<u8>> {
    let hex = &INPUT_CODE.captures(raw)?[1];
    let code: Vec<u8> = (0..hex.len() / 2)
        .filter_map(|i| u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16).ok())
        .collect();
    (code.len() >= 2).then_some(code)
}

fn message(severity: Severity, source: &str, text: &str, raw: String) -> Message {
    Message {
        severity,
        source: source.to_string(),
        files: Vec::new(),
        line: None,
        text: text.trim().to_string(),
        token: None,
        near: None,
        raw,
        search: None,
    }
}

/// `output[i]` から始まる BibTeX のメッセージと、その次の行の番号
fn bibtex(output: &[String], i: usize) -> Option<(Message, usize)> {
    let (severity, body) = match output[i].strip_prefix("Warning--") {
        Some(text) => (Severity::Warning, text),
        None => (Severity::Error, output[i].as_str()),
    };
    let next = output.get(i + 1).map_or("", String::as_str);
    let mut end = i + 1;
    let mut text = body.to_string();
    let mut place = BIBTEX_PLACE.captures(body);
    if let Some(c) = &place {
        text = c[1].to_string();
    } else if body.contains("--entry ") && next.starts_with("refers to entry ") {
        text = format!("{body} {next}");
        end += 1;
    } else {
        // 場所が次の行に書かれるもの。「while executing」はスタイル（.bst）の中の場所
        place = BIBTEX_PLACE
            .captures(next)
            .filter(|c| c[1].is_empty() || &c[1] == "while executing");
        if place.is_some() {
            end += 1;
        } else if severity == Severity::Error {
            return None;
        }
    }
    // 読んでいた行が「 : 」に続けて書かれる
    while output.get(end).is_some_and(|l| l.starts_with(" : ")) {
        end += 1;
    }

    let mut m = message(severity, "BibTeX", &text, output[i..end].join("\n"));
    match place {
        Some(c) if c[3].ends_with(".bib") => {
            m.files.push(c[3].to_string());
            m.line = c.get(2).and_then(|n| n.as_str().parse().ok());
        }
        // .aux や .bst は利用者が直すものではないので、もとの場所をソースから探す
        _ => m.search = bibtex_search(&text),
    }
    Some((m, end))
}

fn bibtex_search(text: &str) -> Option<Search> {
    let name = |re: &Regex| re.captures(text).map(|c| c[1].to_string());
    match text {
        "I found no \\citation commands"
        | "I found no \\bibstyle command"
        | "Illegal, another \\bibdata command" => Some(Search::Command("\\bibliography{")),
        "I found no \\bibdata command" | "Illegal, another \\bibstyle command" => {
            Some(Search::Command("\\bibliographystyle{"))
        }
        _ => name(&BIBTEX_FILE)
            .map(Search::File)
            .or_else(|| name(&BIBTEX_CITATION).map(Search::Citation))
            .or_else(|| name(&BIBTEX_ENTRY).map(Search::Entry)),
    }
}

#[derive(Debug, Default)]
pub struct Parsed {
    pub messages: Vec<Message>,
    /// 読み込まれた .bib ファイル
    pub databases: Vec<String>,
    /// BibTeX が動いたか
    pub ran_bibtex: bool,
}

/// latexmk の出力か、BibTeX の `.blg`（出力と同じ形）を読む
pub fn parse(output: &[String]) -> Parsed {
    let mut found: Vec<Message> = Vec::new();
    let mut databases: Vec<String> = Vec::new();
    let mut ran_bibtex = false;
    let mut i = 0;
    while i < output.len() {
        let line = output[i].as_str();
        i += 1;
        if BIBTEX_START.is_match(line) {
            ran_bibtex = true;
            found.retain(|m| m.source != "BibTeX");
        } else if let Some(c) = DATABASE.captures(line) {
            if !databases.iter().any(|d| *d == c[1]) {
                databases.push(c[1].to_string());
            }
        } else if let Some(c) = DVIPDFMX.captures(line) {
            // 詳しい内容が字下げして続く（「 CMap name: …」など）
            let start = i - 1;
            while output.get(i).is_some_and(|l| l.starts_with(' ')) {
                i += 1;
            }
            let severity = match &c[2] {
                "fatal" => Severity::Error,
                _ => Severity::Warning,
            };
            let mut m = message(severity, &c[1], &c[3], output[start..i].join("\n"));
            m.search = MISSING_IMAGE
                .captures(&m.text)
                .map(|c| Search::File(c[1].to_string()))
                .or_else(|| character_code(&m.raw).map(Search::Character))
                .or_else(|| {
                    POSTSCRIPT
                        .is_match(&m.text)
                        .then_some(Search::Command("\\documentclass"))
                });
            found.push(m);
        } else if let Some((m, end)) = bibtex(output, i - 1) {
            i = end;
            found.push(m);
        } else if line == "Bib file(s) not found in search path:" {
            // latex を動かすたびに出るので、同じものは 1 つにする
            while let Some(name) = output.get(i).and_then(|l| l.strip_prefix("  ")) {
                i += 1;
                let text = format!("Bib file not found: {name}");
                if found.iter().any(|m| m.text == text) {
                    continue;
                }
                let raw = format!("{line}\n  {name}");
                let mut m = message(Severity::Warning, "latexmk", &text, raw);
                m.search = Some(Search::File(name.to_string()));
                found.push(m);
            }
        } else if let Some(text) = line.strip_prefix("Latexmk: Could not find file ") {
            let text = format!("Could not find file {text}");
            found.push(message(Severity::Error, "latexmk", &text, line.to_string()));
        }
    }
    Parsed {
        messages: found,
        databases,
        ran_bibtex,
    }
}

/// 失敗したのに理由が見つからないときのエラー。原文は latexmk のまとめ（無ければ出力の終わり）
pub fn unknown_failure(output: &[String]) -> Message {
    let start = output
        .iter()
        .rposition(|l| l.starts_with("Collected error summary"))
        .unwrap_or(output.len().saturating_sub(TAIL_LINES));
    let raw = output[start..].join("\n").trim().to_string();
    message(Severity::Error, "latexmk", "Build failed", raw)
}
