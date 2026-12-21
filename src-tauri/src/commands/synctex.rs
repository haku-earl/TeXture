//! SyncTeX の Tauri コマンド（SPEC.md §4.3）。

use std::path::Path;

use super::blocking;
use crate::synctex::{self, PdfRect, SourcePos};

/// 順方向検索: `file` の `line` 行目（1 から）に対応する、`pdf` 上の矩形
#[tauri::command]
pub async fn synctex_forward(pdf: String, file: String, line: u32) -> Result<Vec<PdfRect>, String> {
    blocking(move || synctex::forward(Path::new(&pdf), Path::new(&file), line)).await
}

/// 逆方向検索: `pdf` の `page` ページ（1 から）の (x, y)（bp、左上原点）に対応するソースの位置。
/// `root` はルートファイル（相対パスで記録されたファイル名の基準）
#[tauri::command]
pub async fn synctex_inverse(
    pdf: String,
    root: String,
    page: u32,
    x: f64,
    y: f64,
) -> Result<Option<SourcePos>, String> {
    blocking(move || {
        let root = Path::new(&root);
        let base = root.parent().unwrap_or(root);
        synctex::inverse(Path::new(&pdf), base, page, x, y)
    })
    .await
}
