//! スニペット（SPEC.md §4.4）。
//! 同梱のもの（`resources/snippets.toml`）に、利用者のもの（`%APPDATA%/TeXture/snippets/*.toml`）を重ねる。

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use toml_edit::{ArrayOfTables, DocumentMut, Item, Table, Value};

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

/// 読み込んだスニペットと、その出どころ
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Entry {
    #[serde(flatten)]
    pub snippet: Snippet,
    /// 同梱のものにある prefix か
    pub builtin: bool,
    /// 書かれている利用者のファイル。同梱のままなら None
    pub file: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Loaded {
    pub snippets: Vec<Entry>,
    /// 読めなかったファイルと、その理由
    pub error: Option<String>,
}

fn check_prefix(prefix: &str) -> Result<(), String> {
    if prefix.is_empty() || !prefix.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err(format!("prefix は英数字だけで書いてください: \"{prefix}\""));
    }
    Ok(())
}

fn parse(text: &str) -> Result<Vec<Snippet>, String> {
    let file: SnippetFile = toml::from_str(text).map_err(|e| e.to_string())?;
    let mut snippets = file.snippet;
    for s in &mut snippets {
        check_prefix(&s.prefix)?;
        // ''' の前の改行は、書きやすさのためのもの
        s.body = s.body.replace("\r\n", "\n");
        if s.body.ends_with('\n') {
            s.body.pop();
        }
    }
    Ok(snippets)
}

/// `file` のスニペットを重ねる。同じ prefix は置き換える
fn merge(all: &mut Vec<Entry>, added: Vec<Snippet>, file: &Path) {
    let file = Some(file.to_string_lossy().into_owned());
    for snippet in added {
        match all.iter_mut().find(|a| a.snippet.prefix == snippet.prefix) {
            Some(existing) => {
                existing.snippet = snippet;
                existing.file = file.clone();
            }
            None => all.push(Entry {
                snippet,
                builtin: false,
                file: file.clone(),
            }),
        }
    }
}

/// 利用者のファイル。後のものほど優先する
fn user_files(dir: &Path) -> Vec<PathBuf> {
    let mut files: Vec<PathBuf> = fs::read_dir(dir)
        .map(|entries| entries.flatten().map(|e| e.path()).collect())
        .unwrap_or_default();
    files.retain(|p| {
        p.extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("toml"))
    });
    files.sort();
    files
}

fn read(path: &Path) -> Result<Vec<Snippet>, String> {
    let text = fs::read_to_string(path).map_err(|e| e.to_string())?;
    parse(text.strip_prefix('\u{feff}').unwrap_or(&text))
}

/// 同梱のスニペットに `dir` のものを重ねる。`dir` が無ければ、説明のファイルを入れて作る
pub fn load(dir: &Path) -> Loaded {
    let mut snippets: Vec<Entry> = parse(BUILTIN)
        .expect("同梱の snippets.toml の誤り")
        .into_iter()
        .map(|snippet| Entry {
            snippet,
            builtin: true,
            file: None,
        })
        .collect();
    if !dir.exists()
        && let Err(e) =
            fs::create_dir_all(dir).and_then(|()| fs::write(dir.join(EXAMPLE_NAME), EXAMPLE))
    {
        log::warn!(
            "スニペットのフォルダを作れませんでした: {}: {e}",
            dir.display()
        );
    }
    let mut errors = Vec::new();
    for path in user_files(dir) {
        match read(&path) {
            Ok(added) => merge(&mut snippets, added, &path),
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

/// 利用者のファイルの中身を書き換える。改行コードと BOM はそのまま残し、読めない内容になるなら書かない
fn edit_file(path: &Path, edit: impl FnOnce(&str) -> Result<String, String>) -> Result<(), String> {
    let name = path.display();
    let original = match fs::read_to_string(path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => EXAMPLE.to_string(),
        Err(e) => return Err(format!("{name} を読み込めません: {e}")),
    };
    let (bom, text) = match original.strip_prefix('\u{feff}') {
        Some(rest) => ("\u{feff}", rest),
        None => ("", original.as_str()),
    };
    let crlf = text.contains("\r\n");
    let text = text.replace("\r\n", "\n");
    let broken = |e| format!("{name} の書き方に誤りがあるため、書き換えられません。\n{e}");
    parse(&text).map_err(broken)?;
    let mut out = edit(&text)?;
    parse(&out).map_err(broken)?;
    if crlf {
        out = out.replace('\n', "\r\n");
    }
    fs::write(path, format!("{bom}{out}")).map_err(|e| format!("{name} に書き込めません: {e}"))
}

/// `s` の内容を表に書く。変わらない項目には触れない（書き方とコメントを残す）
fn fill(table: &mut Table, s: &Snippet) {
    // 複数行の本文は、閉じる ''' を次の行に置く（読むときに最後の改行を除く）
    let body = if s.body.contains('\n') {
        format!("{}\n", s.body)
    } else {
        s.body.clone()
    };
    let mut set = |key: &str, mut new: Value| match table.get_mut(key).and_then(Item::as_value_mut)
    {
        Some(old) if old.as_str() == new.as_str() && old.as_bool() == new.as_bool() => {}
        Some(old) => {
            *new.decor_mut() = old.decor().clone();
            *old = new;
        }
        None => {
            table.insert(key, Item::Value(new));
        }
    };
    set("prefix", s.prefix.as_str().into());
    set("detail", s.detail.as_str().into());
    set("math", s.math.into());
    set("body", body.into());
}

fn tables(doc: &mut DocumentMut) -> Result<&mut ArrayOfTables, String> {
    doc.get_mut("snippet")
        .and_then(Item::as_array_of_tables_mut)
        .ok_or_else(|| {
            "[[snippet]] の形で書かれていないファイルは、この画面では変えられません".into()
        })
}

fn parse_document(text: &str) -> Result<DocumentMut, String> {
    text.parse()
        .map_err(|e: toml_edit::TomlError| e.to_string())
}

fn index_of(tables: &ArrayOfTables, prefix: &str) -> Option<usize> {
    // 同じファイルに 2 つあれば、後のものが使われている
    tables
        .iter()
        .enumerate()
        .filter(|(_, t)| t.get("prefix").and_then(Item::as_str) == Some(prefix))
        .last()
        .map(|(i, _)| i)
}

/// `prefix` のスニペットの内容を替える
fn replace(text: &str, prefix: &str, s: &Snippet) -> Result<String, String> {
    let mut doc = parse_document(text)?;
    let tables = tables(&mut doc)?;
    let table = index_of(tables, prefix)
        .and_then(|i| tables.get_mut(i))
        .ok_or_else(|| format!("{prefix} が見つかりません"))?;
    fill(table, s);
    Ok(doc.to_string())
}

/// 末尾にスニペットを足す
fn append(text: &str, s: &Snippet) -> String {
    let mut table = Table::new();
    fill(&mut table, s);
    let mut tables = ArrayOfTables::new();
    tables.push(table);
    let mut doc = DocumentMut::new();
    doc.insert("snippet", Item::ArrayOfTables(tables));
    let head = text.trim_end();
    let gap = if head.is_empty() { "" } else { "\n\n" };
    format!("{head}{gap}{}\n", doc.to_string().trim())
}

/// `prefix` のスニペットをすべて消す。その前に書かれたコメント（ファイルの説明など）は残す
fn remove(text: &str, prefix: &str) -> Result<String, String> {
    let mut doc = parse_document(text)?;
    loop {
        let tables = tables(&mut doc)?;
        let Some(i) = index_of(tables, prefix) else {
            break;
        };
        let comment = tables
            .get(i)
            .and_then(|t| t.decor().prefix())
            .and_then(|p| p.as_str())
            .unwrap_or_default()
            .to_string();
        tables.remove(i);
        let join = |next: &str| match comment.trim() {
            "" => next.to_string(),
            _ => format!(
                "{}\n\n{}",
                comment.trim_end(),
                next.trim_start_matches('\n')
            ),
        };
        if let Some(next) = tables.get_mut(i) {
            let old = next.decor().prefix().and_then(|p| p.as_str());
            let joined = join(old.unwrap_or_default());
            next.decor_mut().set_prefix(joined);
        } else {
            let joined = join(doc.trailing().as_str().unwrap_or_default());
            doc.set_trailing(joined);
        }
    }
    Ok(doc.to_string())
}

/// 続けて変えたときに、先の書き込みを古い内容で上書きしないようにする
static WRITING: Mutex<()> = Mutex::new(());

/// スニペットを保存する。`original` は編集する前の prefix（新しく作るなら None）。
/// 利用者のファイルにあればそこを、無ければ（同梱のものの変更と新規）`my-snippets.toml` に書く
pub fn save(dir: &Path, original: Option<&str>, s: &Snippet) -> Result<Loaded, String> {
    let _guard = WRITING.lock().unwrap_or_else(|e| e.into_inner());
    check_prefix(&s.prefix)?;
    if s.body.trim().is_empty() {
        return Err("本文が空です".into());
    }
    let mut s = s.clone();
    s.body = s.body.replace("\r\n", "\n");
    let entries = load(dir).snippets;
    let find = |prefix: &str| entries.iter().find(|e| e.snippet.prefix == prefix);
    if original != Some(&s.prefix) && find(&s.prefix).is_some() {
        return Err(format!("{} はすでに使われています", s.prefix));
    }
    let file = match original {
        Some(prefix) => {
            let entry = find(prefix).ok_or_else(|| format!("{prefix} が見つかりません"))?;
            entry.file.as_ref().map(|file| (prefix, file))
        }
        None => None,
    };
    match file {
        Some((prefix, file)) => edit_file(Path::new(file), |text| replace(text, prefix, &s))?,
        None => edit_file(&dir.join(EXAMPLE_NAME), |text| Ok(append(text, &s)))?,
    }
    Ok(load(dir))
}

/// 利用者のスニペットを消す。同梱のものを変えていたのなら、同梱の内容に戻る
pub fn delete(dir: &Path, prefix: &str) -> Result<Loaded, String> {
    let _guard = WRITING.lock().unwrap_or_else(|e| e.into_inner());
    for path in user_files(dir) {
        // 誤りのあるファイルのものは使われていないので、触れない
        if read(&path).is_ok_and(|all| all.iter().any(|s| s.prefix == prefix)) {
            edit_file(&path, |text| remove(text, prefix))?;
        }
    }
    Ok(load(dir))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn find<'a>(loaded: &'a Loaded, prefix: &str) -> &'a Snippet {
        loaded
            .snippets
            .iter()
            .map(|e| &e.snippet)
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
        let mut prefixes: Vec<&str> = loaded
            .snippets
            .iter()
            .map(|e| e.snippet.prefix.as_str())
            .collect();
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

    fn snippet(prefix: &str, body: &str) -> Snippet {
        Snippet {
            prefix: prefix.into(),
            detail: "説明".into(),
            body: body.into(),
            math: false,
        }
    }

    fn entry<'a>(loaded: &'a Loaded, prefix: &str) -> &'a Entry {
        let found = loaded.snippets.iter().find(|e| e.snippet.prefix == prefix);
        found.unwrap()
    }

    #[test]
    fn 新しく作って_書き換えて_消せる_説明は残る() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("snippets");
        load(&dir);
        let text = || fs::read_to_string(dir.join(EXAMPLE_NAME)).unwrap();
        let body = "\\begin{a}[${1:題}]\n\t${0}\n\\end{a}";
        let loaded = save(&dir, None, &snippet("memo", body)).unwrap();
        assert_eq!(find(&loaded, "memo"), &snippet("memo", body));
        assert!(entry(&loaded, "memo").file.is_some() && !entry(&loaded, "memo").builtin);
        assert!(text().starts_with(EXAMPLE.trim_end()));
        // 手で直しやすい形で書く
        assert!(
            text().ends_with(&format!("body = '''\n{body}\n'''\n")),
            "{}",
            text()
        );

        save(&dir, None, &snippet("two", "x")).unwrap();
        let loaded = save(&dir, Some("memo"), &snippet("note", "\\y{'''}\n\n")).unwrap();
        assert_eq!(find(&loaded, "note").body, "\\y{'''}\n\n");
        assert!(!loaded.snippets.iter().any(|e| e.snippet.prefix == "memo"));

        delete(&dir, "note").unwrap();
        assert!(text().starts_with(EXAMPLE.trim_end()));
        let loaded = delete(&dir, "two").unwrap();
        assert!(
            loaded
                .snippets
                .iter()
                .all(|e| e.builtin && e.file.is_none())
        );
        assert_eq!(text().trim_end(), EXAMPLE.trim_end());
    }

    #[test]
    fn 同梱のものを変えて_戻せる() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("snippets");
        let before = load(&dir);
        let loaded = save(&dir, Some("fig"), &snippet("fig", "X")).unwrap();
        assert_eq!(find(&loaded, "fig").body, "X");
        assert!(entry(&loaded, "fig").builtin && entry(&loaded, "fig").file.is_some());
        assert_eq!(loaded.snippets.len(), before.snippets.len());
        assert_eq!(delete(&dir, "fig").unwrap(), before);
    }

    #[test]
    fn 使えない内容は書かない() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        assert!(save(dir, None, &snippet("図", "x")).is_err());
        assert!(save(dir, None, &snippet("a", " \n")).is_err());
        assert!(save(dir, None, &snippet("fig", "x")).is_err());
        assert!(save(dir, Some("tab"), &snippet("fig", "x")).is_err());
        assert!(save(dir, Some("無い"), &snippet("a", "x")).is_err());
        fs::write(dir.join(EXAMPLE_NAME), "[[snippet]\n").unwrap();
        let error = save(dir, None, &snippet("a", "x")).unwrap_err();
        assert!(error.contains("誤り"), "{error}");
        assert_eq!(
            fs::read_to_string(dir.join(EXAMPLE_NAME)).unwrap(),
            "[[snippet]\n"
        );
    }

    #[test]
    fn ほかのファイルのものはそこを書き換え_改行とコメントを残す() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("z.toml");
        let text = "\u{feff}# 先頭\r\n[[snippet]]\r\nprefix = \"a\" # 印\r\nbody = \"x\"\r\n\r\n# b の説明\r\n[[snippet]]\r\nprefix = \"b\"\r\nbody = \"y\"\r\n# 末尾\r\n";
        fs::write(&path, text).unwrap();
        save(tmp.path(), Some("b"), &snippet("b", "z")).unwrap();
        let edited = fs::read_to_string(&path).unwrap();
        assert!(edited.starts_with("\u{feff}# 先頭\r\n[[snippet]]\r\nprefix = \"a\" # 印\r\n"));
        assert!(edited.contains("body = \"z\"") && edited.contains("# 末尾"));
        assert!(!edited.replace("\r\n", "").contains('\n'));
        delete(tmp.path(), "a").unwrap();
        let edited = fs::read_to_string(&path).unwrap();
        for comment in ["# 先頭", "# b の説明", "# 末尾"] {
            assert!(edited.contains(comment), "{edited}");
        }
        assert!(!tmp.path().join(EXAMPLE_NAME).exists());
    }
}
