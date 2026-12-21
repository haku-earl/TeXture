mod commands;
mod project;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(project::WatchState::default())
        .invoke_handler(tauri::generate_handler![
            commands::fs::read_dir,
            commands::fs::read_text_file,
            commands::fs::write_text_file,
            commands::fs::watch_folder,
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
        .run(tauri::generate_context!())
        .expect("TeXture の起動に失敗しました");
}
