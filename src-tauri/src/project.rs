//! プロジェクト（開いているフォルダ）の管理。
//! 現在はファイル監視のみ。ルートファイル解決は P2 で追加する。

use std::path::Path;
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
}
