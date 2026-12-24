//! お気に入り・最近挿入したもの・自分用フォルダ（`%APPDATA%/TeXture/pkg_folders.toml`、SPEC.md §4.9）。

use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};

pub const FILE_NAME: &str = "pkg_folders.toml";

#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Folders {
    pub favorites: Vec<String>,
    /// 新しい順
    pub recent: Vec<String>,
    pub folder: Vec<Folder>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Folder {
    pub name: String,
    #[serde(default)]
    pub packages: Vec<String>,
}

/// 無ければ空。書式が正しくなければエラー（空にして保存すると、利用者の書いたものが消えるため）
pub fn load(path: &Path) -> Result<Folders, String> {
    match fs::read_to_string(path) {
        Ok(text) => {
            toml::from_str(&text).map_err(|e| format!("{} を読み込めません:\n{e}", path.display()))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Folders::default()),
        Err(e) => Err(format!("{} を読み込めません: {e}", path.display())),
    }
}

pub fn save(path: &Path, folders: &Folders) -> Result<(), String> {
    let fail = |e: &dyn std::fmt::Display| format!("{} に保存できません: {e}", path.display());
    let text = toml::to_string_pretty(folders).map_err(|e| fail(&e))?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| fail(&e))?;
    }
    // 途中で止まっても元のファイルが壊れないよう、別の名前で書いてから置き換える
    let temporary = path.with_extension("toml.tmp");
    fs::write(&temporary, text).map_err(|e| fail(&e))?;
    fs::rename(&temporary, path).map_err(|e| fail(&e))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 保存して読み直す() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("設定").join(FILE_NAME);
        assert_eq!(load(&path).unwrap(), Folders::default());
        let folders = Folders {
            favorites: vec!["tcolorbox".into()],
            recent: vec!["siunitx".into(), "tcolorbox".into()],
            folder: vec![Folder {
                name: "製図用 \"A\"".into(),
                packages: vec!["pgf".into()],
            }],
        };
        save(&path, &folders).unwrap();
        save(&path, &folders).unwrap();
        assert_eq!(load(&path).unwrap(), folders);
    }

    #[test]
    fn 書式の誤りはエラーになり_中身は残る() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(FILE_NAME);
        fs::write(&path, "favorites = [").unwrap();
        assert!(load(&path).unwrap_err().contains("読み込めません"));
        assert_eq!(fs::read_to_string(&path).unwrap(), "favorites = [");
    }
}
