//! 日本語化の辞書（`resources/errors_ja.toml`）。上から順に見て、最初に合った規則を使う。

use std::sync::LazyLock;

use regex::{Captures, Regex};
use serde::Deserialize;

use super::Problem;
use super::locate::Located;

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Rule {
    /// 本文（「LaTeX Error: 」などの前置きを除いたもの）に対する正規表現
    #[serde(deserialize_with = "regex_field")]
    pattern: Regex,
    /// `$1` などは正規表現の括弧に置き換わる
    #[serde(default)]
    title: String,
    hint: Option<String>,
    /// エラーが起きた命令を「問題のコマンド」として見せる
    #[serde(default)]
    show_token: bool,
    /// 表示しない（ほかのメッセージのまとめなど）
    #[serde(default)]
    skip: bool,
}

#[derive(Debug, Deserialize)]
struct Dictionary {
    rule: Vec<Rule>,
}

fn regex_field<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Regex, D::Error> {
    let pattern = String::deserialize(d)?;
    Regex::new(&pattern).map_err(serde::de::Error::custom)
}

static DICTIONARY: LazyLock<Dictionary> = LazyLock::new(|| {
    toml::from_str(include_str!("../../resources/errors_ja.toml"))
        .expect("errors_ja.toml を読めません")
});
static PLACEHOLDER: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\$(\d)").unwrap());

/// 日本語のタイトルとヒントを付ける。表示しないものは None、辞書に無いものは原文のまま
pub fn translate(located: Located) -> Option<Problem> {
    let Located { message: m, place } = located;
    let rule = DICTIONARY
        .rule
        .iter()
        .find_map(|r| r.pattern.captures(&m.text).map(|c| (r, c)));
    let untranslated = rule.is_none();
    let (title, hint, token) = match rule {
        Some((r, _)) if r.skip => return None,
        Some((r, c)) => (
            expand(&r.title, &c),
            r.hint.as_ref().map(|h| expand(h, &c)),
            m.token.filter(|_| r.show_token),
        ),
        None => (m.text.clone(), None, None),
    };
    Some(Problem {
        severity: m.severity,
        source: m.source,
        file: place.file.map(|f| f.to_string_lossy().into_owned()),
        line: place.line,
        title,
        hint,
        token,
        near: m.near,
        raw: m.raw,
        untranslated,
    })
}

/// `$1` などを正規表現の括弧に置き換える（文章の中の「$...$」はそのまま残す）
fn expand(text: &str, captures: &Captures) -> String {
    PLACEHOLDER
        .replace_all(text, |c: &Captures| {
            let n: usize = c[1].parse().unwrap();
            captures.get(n).map_or("", |m| m.as_str()).to_string()
        })
        .into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 辞書を読めて_番号は正規表現の括弧にある() {
        for rule in &DICTIONARY.rule {
            assert!(rule.skip || !rule.title.is_empty(), "{}", rule.pattern);
            for text in [Some(&rule.title), rule.hint.as_ref()]
                .into_iter()
                .flatten()
            {
                for c in PLACEHOLDER.captures_iter(text) {
                    let n: usize = c[1].parse().unwrap();
                    assert!(n < rule.pattern.captures_len(), "{}: ${n}", rule.pattern);
                }
            }
        }
    }

    #[test]
    fn 数式の記号は置き換えない() {
        let re = Regex::new("(a)(b)?").unwrap();
        let c = re.captures("a").unwrap();
        assert_eq!(
            expand("「$1」を $...$ で囲む$2", &c),
            "「a」を $...$ で囲む"
        );
    }
}
