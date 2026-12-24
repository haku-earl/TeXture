pub mod build;
pub mod completion;
pub mod fs;
pub mod packages;
pub mod synctex;
pub mod tikz;

use std::path::PathBuf;

use tauri::{AppHandle, Manager};

/// 設定フォルダの場所を変える環境変数（動作確認で、普段の設定に触れないようにする）
const CONFIG_DIR_ENV: &str = "TEXTURE_CONFIG_DIR";

/// 設定・スニペット・パッケージの索引を置くフォルダ（`%APPDATA%/TeXture`）
fn settings_dir(app: &AppHandle) -> Result<PathBuf, String> {
    if let Some(dir) = std::env::var_os(CONFIG_DIR_ENV).filter(|d| !d.is_empty()) {
        return Ok(PathBuf::from(dir));
    }
    app.path()
        .config_dir()
        .map(|dir| dir.join(crate::config::DIR_NAME))
        .map_err(|e| format!("設定フォルダが分かりません: {e}"))
}

/// 重い処理（ファイルの走査・プロセスの待機）を非同期ランタイムの外で行う
pub(crate) async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| format!("内部エラー: {e}"))?
}
