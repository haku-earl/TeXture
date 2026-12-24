//! 補完のための Tauri コマンド。

use std::path::Path;

use tauri::AppHandle;

use super::{blocking, settings_dir};
use crate::snippets;
use crate::sources::{self, FolderTexts, SourceFile};
use crate::texlive::{self, Installed};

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

/// フォルダ全体の検索のための、テキストのファイルの中身
#[tauri::command]
pub async fn read_folder_texts(folder: String) -> Result<FolderTexts, String> {
    blocking(move || Ok(sources::texts(Path::new(&folder)))).await
}

/// TeX Live に入っているパッケージとクラスの名前
#[tauri::command]
pub async fn installed_packages() -> Result<Installed, String> {
    blocking(|| Ok(texlive::installed())).await
}

/// 同梱と利用者のスニペット
#[tauri::command]
pub async fn get_snippets(app: AppHandle) -> Result<snippets::Loaded, String> {
    let dir = settings_dir(&app)?.join(snippets::DIR_NAME);
    blocking(move || Ok(snippets::load(&dir))).await
}

/// スニペットを保存する（`original` は編集する前の prefix。新しく作るなら無し）
#[tauri::command]
pub async fn save_snippet(
    app: AppHandle,
    original: Option<String>,
    snippet: snippets::Snippet,
) -> Result<snippets::Loaded, String> {
    let dir = settings_dir(&app)?.join(snippets::DIR_NAME);
    blocking(move || snippets::save(&dir, original.as_deref(), &snippet)).await
}

/// 利用者のスニペットを消す（同梱のものを変えていたのなら元に戻す）
#[tauri::command]
pub async fn delete_snippet(app: AppHandle, prefix: String) -> Result<snippets::Loaded, String> {
    let dir = settings_dir(&app)?.join(snippets::DIR_NAME);
    blocking(move || snippets::delete(&dir, &prefix)).await
}
