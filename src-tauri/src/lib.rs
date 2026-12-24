mod commands;

use tauri::Manager;

use commands::clipboard::copy_to_clipboard;
use commands::fs::{
    create_dir, create_file, delete_path, list_dir, read_file, rename_path, reveal_in_explorer,
    settings_path, write_file_atomic,
};
use commands::search::{cancel_search, search_files, SearchState};
use commands::watch::{set_watch_roots, unwatch_dir, watch_dir, WatchState};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            app.manage(SearchState::default());
            app.manage(WatchState::new(app.handle().clone()));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_dir,
            read_file,
            write_file_atomic,
            settings_path,
            create_file,
            create_dir,
            rename_path,
            delete_path,
            reveal_in_explorer,
            set_watch_roots,
            watch_dir,
            unwatch_dir,
            search_files,
            cancel_search,
            copy_to_clipboard
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
