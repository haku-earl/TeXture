//! 補完のための Tauri コマンド。

use std::path::Path;

use tauri::{AppHandle, Manager};

use super::blocking;
use crate::sources::{self, SourceFile};
use crate::texlive::{self, Installed};
use crate::{config, snippets};

/// ルートファイルから読み込まれる全ファイルの中身（.tex / .bib / 自作の .sty と .cls）
#[tauri::command]
pub async fn project_sources(root: String) -> Result<Vec<SourceFile>, String> {
    blocking(move || Ok(sources::collect(Path::new(&root)))).await
}

/// ファイル名の補完に使う、フォルダ内のファイル
#[tauri::command]
pub async fn list_files(folder: String) -> Result<Vec<String>, String> {
    blocking(move || Ok(sources::list(Path::new(&folder)))).await
}

/// TeX Live に入っているパッケージとクラスの名前
#[tauri::command]
pub async fn installed_packages() -> Result<Installed, String> {
    blocking(|| Ok(texlive::installed())).await
}

/// 同梱と利用者のスニペット
#[tauri::command]
pub async fn get_snippets(app: AppHandle) -> Result<snippets::Loaded, String> {
    let dir = app
        .path()
        .config_dir()
        .map_err(|e| format!("設定フォルダが分かりません: {e}"))?
        .join(config::DIR_NAME)
        .join(snippets::DIR_NAME);
    blocking(move || Ok(snippets::load(&dir))).await
}
