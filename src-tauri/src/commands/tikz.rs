//! TikZ プレビューの Tauri コマンド。

use std::path::Path;
use std::sync::Arc;

use tauri::{AppHandle, State};

use super::blocking;
use super::build::{config_path, make_plan};
use crate::tikz::{Engine, Outcome, Request, TikzManager};

/// 図を SVG にする。`root` はルートファイル（決まらなければ None）、`recipe` はツールバーで選んだレシピ。
/// 前のプレビューが実行中なら止めてから始める
#[tauri::command]
pub async fn render_tikz(
    app: AppHandle,
    manager: State<'_, Arc<TikzManager>>,
    root: Option<String>,
    recipe: Option<String>,
    preamble: String,
    body: String,
) -> Result<Outcome, String> {
    let manager = Arc::clone(manager.inner());
    let config = config_path(&app)?;
    blocking(move || {
        let root = root.as_deref().map(Path::new);
        manager.render(&Request {
            engine: engine_of(&config, root, recipe.as_deref()),
            preamble,
            body,
            root_dir: root.and_then(Path::parent).map(Path::to_path_buf),
        })
    })
    .await
}

/// 文書のビルドと同じ TeX を使う
fn engine_of(config: &Path, root: Option<&Path>, recipe: Option<&str>) -> Engine {
    let Some(root) = root else {
        return Engine::Uplatex;
    };
    let rc = root.parent().and_then(|dir| {
        [".latexmkrc", "latexmkrc"]
            .iter()
            .find_map(|name| std::fs::read_to_string(dir.join(name)).ok())
    });
    match rc {
        Some(rc) => Engine::detect(&rc),
        None => make_plan(config, root, recipe)
            .map_or(Engine::Uplatex, |plan| Engine::detect(&plan.command_line())),
    }
}

#[tauri::command]
pub async fn cancel_tikz(manager: State<'_, Arc<TikzManager>>) -> Result<(), String> {
    let manager = Arc::clone(manager.inner());
    blocking(move || {
        manager.cancel();
        Ok(())
    })
    .await
}
