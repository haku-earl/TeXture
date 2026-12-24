mod build;
mod commands;
mod config;
mod log_parser;
mod packages;
mod project;
mod snippets;
mod sources;
mod synctex;
#[cfg(test)]
mod testutil;
mod texlive;
mod tikz;

use std::sync::Arc;

use tauri::Manager;

use build::runner::BuildManager;
use commands::packages::PackagesState;
use packages::install::Installer;
use tikz::TikzManager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        // ウィンドウの大きさと位置を次の起動まで覚える
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .manage(project::WatchState::default())
        .manage(Arc::new(BuildManager::default()))
        .manage(Arc::new(TikzManager::default()))
        .manage(Arc::new(PackagesState::default()))
        .manage(Arc::new(Installer::default()))
        .invoke_handler(tauri::generate_handler![
            commands::fs::read_dir,
            commands::fs::read_text_file,
            commands::fs::read_binary_file,
            commands::fs::write_text_file,
            commands::fs::watch_folder,
            commands::build::get_config,
            commands::build::set_config,
            commands::build::resolve_root,
            commands::build::root_candidates,
            commands::build::start_build,
            commands::build::cancel_build,
            commands::build::pdf_path_for,
            commands::synctex::synctex_forward,
            commands::synctex::synctex_inverse,
            commands::tikz::render_tikz,
            commands::tikz::cancel_tikz,
            commands::completion::project_sources,
            commands::completion::list_files,
            commands::completion::read_folder_texts,
            commands::completion::installed_packages,
            commands::completion::get_snippets,
            commands::completion::save_snippet,
            commands::completion::delete_snippet,
            commands::packages::package_catalog,
            commands::packages::search_packages,
            commands::packages::package_alternatives,
            commands::packages::update_from_ctan,
            commands::packages::package_detail,
            commands::packages::open_ctan_page,
            commands::packages::open_manual,
            commands::packages::get_package_folders,
            commands::packages::save_package_folders,
            commands::packages::plan_install,
            commands::packages::install_packages,
            commands::packages::cancel_install,
        ])
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("TeXture の起動に失敗しました");

    app.run(|handle, event| {
        // 終了時に実行中のビルド（latexmk とその子プロセス）を残さない
        if let tauri::RunEvent::Exit = event {
            handle.state::<Arc<BuildManager>>().cancel();
            handle.state::<Arc<TikzManager>>().shutdown();
            handle.state::<Arc<Installer>>().shutdown();
        }
    });
}
