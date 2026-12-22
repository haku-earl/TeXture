mod build;
mod commands;
mod config;
mod log_parser;
mod project;
mod synctex;
#[cfg(test)]
mod testutil;

use std::sync::Arc;

use tauri::Manager;

use build::runner::BuildManager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(project::WatchState::default())
        .manage(Arc::new(BuildManager::default()))
        .invoke_handler(tauri::generate_handler![
            commands::fs::read_dir,
            commands::fs::read_text_file,
            commands::fs::read_binary_file,
            commands::fs::write_text_file,
            commands::fs::watch_folder,
            commands::build::get_config,
            commands::build::resolve_root,
            commands::build::root_candidates,
            commands::build::start_build,
            commands::build::cancel_build,
            commands::build::pdf_path_for,
            commands::synctex::synctex_forward,
            commands::synctex::synctex_inverse,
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
        }
    });
}
