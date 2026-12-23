//! ビルドのログから、エラーと警告を取り出して日本語にする（SPEC.md §4.6）。
//!
//! - `tex_log`: TeX の `.log` を読む（折り返しをつなぎ、エラー・警告・体裁の問題を取り出す）
//! - `output`: ビルドの出力から、latexmk・dvipdfmx・BibTeX のメッセージを取り出す
//! - `locate`: 行番号の無いメッセージの場所を、ソースの文字列から探す
//! - `dictionary`: `errors_ja.toml` で日本語のタイトルとヒントを付ける
//!
//! TeX のエラーと警告を出力ではなく `.log` から読むのは、最後の実行の分だけが残るため
//! （出力には、1 回目の実行での「未定義の参照」など、もう解決したものも含まれる）。
//!
//! latexmk は、変わっていないものについては BibTeX や dvipdfmx を動かさない。そのときも問題は
//! 残っているので、BibTeX は `.blg` から読み、ログを残さないものは前のビルドから引き継ぐ。

mod dictionary;
mod locate;
mod output;
#[cfg(test)]
mod tests;
mod tex_log;

use std::path::Path;

use serde::Serialize;

pub use locate::Search;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Error,
    Warning,
    /// 体裁の問題（Overfull / Underfull）
    Layout,
}

/// 問題パネルとエディタの波線に出す 1 件
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Problem {
    pub severity: Severity,
    /// メッセージを出したもの（"LaTeX"、パッケージ名、"dvipdfmx" など）
    pub source: String,
    /// 絶対パス。分からなければ None
    pub file: Option<String>,
    /// 1 から数えた行
    pub line: Option<u32>,
    pub title: String,
    pub hint: Option<String>,
    /// 問題のコマンド
    pub token: Option<String>,
    /// 行の中でエラーになったところまでの文字列（行の中の位置を決めるのに使う）
    pub near: Option<String>,
    /// 原文
    pub raw: String,
    /// 辞書に無く、原文のままのもの
    pub untranslated: bool,
}

impl Problem {
    /// 原文のほかは同じか
    fn is_same(&self, other: &Problem) -> bool {
        self.severity == other.severity
            && self.title == other.title
            && self.file == other.file
            && self.line == other.line
            && self.near == other.near
    }
}

/// ログから取り出したままのメッセージ（日本語にする前）
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Message {
    pub severity: Severity,
    pub source: String,
    /// ログに書かれたファイル名。最後がメッセージの出たファイルで、その前は読み込み元（外側から）。
    /// 利用者のファイルはビルドしたフォルダからの相対パス、パッケージなどは絶対パスになる
    pub files: Vec<String>,
    pub line: Option<u32>,
    /// 1 行にまとめた本文（「LaTeX Error: 」などの前置きを除く）
    pub text: String,
    pub token: Option<String>,
    pub near: Option<String>,
    pub raw: String,
    /// 行番号が無いか、利用者のファイルを指していないときに、ソースから場所を探す手がかり
    pub search: Option<Search>,
}

/// ビルドが残したもの
#[derive(Debug, Default)]
pub struct Build<'a> {
    /// TeX の `.log` の中身（無ければ空）
    pub log: &'a [u8],
    /// BibTeX の `.blg` の中身（無ければ空）
    pub blg: &'a [u8],
    /// latexmk の出力の行
    pub output: &'a [String],
    /// 失敗で終わったか
    pub failed: bool,
    /// このビルドで `.log` と PDF が更新されたか
    pub log_updated: bool,
    pub pdf_updated: bool,
}

/// ビルドの結果を調べる。`cwd` はビルドしたフォルダ。`kept` は同じ文書の前のビルドから引き継いだメッセージで、次のビルドの分に置き換わる
pub fn analyze(cwd: &Path, build: &Build, kept: &mut Vec<Message>) -> Vec<Problem> {
    let parsed = tex_log::parse(build.log);
    let mut messages = parsed.messages;
    let mut inputs = parsed.inputs;
    let mut tools = output::parse(build.output);

    let from_latexmk = |m: &Message| m.source == "latexmk";
    let from_dvipdfmx = |m: &Message| m.source.ends_with("dvipdfmx");
    let previous = std::mem::take(kept);
    if !build.log_updated && !tools.messages.iter().any(from_latexmk) {
        let kept = previous.iter().filter(|m| from_latexmk(m)).cloned();
        tools.messages.extend(kept);
    }
    if !build.pdf_updated && !tools.messages.iter().any(from_dvipdfmx) {
        let kept = previous.into_iter().filter(from_dvipdfmx);
        tools.messages.extend(kept);
    }
    *kept = tools.messages.clone();

    // .bib が見つからないときは BibTeX が動かないので、残っている .blg は古い
    if !tools.ran_bibtex && !tools.messages.iter().any(from_latexmk) && uses_bibtex(build.log) {
        let lines: Vec<String> = String::from_utf8_lossy(build.blg)
            .lines()
            .map(str::to_string)
            .collect();
        let bibtex = output::parse(&lines);
        tools.messages.extend(bibtex.messages);
        tools.databases = bibtex.databases;
    }
    messages.extend(tools.messages);
    inputs.extend(tools.databases);
    // TeX や dvipdfmx のエラーが 1 つも無いのに失敗したら、latexmk の出力の終わりを見せる
    if build.failed && !messages.iter().any(|m| m.severity == Severity::Error) {
        messages.push(output::unknown_failure(build.output));
    }

    let mut problems: Vec<Problem> = Vec::new();
    for message in locate::locate(messages, &inputs, cwd) {
        let Some(problem) = dictionary::translate(message) else {
            continue;
        };
        // 1 つの原因から、同じ場所に同じメッセージが続けて出ることがある
        if !problems.iter().any(|p| p.is_same(&problem)) {
            problems.push(problem);
        }
    }
    problems.sort_by_key(|p| p.severity);
    problems
}

/// 文献の一覧（.bbl）を読もうとしたか。名前は折り返しで分かれていることがある
fn uses_bibtex(log: &[u8]) -> bool {
    let log: Vec<u8> = log
        .iter()
        .copied()
        .filter(|b| !b"\r\n".contains(b))
        .collect();
    log.windows(4).any(|w| w == b".bbl")
}
