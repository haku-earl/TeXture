//! 設定・ルートファイル解決・ビルドの Tauri コマンド。

use std::path::{Path, PathBuf};
use std::sync::Arc;

use tauri::{AppHandle, Emitter, State};

use super::{blocking, settings_dir};
use crate::build::runner::{BuildEvent, BuildManager};
use crate::build::{self, LATEXMKRC_RECIPE, Plan};
use crate::config::{self, Loaded};
use crate::project::{self, RootResolution};

pub(super) fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(settings_dir(app)?.join(config::FILE_NAME))
}

/// 設定を読む。無ければひな形を作る
#[tauri::command]
pub async fn get_config(app: AppHandle) -> Result<Loaded, String> {
    let path = config_path(&app)?;
    blocking(move || Ok(config::load_or_create(&path))).await
}

/// 設定の 1 項目を書き換え、読み直した設定を返す
#[tauri::command]
pub async fn set_config(
    app: AppHandle,
    section: String,
    key: String,
    value: serde_json::Value,
) -> Result<Loaded, String> {
    let path = config_path(&app)?;
    blocking(move || config::save_value(&path, &section, &key, &value)).await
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
        let plan = make_plan(&path, &root, recipe.as_deref())?;
        let sink_app = app.clone();
        Ok(manager.start(&root, plan, Arc::new(move |e| emit(&sink_app, e))))
    })
    .await
}

/// 設定を読み、ルートファイルのビルドの内容を組み立てる。`.latexmkrc` があれば出力先を latexmk に問い合わせる
pub(super) fn make_plan(
    config_path: &Path,
    root: &Path,
    recipe: Option<&str>,
) -> Result<Plan, String> {
    let text = std::fs::read(root)
        .map(|b| String::from_utf8_lossy(&b).into_owned())
        .map_err(|e| format!("ルートファイルを読めません: {}: {e}", root.display()))?;
    let loaded = config::load_or_create(config_path);
    let cwd = root.parent().unwrap_or(Path::new("."));
    let latexmkrc = build::has_latexmkrc(cwd);
    let mut plan = build::plan(&loaded.config.build, root, &text, recipe, latexmkrc)?;
    if let Some(error) = loaded.error {
        plan.notes.insert(0, error);
    }
    if plan.recipe == LATEXMKRC_RECIPE {
        let (pdf_dir, log_dir) = build::runner::query_dirs(&plan.program, &plan.cwd, &plan.doc)
            .unwrap_or_else(|| (plan.cwd.clone(), plan.cwd.clone()));
        plan.pdf_dir = Some(pdf_dir);
        plan.log_dir = Some(log_dir);
    }
    Ok(plan)
}

/// ルートファイルをビルドしたときの PDF の場所（設定の出力先から求める）。まだ無ければ None
#[tauri::command]
pub async fn pdf_path_for(
    app: AppHandle,
    root: String,
    recipe: Option<String>,
) -> Result<Option<String>, String> {
    let path = config_path(&app)?;
    blocking(move || {
        let plan = make_plan(&path, Path::new(&root), recipe.as_deref())?;
        Ok(plan
            .pdf_path()
            .filter(|p| p.is_file())
            .map(|p| p.to_string_lossy().into_owned()))
    })
    .await
}

/// 実行中のビルドを止める。止めたものがあれば true
#[tauri::command]
pub async fn cancel_build(manager: State<'_, Arc<BuildManager>>) -> Result<bool, String> {
    let manager = Arc::clone(manager.inner());
    blocking(move || Ok(manager.cancel())).await
}
