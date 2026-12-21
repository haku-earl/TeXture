//! 設定・ルートファイル解決・ビルドの Tauri コマンド。

use std::path::{Path, PathBuf};
use std::sync::Arc;

use tauri::{AppHandle, Emitter, Manager, State};

use crate::build::runner::{BuildEvent, BuildManager};
use crate::build::{self, LATEXMKRC_RECIPE};
use crate::config::{self, Loaded};
use crate::project::{self, RootResolution};

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .config_dir()
        .map(|dir| dir.join(config::DIR_NAME).join(config::FILE_NAME))
        .map_err(|e| format!("設定フォルダが分かりません: {e}"))
}

/// 重い処理（ファイルの走査・プロセスの待機）を非同期ランタイムの外で行う
async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| format!("内部エラー: {e}"))?
}

/// 設定を読む。無ければひな形を作る
#[tauri::command]
pub async fn get_config(app: AppHandle) -> Result<Loaded, String> {
    let path = config_path(&app)?;
    blocking(move || Ok(config::load_or_create(&path))).await
}

#[tauri::command]
pub async fn resolve_root(
    active: Option<String>,
    folder: String,
    remembered: Option<String>,
) -> Result<RootResolution, String> {
    blocking(move || {
        Ok(project::resolve_root(
            active.as_deref().map(Path::new),
            Path::new(&folder),
            remembered.as_deref().map(Path::new),
        ))
    })
    .await
}

/// フォルダ内のルートファイルの候補（`\documentclass` を含む .tex）
#[tauri::command]
pub async fn root_candidates(folder: String) -> Result<Vec<String>, String> {
    blocking(move || {
        Ok(project::root_candidates(Path::new(&folder))
            .iter()
            .map(|p| p.to_string_lossy().into_owned())
            .collect())
    })
    .await
}

fn emit(app: &AppHandle, event: BuildEvent) {
    let result = match event {
        BuildEvent::Started(e) => app.emit("build-started", e),
        BuildEvent::Log { id, lines } => {
            app.emit("build-log", serde_json::json!({ "id": id, "lines": lines }))
        }
        BuildEvent::Finished(e) => app.emit("build-finished", e),
    };
    if let Err(e) = result {
        log::warn!("ビルドのイベントを送れませんでした: {e}");
    }
}

/// ビルドを始める。`recipe` が None なら自動（マジックコメント → 既定のレシピ）。
/// 実行中のビルドは止めてから始める。進み具合は build-started / build-log / build-finished イベントで送る
#[tauri::command]
pub async fn start_build(
    app: AppHandle,
    manager: State<'_, Arc<BuildManager>>,
    root: String,
    recipe: Option<String>,
) -> Result<u64, String> {
    let manager = Arc::clone(manager.inner());
    let path = config_path(&app)?;
    blocking(move || {
        let root = PathBuf::from(root);
        let text = std::fs::read(&root)
            .map(|b| String::from_utf8_lossy(&b).into_owned())
            .map_err(|e| format!("ルートファイルを読めません: {}: {e}", root.display()))?;
        let loaded = config::load_or_create(&path);
        let cwd = root.parent().unwrap_or(Path::new("."));
        let latexmkrc = build::has_latexmkrc(cwd);
        let mut plan = build::plan(
            &loaded.config.build,
            &root,
            &text,
            recipe.as_deref(),
            latexmkrc,
        )?;
        if let Some(error) = loaded.error {
            plan.notes.insert(0, error);
        }
        if plan.recipe == LATEXMKRC_RECIPE {
            plan.pdf_dir = Some(
                build::runner::query_pdf_dir(&plan.program, &plan.cwd, &plan.doc)
                    .unwrap_or_else(|| plan.cwd.clone()),
            );
        }
        let sink_app = app.clone();
        Ok(manager.start(&root, plan, Arc::new(move |e| emit(&sink_app, e))))
    })
    .await
}

/// 実行中のビルドを止める。止めたものがあれば true
#[tauri::command]
pub async fn cancel_build(manager: State<'_, Arc<BuildManager>>) -> Result<bool, String> {
    let manager = Arc::clone(manager.inner());
    blocking(move || Ok(manager.cancel())).await
}
