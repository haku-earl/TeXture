//! CTAN の JSON API（https://ctan.org/help/json/2.0）。利用者が操作したときだけ取得し、結果は保存しておく。
//! 送るのはパッケージと分類の名前だけで、検索の言葉や文書の内容は送らない。

use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::Path;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

const BASE: &str = "https://ctan.org/json/2.0";
const PACKAGES: &str = "packages.json";
/// 保存した結果を使い続ける期間
const FRESH: Duration = Duration::from_secs(7 * 24 * 60 * 60);

#[derive(Debug, Clone, Deserialize)]
pub struct Item {
    pub key: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub caption: String,
}

/// 保存してある一覧
#[derive(Default)]
pub struct Cached {
    pub packages: Vec<Item>,
    /// topic の key と、属するパッケージの key
    pub topics: BTreeMap<String, HashSet<String>>,
    /// 一覧を取得した時刻（UNIX 時間のミリ秒）
    pub updated: Option<u64>,
}

#[derive(Deserialize)]
struct TopicFile {
    key: String,
    #[serde(default)]
    packages: Vec<String>,
}

/// パッケージの詳細
#[derive(Debug, PartialEq, Serialize)]
pub struct Detail {
    pub version: String,
    /// 最終更新日
    pub date: String,
    pub description: String,
    pub license: String,
}

#[derive(Deserialize)]
struct PackageFile {
    #[serde(default)]
    version: Option<Version>,
    #[serde(default)]
    descriptions: Vec<Text>,
    /// 文字列のことも、文字列の並びのこともある
    #[serde(default)]
    license: serde_json::Value,
}

#[derive(Default, Deserialize)]
struct Version {
    #[serde(default)]
    number: Option<String>,
    #[serde(default)]
    date: Option<String>,
}

#[derive(Deserialize)]
struct Text {
    #[serde(default)]
    text: String,
}

/// URL とファイル名に使ってよい名前か
pub fn is_valid_key(key: &str) -> bool {
    !key.is_empty()
        && !key.starts_with('.')
        && key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.+".contains(&b))
}

pub fn cached(dir: &Path) -> Cached {
    let mut found = Cached::default();
    let path = dir.join(PACKAGES);
    if let Some(items) = read::<Vec<Item>>(&path) {
        found.packages = items;
        found.packages.retain(|i| is_valid_key(&i.key));
        for item in &mut found.packages {
            item.caption = plain(&item.caption);
        }
        found.updated = modified(&path)
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64);
    }
    for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
        if entry.file_name().to_string_lossy().starts_with("topic-")
            && let Some(topic) = read::<TopicFile>(&entry.path())
        {
            found
                .topics
                .insert(topic.key, topic.packages.into_iter().collect());
        }
    }
    found
}

/// パッケージの一覧を取得し直す
pub fn update_packages(dir: &Path) -> Result<(), String> {
    download::<Vec<Item>>(dir, PACKAGES, "packages").map(drop)
}

/// 分類に属するパッケージを取得する。一覧がまだ無ければ、それも取得する（説明が一覧にしか無いため）
pub fn update_topic(dir: &Path, key: &str) -> Result<(), String> {
    if !is_valid_key(key) {
        return Err(format!("分類の名前が正しくありません: {key}"));
    }
    if !dir.join(PACKAGES).is_file() {
        update_packages(dir)?;
    }
    let file = format!("topic-{key}.json");
    download::<TopicFile>(dir, &file, &format!("topic/{key}?ref=true")).map(drop)
}

/// パッケージの詳細。1 週間以内に取得したものがあれば使う。取得できなければ古いものでもよい
pub fn detail(dir: &Path, key: &str) -> Result<Detail, String> {
    if !is_valid_key(key) {
        return Err(format!("パッケージの名前が正しくありません: {key}"));
    }
    let name = format!("pkg-{key}.json");
    let path = dir.join(&name);
    let saved = read::<PackageFile>(&path);
    let fresh = modified(&path)
        .and_then(|t| SystemTime::now().duration_since(t).ok())
        .is_some_and(|age| age < FRESH);
    let file = match saved {
        Some(file) if fresh => file,
        saved => match (download(dir, &name, &format!("pkg/{key}")), saved) {
            (Ok(file), _) | (Err(_), Some(file)) => file,
            (Err(e), None) => return Err(e),
        },
    };
    Ok(summarize(file))
}

fn summarize(file: PackageFile) -> Detail {
    let version = file.version.unwrap_or_default();
    Detail {
        version: version.number.unwrap_or_default(),
        date: version.date.unwrap_or_default(),
        description: file
            .descriptions
            .iter()
            .map(|d| plain(&d.text))
            .collect::<Vec<_>>()
            .join("\n\n"),
        license: match file.license {
            serde_json::Value::String(s) => s,
            serde_json::Value::Array(all) => all
                .iter()
                .filter_map(|v| v.as_str())
                .collect::<Vec<_>>()
                .join(", "),
            _ => String::new(),
        },
    }
}

fn read<T: DeserializeOwned>(path: &Path) -> Option<T> {
    serde_json::from_slice(&fs::read(path).ok()?).ok()
}

fn modified(path: &Path) -> Option<SystemTime> {
    fs::metadata(path).ok()?.modified().ok()
}

fn download<T: DeserializeOwned>(dir: &Path, name: &str, path: &str) -> Result<T, String> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(30)))
        .https_only(true)
        .build()
        .into();
    let body = agent
        .get(format!("{BASE}/{path}"))
        .call()
        .and_then(|mut response| response.body_mut().read_to_string())
        .map_err(|e| match e {
            ureq::Error::StatusCode(404) => "CTAN に見つかりません".to_string(),
            e => format!("CTAN に接続できません: {e}"),
        })?;
    // 読めるものだけを保存する
    let value =
        serde_json::from_str(&body).map_err(|e| format!("CTAN の応答を読み取れません: {e}"))?;
    let save = || {
        fs::create_dir_all(dir)?;
        fs::write(dir.join(name), &body)
    };
    save().map_err(|e| format!("CTAN の情報を保存できません: {}: {e}", dir.display()))?;
    Ok(value)
}

/// HTML の説明文を、ふつうの文章にする
fn plain(html: &str) -> String {
    const PARAGRAPH: char = '\u{1}';
    const BREAK: char = '\u{2}';
    let mut text = String::with_capacity(html.len());
    let mut rest = html;
    while let Some(open) = rest.find('<') {
        let Some(length) = rest[open..].find('>') else {
            break;
        };
        text.push_str(&rest[..open]);
        let tag = rest[open + 1..open + length].trim_end_matches('/');
        match tag.split_whitespace().next().unwrap_or("") {
            "/p" | "ul" | "/ul" | "ol" | "/ol" => text.push(PARAGRAPH),
            "br" => text.push(BREAK),
            "li" => {
                text.push(BREAK);
                text.push('・');
            }
            "q" | "/q" => text.push('"'),
            _ => {}
        }
        rest = &rest[open + length + 1..];
    }
    text.push_str(rest);
    // 元の改行と字下げは意味を持たない。段落と箇条書きの印だけを改行に戻す
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let lines = |paragraph: &str| {
        let lines: Vec<&str> = paragraph
            .split(BREAK)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect();
        lines.join("\n")
    };
    let paragraphs: Vec<String> = text
        .split(PARAGRAPH)
        .map(lines)
        .filter(|p| !p.is_empty())
        .collect();
    paragraphs
        .join("\n\n")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 説明文の_html_を文章にする() {
        assert_eq!(
            plain("<p>\n  A <b>box</b> &amp; frame\n for <q>x</q>.</p>\n<p>Second</p>"),
            "A box & frame for \"x\".\n\nSecond"
        );
        assert_eq!(
            plain("<p>Has:<ul><li>one</li><li>two</li></ul></p>"),
            "Has:\n\n・one\n・two"
        );
        assert_eq!(plain("a < b"), "a < b");
        assert_eq!(plain(""), "");
    }

    #[test]
    fn 詳細を取り出す() {
        let read = |text: &str| summarize(serde_json::from_str(text).unwrap());
        let detail = read(
            r#"{"version":{"number":"1.2","date":"2026-01-02"},"license":["lppl1.3","mit"],
                "descriptions":[{"language":null,"text":"<p>Text</p>"}]}"#,
        );
        assert_eq!(detail.version, "1.2");
        assert_eq!(detail.date, "2026-01-02");
        assert_eq!(detail.license, "lppl1.3, mit");
        assert_eq!(detail.description, "Text");
        // 書かれていない項目があってもよい
        assert_eq!(read("{}").version, "");
        assert_eq!(read(r#"{"version":{"number":null}}"#).date, "");
    }

    #[test]
    fn 名前の検査() {
        for ok in ["tcolorbox", "tikz-cd", "a0poster", "c++x", "l3kernel_x.y"] {
            assert!(is_valid_key(ok), "{ok}");
        }
        for bad in ["", "..", "a/b", "a?b", "a b", "あ", "a\\b", "a:b"] {
            assert!(!is_valid_key(bad), "{bad}");
        }
    }

    #[test]
    fn 保存した一覧を読む_壊れたものは無視する() {
        let dir = tempfile::tempdir().unwrap();
        assert!(cached(dir.path()).updated.is_none());
        let write = |name: &str, text: &str| fs::write(dir.path().join(name), text).unwrap();
        write(
            PACKAGES,
            r#"[{"key":"foo","name":"Foo","caption":"<q>A</q> box"},{"key":"../x"}]"#,
        );
        write(
            "topic-boxing.json",
            r#"{"key":"boxing","details":"d","packages":["foo"]}"#,
        );
        write("topic-bad.json", "{");
        let found = cached(dir.path());
        assert_eq!(found.packages.len(), 1);
        assert_eq!(found.packages[0].caption, "\"A\" box");
        assert!(found.topics["boxing"].contains("foo"));
        assert_eq!(found.topics.len(), 1);
        assert!(found.updated.is_some());
    }

    #[test]
    fn 保存してある詳細は_通信せずに使う() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(
            dir.path().join("pkg-foo.json"),
            r#"{"version":{"number":"3"}}"#,
        )
        .unwrap();
        assert_eq!(detail(dir.path(), "foo").unwrap().version, "3");
        assert!(detail(dir.path(), "../foo").is_err());
    }
}
