//! パッケージ検索の Tauri コマンド（SPEC.md §4.9）。

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};

use serde_json::value::{RawValue, to_raw_value};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

use super::blocking;
use crate::build::runner::detach;
use crate::config;
use crate::packages::ctan::{self, Detail};
use crate::packages::folders::{self, Folders};
use crate::packages::install::{InstallPlan, InstallResult, Installer, Progress};
use crate::packages::{Library, SearchResult, Used};

/// 初めて使うときに作り、CTAN の情報を取得したら作り直す
#[derive(Default)]
pub struct PackagesState(Mutex<Option<Arc<Library>>>);

impl PackagesState {
    fn library(&self, cache: &Path) -> Result<Arc<Library>, String> {
        // 作っている間に次の呼び出しが来たら、終わるのを待って同じものを使う
        let mut slot = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(library) = &*slot {
            return Ok(Arc::clone(library));
        }
        let library = Arc::new(Library::load(cache)?);
        // TeX Live が見つからなかったら、次に開いたときに探し直す
        if library.catalog.texlive || library.catalog.ctan_updated.is_some() {
            *slot = Some(Arc::clone(&library));
        }
        Ok(library)
    }

    fn reload(&self, cache: &Path) -> Result<Arc<Library>, String> {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = None;
        self.library(cache)
    }
}

type Shared<'a> = State<'a, Arc<PackagesState>>;

fn settings_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .config_dir()
        .map_err(|e| format!("設定フォルダが分かりません: {e}"))?
        .join(config::DIR_NAME))
}

/// CTAN から取得したものを置くフォルダ
fn cache_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(settings_dir(app)?.join("pkgindex"))
}

fn catalog_json(library: &Library) -> Result<Box<RawValue>, String> {
    to_raw_value(&library.catalog).map_err(|e| format!("内部エラー: {e}"))
}

/// パッケージと分類の一覧
#[tauri::command]
pub async fn package_catalog(app: AppHandle, state: Shared<'_>) -> Result<Box<RawValue>, String> {
    let (state, cache) = (Arc::clone(state.inner()), cache_dir(&app)?);
    blocking(move || catalog_json(&*state.library(&cache)?)).await
}

#[tauri::command]
pub async fn search_packages(
    app: AppHandle,
    state: Shared<'_>,
    text: String,
) -> Result<SearchResult, String> {
    let (state, cache) = (Arc::clone(state.inner()), cache_dir(&app)?);
    blocking(move || state.library(&cache)?.search(&text)).await
}

/// 文書で使っているパッケージ（`\usepackage` に書かれた名前）の代わりになるもの
#[tauri::command]
pub async fn package_alternatives(
    app: AppHandle,
    state: Shared<'_>,
    names: Vec<String>,
    classes: bool,
) -> Result<Vec<Used>, String> {
    let (state, cache) = (Arc::clone(state.inner()), cache_dir(&app)?);
    blocking(move || Ok(state.library(&cache)?.alternatives(&names, classes))).await
}

/// CTAN からパッケージの一覧（`topic` があれば、その分類に属するもの）を取得し、新しい一覧を返す
#[tauri::command]
pub async fn update_from_ctan(
    app: AppHandle,
    state: Shared<'_>,
    topic: Option<String>,
) -> Result<Box<RawValue>, String> {
    let (state, cache) = (Arc::clone(state.inner()), cache_dir(&app)?);
    blocking(move || {
        match topic {
            Some(topic) => ctan::update_topic(&cache, &topic)?,
            None => ctan::update_packages(&cache)?,
        }
        catalog_json(&*state.reload(&cache)?)
    })
    .await
}

/// CTAN の詳細（版、更新日、説明）
#[tauri::command]
pub async fn package_detail(
    app: AppHandle,
    state: Shared<'_>,
    name: String,
) -> Result<Detail, String> {
    let (state, cache) = (Arc::clone(state.inner()), cache_dir(&app)?);
    blocking(move || {
        let library = state.library(&cache)?;
        ctan::detail(&cache, &known(&library, &name)?.key)
    })
    .await
}

fn known<'a>(library: &'a Library, name: &str) -> Result<&'a crate::packages::Package, String> {
    library
        .find(name)
        .ok_or_else(|| format!("パッケージが見つかりません: {name}"))
}

/// 既定のブラウザーで CTAN のページを開く
#[tauri::command]
pub async fn open_ctan_page(app: AppHandle, state: Shared<'_>, name: String) -> Result<(), String> {
    let (state, cache) = (Arc::clone(state.inner()), cache_dir(&app)?);
    blocking(move || {
        let library = state.library(&cache)?;
        let key = &known(&library, &name)?.key;
        if !ctan::is_valid_key(key) {
            return Err(format!("パッケージの名前が正しくありません: {key}"));
        }
        tauri_plugin_opener::open_url(format!("https://ctan.org/pkg/{key}"), None::<&str>)
            .map_err(|e| format!("ブラウザーを開けません: {e}"))
    })
    .await
}

/// `texdoc` で見つけたマニュアルを、既定のアプリで開く
#[tauri::command]
pub async fn open_manual(app: AppHandle, state: Shared<'_>, name: String) -> Result<(), String> {
    let (state, cache) = (Arc::clone(state.inner()), cache_dir(&app)?);
    blocking(move || {
        let library = state.library(&cache)?;
        let name = &known(&library, &name)?.name;
        let mut command = Command::new("texdoc");
        // -l: 開かずに一覧を出す、-M: 機械で読める形式
        command.args(["-l", "-M", name]).stdin(Stdio::null());
        detach(&mut command);
        let output = command
            .output()
            .map_err(|e| format!("texdoc を実行できません: {e}"))?;
        let path = first_manual(&String::from_utf8_lossy(&output.stdout))
            .filter(|p| p.is_file())
            .ok_or_else(|| format!("{name} のマニュアルは、このパソコンに見つかりません"))?;
        tauri_plugin_opener::open_path(&path, None::<&str>)
            .map_err(|e| format!("{} を開けません: {e}", path.display()))
    })
    .await
}

/// `texdoc -l -M` の出力（名前、点数、場所、言語、説明のタブ区切り）の先頭のもの。説明書でない形式は開かない
fn first_manual(output: &str) -> Option<PathBuf> {
    output
        .lines()
        .filter_map(|line| line.split('\t').nth(2))
        .map(|path| PathBuf::from(path.trim()))
        .find(|path| {
            let extension = path.extension().map(|e| e.to_string_lossy().to_lowercase());
            matches!(
                extension.as_deref(),
                Some("pdf" | "html" | "htm" | "txt" | "md" | "ps" | "dvi")
            )
        })
}

#[tauri::command]
pub async fn get_package_folders(app: AppHandle) -> Result<Folders, String> {
    let path = settings_dir(&app)?.join(folders::FILE_NAME);
    blocking(move || folders::load(&path)).await
}

#[tauri::command]
pub async fn save_package_folders(app: AppHandle, folders: Folders) -> Result<(), String> {
    let path = settings_dir(&app)?.join(folders::FILE_NAME);
    blocking(move || folders::save(&path, &folders)).await
}

/// 画面から渡された名前を、(一覧での名前, CTAN での名前) にする。入っているものは除く
fn missing(library: &Library, names: &[String]) -> Result<Vec<(String, String)>, String> {
    let mut found = Vec::new();
    for name in names {
        let package = known(library, name)?;
        if !package.installed {
            found.push((package.name.clone(), package.key.clone()));
        }
    }
    Ok(found)
}

/// 入れられるものを調べる
#[tauri::command]
pub async fn plan_install(
    app: AppHandle,
    state: Shared<'_>,
    installer: State<'_, Arc<Installer>>,
    names: Vec<String>,
) -> Result<InstallPlan, String> {
    let (state, cache) = (Arc::clone(state.inner()), cache_dir(&app)?);
    let installer = Arc::clone(installer.inner());
    blocking(move || {
        let library = state.library(&cache)?;
        installer.plan(&missing(&library, &names)?, &library.texlive_names())
    })
    .await
}

/// 入れて、終わったら結果を返す。画面の一覧は package_catalog で読み直す
#[tauri::command]
pub async fn install_packages(
    app: AppHandle,
    state: Shared<'_>,
    installer: State<'_, Arc<Installer>>,
    names: Vec<String>,
    progress: Channel<Progress>,
) -> Result<InstallResult, String> {
    let (state, cache) = (Arc::clone(state.inner()), cache_dir(&app)?);
    let installer = Arc::clone(installer.inner());
    blocking(move || {
        let library = state.library(&cache)?;
        let wanted = missing(&library, &names)?;
        let result = installer.install(&wanted, &library.texlive_names(), |p| {
            let _ = progress.send(p);
        });
        crate::texlive::forget();
        state.reload(&cache)?;
        result
    })
    .await
}

#[tauri::command]
pub async fn cancel_install(installer: State<'_, Arc<Installer>>) -> Result<(), String> {
    let installer = Arc::clone(installer.inner());
    blocking(move || {
        installer.cancel();
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn texdoc_の出力から先頭の説明書を選ぶ() {
        let output = "x\t9.0\tC:\\日本 語\\x.sty\t\tstyle\nx\t7.0\tc:\\doc\\x.pdf\t\tPackage documentation\nx\t1\tc:\\doc\\y.pdf\t\t\n";
        assert_eq!(first_manual(output), Some(PathBuf::from("c:\\doc\\x.pdf")));
        assert_eq!(first_manual("Sorry, no documentation\n"), None);
        assert_eq!(first_manual(""), None);
    }
}
