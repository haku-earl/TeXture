//! プロジェクト（開いているフォルダ）の管理: ファイル監視とルートファイル解決（SPEC.md §4.1）。

use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

use notify::event::ModifyKind;
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;

/// フロントエンドへ送る変更の種類
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ChangeKind {
    Create,
    Modify,
    Remove,
    Rename,
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct FsChange {
    pub kind: ChangeKind,
    pub paths: Vec<String>,
}

/// 監視中のフォルダ。破棄すると監視が止まる。
pub struct FolderWatcher {
    _watcher: RecommendedWatcher,
}

/// Tauri の管理状態として持つ、現在の監視
#[derive(Default)]
pub struct WatchState(Mutex<Option<FolderWatcher>>);

impl WatchState {
    /// 監視を差し替える。古い監視はここで止まる。
    pub fn replace(&self, watcher: Option<FolderWatcher>) {
        let mut guard = self.0.lock().unwrap_or_else(|e| e.into_inner());
        *guard = watcher;
    }
}

/// notify のイベント種別を、フロントエンドで使う種類に変換する。読み取りアクセスは捨てる。
pub fn classify(kind: &EventKind) -> Option<ChangeKind> {
    match kind {
        EventKind::Create(_) => Some(ChangeKind::Create),
        EventKind::Remove(_) => Some(ChangeKind::Remove),
        EventKind::Modify(ModifyKind::Name(_)) => Some(ChangeKind::Rename),
        EventKind::Modify(_) => Some(ChangeKind::Modify),
        EventKind::Access(_) => None,
        EventKind::Any | EventKind::Other => Some(ChangeKind::Other),
    }
}

/// 監視対象から外すパス（`.git` の中身は頻繁に変わるが表示には関係ない）
pub fn is_ignored(path: &Path) -> bool {
    path.components().any(|c| c.as_os_str() == ".git")
}

/// notify のイベントを FsChange に変換する。送る必要が無ければ None。
pub fn to_change(event: &Event) -> Option<FsChange> {
    let kind = classify(&event.kind)?;
    let paths: Vec<String> = event
        .paths
        .iter()
        .filter(|p| !is_ignored(p))
        .map(|p| p.to_string_lossy().into_owned())
        .collect();
    if paths.is_empty() {
        return None;
    }
    Some(FsChange { kind, paths })
}

/// `root` 以下を再帰的に監視し、変更があるたびに `on_change` を呼ぶ。
pub fn watch(
    root: &Path,
    on_change: impl Fn(FsChange) + Send + 'static,
) -> notify::Result<FolderWatcher> {
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<Event>| match res {
        Ok(event) => {
            if let Some(change) = to_change(&event) {
                on_change(change);
            }
        }
        Err(e) => log::warn!("ファイル監視でエラー: {e}"),
    })?;
    watcher.watch(root, RecursiveMode::Recursive)?;
    Ok(FolderWatcher { _watcher: watcher })
}

// ---- ルートファイル解決 ----

/// マジックコメントを探す行数（ファイルの先頭から）
const MAGIC_COMMENT_LINES: usize = 20;
/// ルートの候補を探すときに潜るフォルダの深さと、読む .tex ファイルの上限
const SCAN_DEPTH: usize = 4;
const SCAN_LIMIT: usize = 2000;

/// 1 行のマジックコメント `% !TEX key = value` を (小文字の key, value) にする
fn parse_magic(line: &str) -> Option<(String, String)> {
    let rest = line.trim_start().strip_prefix('%')?.trim_start();
    let rest = rest.strip_prefix('!')?.trim_start();
    let tex = rest.get(..3)?;
    if !tex.eq_ignore_ascii_case("tex") {
        return None;
    }
    let rest = &rest[3..];
    if !rest.starts_with(char::is_whitespace) {
        return None;
    }
    let (key, value) = rest.split_once('=')?;
    let key = key.trim().to_ascii_lowercase();
    let value = value.trim();
    if key.is_empty() || key.contains(char::is_whitespace) || value.is_empty() {
        return None;
    }
    Some((key, value.to_string()))
}

/// ファイル先頭のマジックコメントから値を読む。`program` は TeXShop の `TS-program` も受け付ける
pub fn magic_value(text: &str, key: &str) -> Option<String> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    text.lines()
        .take(MAGIC_COMMENT_LINES)
        .filter_map(parse_magic)
        .find(|(k, _)| k == key || (key == "program" && k == "ts-program"))
        .map(|(_, v)| v)
}

/// 行から `%` 以降のコメントを取り除く（`\%` はコメントではない）
pub(crate) fn strip_comment(line: &str) -> &str {
    let bytes = line.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'\\' => i += 2,
            b'%' => return &line[..i],
            _ => i += 1,
        }
    }
    line
}

/// コメント以外の場所に `\documentclass` があるか
pub fn has_documentclass(text: &str) -> bool {
    const NAME: &str = "\\documentclass";
    text.lines().any(|line| {
        let code = strip_comment(line);
        code.match_indices(NAME).any(|(i, _)| {
            !code[i + NAME.len()..]
                .chars()
                .next()
                .is_some_and(|c| c.is_ascii_alphabetic())
        })
    })
}

fn is_tex(path: &Path) -> bool {
    path.extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("tex"))
}

pub(crate) fn read_lossy(path: &Path) -> Option<String> {
    fs::read(path)
        .ok()
        .map(|b| String::from_utf8_lossy(&b).into_owned())
}

/// `.` と `..` を取り除く（ファイルシステムには問い合わせない）
pub fn normalize(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in path.components() {
        match c {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

/// `folder` 以下で `\documentclass` を含む .tex ファイル（名前順）。`.` で始まるフォルダは見ない
pub fn root_candidates(folder: &Path) -> Vec<PathBuf> {
    let mut found = Vec::new();
    let mut read = 0;
    let mut stack = vec![(folder.to_path_buf(), 0)];
    while let Some((dir, depth)) = stack.pop() {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if entry.file_name().to_string_lossy().starts_with('.') {
                continue;
            }
            if path.is_dir() {
                if depth < SCAN_DEPTH {
                    stack.push((path, depth + 1));
                }
            } else if is_tex(&path) && read < SCAN_LIMIT {
                read += 1;
                if read_lossy(&path).is_some_and(|t| has_documentclass(&t)) {
                    found.push(path);
                }
            }
        }
    }
    found.sort();
    found
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum RootReason {
    /// `% !TEX root = ...`
    MagicComment,
    /// 開いているファイル自身に `\documentclass` がある
    SelfDocument,
    /// フォルダ内の候補が 1 つだけ
    OnlyCandidate,
    /// 以前に利用者が選んだもの
    Remembered,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum RootResolution {
    Found {
        path: String,
        reason: RootReason,
    },
    /// 決められないので利用者に選ばせる
    Choose {
        candidates: Vec<String>,
    },
    Error {
        message: String,
    },
}

fn found(path: &Path, reason: RootReason) -> RootResolution {
    RootResolution::Found {
        path: path.to_string_lossy().into_owned(),
        reason,
    }
}

/// ルートファイルを決める（SPEC.md §4.1 の優先順位）。
/// `active` は開いている（保存した）ファイル、`remembered` はこのフォルダで以前に選ばれたもの
pub fn resolve_root(
    active: Option<&Path>,
    folder: &Path,
    remembered: Option<&Path>,
) -> RootResolution {
    if let Some(active) = active.filter(|p| is_tex(p))
        && let Some(text) = read_lossy(active)
    {
        if let Some(value) = magic_value(&text, "root") {
            let base = active.parent().unwrap_or(folder);
            let path = normalize(&base.join(&value));
            let with_ext = path.with_extension("tex");
            return if path.is_file() {
                found(&path, RootReason::MagicComment)
            } else if path.extension().is_none() && with_ext.is_file() {
                found(&with_ext, RootReason::MagicComment)
            } else {
                RootResolution::Error {
                    message: format!(
                        "マジックコメント（% !TEX root）で指定されたファイルが見つかりません: {}",
                        path.display()
                    ),
                }
            };
        }
        if has_documentclass(&text) {
            return found(active, RootReason::SelfDocument);
        }
    }

    let candidates = root_candidates(folder);
    if let [only] = candidates.as_slice() {
        return found(only, RootReason::OnlyCandidate);
    }
    if let Some(remembered) = remembered.filter(|p| p.is_file()) {
        return found(remembered, RootReason::Remembered);
    }
    if candidates.is_empty() {
        return RootResolution::Error {
            message: "\\documentclass を含む .tex ファイルがフォルダ内に見つかりません".into(),
        };
    }
    RootResolution::Choose {
        candidates: candidates
            .iter()
            .map(|p| p.to_string_lossy().into_owned())
            .collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use notify::event::{AccessKind, CreateKind, DataChange, RemoveKind, RenameMode};
    use std::path::PathBuf;
    use std::sync::mpsc;
    use std::time::{Duration, Instant};

    #[test]
    fn イベント種別の変換() {
        assert_eq!(
            classify(&EventKind::Create(CreateKind::File)),
            Some(ChangeKind::Create)
        );
        assert_eq!(
            classify(&EventKind::Remove(RemoveKind::Any)),
            Some(ChangeKind::Remove)
        );
        assert_eq!(
            classify(&EventKind::Modify(ModifyKind::Name(RenameMode::Both))),
            Some(ChangeKind::Rename)
        );
        assert_eq!(
            classify(&EventKind::Modify(ModifyKind::Data(DataChange::Content))),
            Some(ChangeKind::Modify)
        );
        assert_eq!(
            classify(&EventKind::Modify(ModifyKind::Any)),
            Some(ChangeKind::Modify)
        );
        assert_eq!(classify(&EventKind::Access(AccessKind::Any)), None);
    }

    #[test]
    fn gitの中は無視する() {
        assert!(is_ignored(Path::new(r"C:\doc\.git\index")));
        assert!(!is_ignored(Path::new(r"C:\doc\main.tex")));
        assert!(!is_ignored(Path::new(r"C:\doc\.gitignore")));
    }

    #[test]
    fn 無視するパスだけのイベントは送らない() {
        let event = Event::new(EventKind::Modify(ModifyKind::Any))
            .add_path(PathBuf::from(r"C:\doc\.git\index"));
        assert_eq!(to_change(&event), None);

        let event = Event::new(EventKind::Modify(ModifyKind::Any))
            .add_path(PathBuf::from(r"C:\doc\.git\index"))
            .add_path(PathBuf::from(r"C:\doc\本文.tex"));
        assert_eq!(
            to_change(&event),
            Some(FsChange {
                kind: ChangeKind::Modify,
                paths: vec![r"C:\doc\本文.tex".to_string()],
            })
        );
    }

    /// 実際のファイルシステムで、日本語名のファイルへの書き込みを検知できること
    #[test]
    fn 日本語パスの変更を検知する() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("日本語フォルダ");
        std::fs::create_dir(&root).unwrap();

        let (tx, rx) = mpsc::channel();
        let _watcher = watch(&root, move |change| {
            let _ = tx.send(change);
        })
        .unwrap();

        let target = root.join("メイン.tex");
        std::fs::write(&target, "\\documentclass{jsarticle}").unwrap();

        let target = target.to_string_lossy().into_owned();
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            let change = rx
                .recv_timeout(left)
                .expect("5秒以内に変更を検知できなかった");
            if change.paths.contains(&target) {
                assert!(matches!(
                    change.kind,
                    ChangeKind::Create | ChangeKind::Modify
                ));
                break;
            }
        }
    }

    // ---- ルートファイル解決 ----

    #[test]
    fn マジックコメントの書き方の揺れ() {
        let text = "%!TEX root = main.tex\n";
        assert_eq!(magic_value(text, "root").as_deref(), Some("main.tex"));
        let text = "  % !TeX  Root=../本文/メイン.tex  \n";
        assert_eq!(
            magic_value(text, "root").as_deref(),
            Some("../本文/メイン.tex")
        );
        let text = "\u{feff}% !TEX program = xelatex\n";
        assert_eq!(magic_value(text, "program").as_deref(), Some("xelatex"));
        let text = "% !TEX TS-program = lualatex\n";
        assert_eq!(magic_value(text, "program").as_deref(), Some("lualatex"));
    }

    #[test]
    fn マジックコメントでないもの() {
        assert_eq!(magic_value("% TEX root = main.tex", "root"), None);
        assert_eq!(magic_value("% !TEXroot = main.tex", "root"), None);
        assert_eq!(magic_value("% !TEX root =", "root"), None);
        assert_eq!(
            magic_value("\\section{a} % !TEX root = a.tex", "root"),
            None
        );
        // 先頭 20 行より後ろは見ない
        let text = format!("{}% !TEX root = main.tex\n", "本文\n".repeat(20));
        assert_eq!(magic_value(&text, "root"), None);
    }

    #[test]
    fn documentclass_の判定() {
        assert!(has_documentclass("\\documentclass[uplatex]{jsarticle}\n"));
        assert!(has_documentclass("  \\documentclass{jsbook} % 本\n"));
        assert!(!has_documentclass("% \\documentclass{jsarticle}\n"));
        assert!(!has_documentclass("\\documentclassx{a}\n"));
        assert!(has_documentclass("100\\% \\documentclass{a}\n"));
        assert!(!has_documentclass("\\section{はじめに}\n本文\n"));
    }

    /// 日本語を含むフォルダに、マルチファイル文書を作る
    fn multi_file_project() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("レポート");
        fs::create_dir_all(root.join("章")).unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::write(
            root.join("main.tex"),
            "\\documentclass{jsarticle}\n\\begin{document}\n\\input{章/第1章}\n\\end{document}\n",
        )
        .unwrap();
        fs::write(
            root.join("章").join("第1章.tex"),
            "% !TEX root = ../main.tex\n\\section{第1章}\n",
        )
        .unwrap();
        fs::write(root.join("章").join("第2章.tex"), "\\section{第2章}\n").unwrap();
        // .git の中は候補にしない
        fs::write(root.join(".git").join("x.tex"), "\\documentclass{a}\n").unwrap();
        (dir, root)
    }

    #[test]
    fn マジックコメントの指すファイルがルート() {
        let (_dir, root) = multi_file_project();
        let r = resolve_root(Some(&root.join("章").join("第1章.tex")), &root, None);
        assert_eq!(
            r,
            RootResolution::Found {
                path: root.join("main.tex").to_string_lossy().into_owned(),
                reason: RootReason::MagicComment
            }
        );
    }

    #[test]
    fn マジックコメントの拡張子は省略できる() {
        let (_dir, root) = multi_file_project();
        let chapter = root.join("章").join("第2章.tex");
        fs::write(&chapter, "% !TEX root = ../main\n").unwrap();
        let r = resolve_root(Some(&chapter), &root, None);
        assert!(matches!(
            r,
            RootResolution::Found {
                reason: RootReason::MagicComment,
                ..
            }
        ));
    }

    #[test]
    fn マジックコメントの指すファイルが無ければエラー() {
        let (_dir, root) = multi_file_project();
        let chapter = root.join("章").join("第2章.tex");
        fs::write(&chapter, "% !TEX root = ../無い.tex\n").unwrap();
        let r = resolve_root(Some(&chapter), &root, None);
        assert!(matches!(r, RootResolution::Error { message } if message.contains("無い.tex")));
    }

    #[test]
    fn documentclass_があればそれ自身() {
        let (_dir, root) = multi_file_project();
        let figure = root.join("図.tex");
        fs::write(&figure, "\\documentclass{standalone}\n").unwrap();
        let r = resolve_root(Some(&figure), &root, None);
        assert!(matches!(
            r,
            RootResolution::Found {
                reason: RootReason::SelfDocument,
                ..
            }
        ));
    }

    #[test]
    fn 候補が1つならそれ() {
        let (_dir, root) = multi_file_project();
        let r = resolve_root(Some(&root.join("章").join("第2章.tex")), &root, None);
        assert_eq!(
            r,
            RootResolution::Found {
                path: root.join("main.tex").to_string_lossy().into_owned(),
                reason: RootReason::OnlyCandidate
            }
        );
        // 開いているのが .tex でなくても同じ
        let r = resolve_root(Some(&root.join("refs.bib")), &root, None);
        assert!(matches!(
            r,
            RootResolution::Found {
                reason: RootReason::OnlyCandidate,
                ..
            }
        ));
    }

    #[test]
    fn 候補が複数なら選ばせる_選んだものは覚えておく() {
        let (_dir, root) = multi_file_project();
        let other = root.join("章").join("別文書.tex");
        fs::write(&other, "\\documentclass{jsarticle}\n").unwrap();
        let chapter = root.join("章").join("第2章.tex");

        let r = resolve_root(Some(&chapter), &root, None);
        assert_eq!(
            r,
            RootResolution::Choose {
                candidates: vec![
                    root.join("main.tex").to_string_lossy().into_owned(),
                    other.to_string_lossy().into_owned(),
                ]
            }
        );

        let r = resolve_root(Some(&chapter), &root, Some(&other));
        assert!(matches!(
            r,
            RootResolution::Found {
                reason: RootReason::Remembered,
                ..
            }
        ));
        // 覚えていたファイルが消えていたら、また選ばせる
        let r = resolve_root(Some(&chapter), &root, Some(&root.join("消えた.tex")));
        assert!(matches!(r, RootResolution::Choose { .. }));
    }

    #[test]
    fn 候補が無ければエラー() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("a.tex"), "本文\n").unwrap();
        let r = resolve_root(None, dir.path(), None);
        assert!(matches!(r, RootResolution::Error { .. }));
    }

    #[test]
    fn パスの正規化() {
        assert_eq!(
            normalize(Path::new(r"C:\doc\章\..\main.tex")),
            PathBuf::from(r"C:\doc\main.tex")
        );
        assert_eq!(
            normalize(Path::new(r"C:\doc\.\章/第1章.tex")),
            PathBuf::from(r"C:\doc\章\第1章.tex")
        );
    }
}
