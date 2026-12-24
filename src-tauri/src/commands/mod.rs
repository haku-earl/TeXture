pub mod build;
pub mod completion;
pub mod fs;
pub mod packages;
pub mod synctex;
pub mod tikz;

/// 重い処理（ファイルの走査・プロセスの待機）を非同期ランタイムの外で行う
pub(crate) async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| format!("内部エラー: {e}"))?
}
