//! 日本語の検索文を、辞書で英語の言葉に置き換える（SPEC.md §4.9）。

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
struct File {
    ignore: Vec<String>,
    words: Vec<(Vec<String>, Vec<String>)>,
}

pub struct Dictionary {
    words: HashMap<Vec<char>, Vec<String>>,
    ignore: HashSet<Vec<char>>,
    longest: usize,
}

/// 検索文の中の 1 つの言葉
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Word {
    /// 検索文に書かれていた言葉
    pub text: String,
    /// 探す英語の言葉（どれかに一致すればよい）
    pub terms: Vec<String>,
}

#[derive(Debug, Default, PartialEq, Eq, Serialize)]
pub struct Query {
    pub words: Vec<Word>,
    /// 辞書に無かった言葉
    pub unknown: Vec<String>,
}

/// 日本語の文字（漢字・カタカナ・長音）
fn is_content(c: char) -> bool {
    matches!(c, '\u{30a1}'..='\u{30fa}' | 'ー' | '々' | '\u{3400}'..='\u{9fff}' | '\u{f900}'..='\u{faff}')
}

/// 全角の英数字を半角に、大文字を小文字にする
fn normalize(text: &str) -> Vec<char> {
    text.chars()
        .map(|c| match c {
            '\u{ff01}'..='\u{ff5e}' => char::from_u32(c as u32 - 0xfee0).unwrap_or(c),
            '\u{3000}' => ' ',
            _ => c,
        })
        .flat_map(char::to_lowercase)
        .collect()
}

impl Dictionary {
    pub fn builtin() -> Self {
        Self::parse(include_str!("../../resources/pkg_synonyms_ja.toml"))
            .expect("pkg_synonyms_ja.toml の書式が正しくありません")
    }

    fn parse(text: &str) -> Result<Self, toml::de::Error> {
        let file: File = toml::from_str(text)?;
        let mut words: HashMap<Vec<char>, Vec<String>> = HashMap::new();
        for (japanese, english) in file.words {
            for word in japanese {
                words
                    .entry(normalize(&word))
                    .or_default()
                    .extend(english.iter().cloned());
            }
        }
        let ignore: HashSet<_> = file.ignore.iter().map(|w| normalize(w)).collect();
        let longest = words.keys().chain(&ignore).map(Vec::len).max().unwrap_or(0);
        Ok(Dictionary {
            words,
            ignore,
            longest,
        })
    }

    /// 左から順に、いちばん長く一致する言葉を取り出す
    pub fn read(&self, text: &str) -> Query {
        let chars = normalize(text);
        let mut query = Query::default();
        let mut unknown = String::new();
        let mut at = 0;
        while at < chars.len() {
            let limit = self.longest.min(chars.len() - at);
            let found = (1..=limit).rev().find_map(|len| {
                let key = &chars[at..at + len];
                // 英数字の途中では区切らない（"pdf" を "pdfpages" から取り出さない）
                let splits = |i: usize| {
                    i > 0
                        && i < chars.len()
                        && chars[i - 1].is_ascii_alphanumeric()
                        && chars[i].is_ascii_alphanumeric()
                };
                if splits(at) || splits(at + len) {
                    return None;
                }
                let terms = self.words.get(key);
                (terms.is_some() || self.ignore.contains(key)).then_some((len, terms))
            });
            if let Some((len, terms)) = found {
                flush(&mut unknown, &mut query);
                if let Some(terms) = terms {
                    push(
                        &mut query.words,
                        chars[at..at + len].iter().collect(),
                        terms.clone(),
                    );
                }
                at += len;
                continue;
            }
            let c = chars[at];
            if c.is_ascii_alphanumeric() {
                // 英語はそのまま探す
                flush(&mut unknown, &mut query);
                let end = (at..chars.len())
                    .find(|&i| !(chars[i].is_ascii_alphanumeric() || "-_.".contains(chars[i])))
                    .unwrap_or(chars.len());
                let word: String = chars[at..end].iter().collect();
                // 数字だけの言葉は、量を言っているだけのことが多い
                if !STOP.contains(&word.as_str()) && !word.bytes().all(|b| b.is_ascii_digit()) {
                    push(&mut query.words, word.clone(), vec![word]);
                }
                at = end;
                continue;
            }
            if is_content(c) {
                unknown.push(c);
            } else {
                flush(&mut unknown, &mut query);
            }
            at += 1;
        }
        flush(&mut unknown, &mut query);
        query
    }
}

const STOP: &[&str] = &[
    "a", "an", "and", "the", "of", "in", "with", "for", "to", "on", "by", "is", "i", "want", "how",
];

fn push(words: &mut Vec<Word>, text: String, terms: Vec<String>) {
    if !words.iter().any(|w| w.text == text) {
        words.push(Word { text, terms });
    }
}

fn flush(unknown: &mut String, query: &mut Query) {
    let word = std::mem::take(unknown);
    // 1 文字だけの残りは、活用や助数詞の切れ端のことが多い
    if word.chars().count() > 1 && !query.unknown.contains(&word) {
        query.unknown.push(word);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(text: &str) -> (Vec<String>, Vec<String>) {
        let q = Dictionary::builtin().read(text);
        (q.words.into_iter().map(|w| w.text).collect(), q.unknown)
    }

    #[test]
    fn 長い言葉を優先して取り出す() {
        assert_eq!(
            read("定理を色付きの枠で囲みたい").0,
            ["定理", "色付", "枠", "囲"]
        );
        // 「発表」の「表」を取り出さない
        assert_eq!(read("発表用のスライドを作りたい").0, ["発表用のスライド"]);
        assert!(read("記号を表示する").0.iter().all(|w| w != "表"));
    }

    #[test]
    fn 英語と全角文字と大文字() {
        assert_eq!(read("ＣＳＶから table を").0, ["csv", "table"]);
        // 途中では区切らない
        assert_eq!(read("pdfpages").0, ["pdfpages"]);
        assert_eq!(read("QRコードを載せたい").0, ["qrコード"]);
        assert_eq!(read("how to draw a tree").0, ["draw", "tree"]);
    }

    #[test]
    fn 辞書に無い言葉を知らせる() {
        let (words, unknown) = read("枠に恐竜を入れたい");
        assert_eq!(words, ["枠"]);
        assert_eq!(unknown, ["恐竜"]);
        assert_eq!(read("").0.len(), 0);
    }

    #[test]
    fn 同じ言葉は一度だけ() {
        assert_eq!(read("表と表").0, ["表"]);
    }
}
