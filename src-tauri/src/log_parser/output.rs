//! latexmk の出力から、dvipdfmx・BibTeX・latexmk 自身のメッセージを取り出す。
//! BibTeX が何度か動いたら、最後の実行の分だけを使う（dvipdfmx は 1 度しか動かない。また、
//! メッセージが標準エラーに出るため、latexmk の「Running …」との順序は決まらない）。

use std::sync::LazyLock;

use regex::Regex;

use super::{Message, Search, Severity};

static DVIPDFMX: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(x?dvipdfmx):(warning|fatal): (.*)$").unwrap());
static BIBTEX_ERROR: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(.*)---line (\d+) of file (.+)$").unwrap());
static RUNNING_BIBTEX: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^Running '\S*bibtex").unwrap());
static MISSING_IMAGE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"Could not find file: (.+)$").unwrap());

static DATABASE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^Database file #\d+: (.+)$").unwrap());
static EMPTY_FIELD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^empty .+ in (\S+)$").unwrap());

/// 失敗の理由が分からないときに見せる、出力の終わりの行数
const TAIL_LINES: usize = 15;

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

/// メッセージと、読み込まれた .bib ファイル
pub fn parse(output: &[String]) -> (Vec<Message>, Vec<String>) {
    let mut found: Vec<Message> = Vec::new();
    let mut databases: Vec<String> = Vec::new();
    let mut i = 0;
    while i < output.len() {
        let line = output[i].as_str();
        i += 1;
        if RUNNING_BIBTEX.is_match(line) {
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
                .map(|c| Search::File(c[1].to_string()));
            found.push(m);
        } else if let Some(c) = BIBTEX_ERROR.captures(line) {
            // 長い説明では「---line」が次の行に回る
            let previous = i.checked_sub(2).map_or("", |p| output[p].as_str());
            let mut m = if c[1].is_empty() {
                let raw = format!("{previous}\n{line}");
                message(Severity::Error, "BibTeX", previous, raw)
            } else {
                message(Severity::Error, "BibTeX", &c[1], line.to_string())
            };
            m.files.push(c[3].to_string());
            m.line = c[2].parse().ok();
            found.push(m);
        } else if let Some(text) = line.strip_prefix("Warning--") {
            let mut m = message(Severity::Warning, "BibTeX", text, line.to_string());
            m.search = EMPTY_FIELD
                .captures(text)
                .map(|c| Search::Entry(c[1].to_string()));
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
    (found, databases)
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
