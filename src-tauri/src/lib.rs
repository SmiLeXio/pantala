mod commands;

use tauri::Manager;
use tauri::webview::{PermissionKind, PermissionResponse};

use commands::clipboard::copy_to_clipboard;
use commands::db::{
    db_cancel_query, db_connection_delete, db_connection_save, db_connections_load, db_disconnect,
    db_execute, db_history_load, db_history_save, db_list_columns, db_list_databases,
    db_list_indexes, db_list_tables, db_open_session, db_scan_local_connections, db_table_data,
    db_table_save, db_test_connection, DbState,
};

use commands::fs::{
    app_version, create_dir, create_file, delete_path, list_dir, open_external_url, read_binary_file,
    read_file, rename_path, reveal_in_explorer, settings_path, write_binary_file, write_file_atomic,
};
use commands::git::{
    git_abort_operation, git_apply_patch, git_branches, git_change_stats, git_checkout, git_commit,
    git_commit_files, git_conflict_files, git_create_branch, git_delete_branch, git_diff,
    git_discard, git_fetch, git_file_pair, git_find_repo, git_ignore_path, git_log, git_merge,
    git_operation_action, git_operation_status, git_output_clear, git_output_list, git_pull,
    git_push, git_reflog, git_reflog_reset, git_rename_branch, git_resolve_conflict, git_stage,
    git_stash_apply, git_stash_drop, git_stash_files, git_stash_list, git_stash_push, git_status,
    git_tag_create, git_tag_delete, git_tags, git_unstage, git_worktree_add, git_worktree_prune,
    git_worktree_remove, git_worktrees,
};
use commands::remote::{
    remote_history_append, remote_history_clear, remote_history_load, remote_host_clear_secret,
    remote_host_delete, remote_host_save, remote_host_set_secret, remote_hosts_load,
    remote_script_delete, remote_script_save, remote_scripts_export, remote_scripts_import,
    remote_scripts_load, remote_sftp_cancel_transfer, remote_sftp_chmod, remote_sftp_close,
    remote_sftp_connect, remote_sftp_download, remote_sftp_list, remote_sftp_mkdir,
    remote_sftp_read_text, remote_sftp_realpath, remote_sftp_remove, remote_sftp_rename,
    remote_sftp_upload, remote_sftp_upload_bytes, remote_sftp_write_text, remote_shutdown, remote_ssh_connect,
    remote_ssh_disconnect, remote_ssh_resize, remote_ssh_write, remote_template_expand,
    remote_template_params, RemoteState,
};
use commands::search::{cancel_search, search_content, search_files, SearchState};
use commands::terminal::{terminal_close, terminal_open, terminal_resize, terminal_write, TerminalState};
use commands::update::{download_update, install_update};
use commands::watch::{set_watch_roots, unwatch_dir, watch_dir, WatchState};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        // The app is a local editor; its own paste/copy paths need clipboard read
        // without WebView2 showing a browser permission prompt every time.
        .on_permission_request(|_, kind| match kind {
            PermissionKind::ClipboardRead => PermissionResponse::Allow,
            _ => PermissionResponse::Default,
        })
        .setup(|app| {
            app.manage(SearchState::default());
            app.manage(DbState::default());
            app.manage(WatchState::new(app.handle().clone()));
            app.manage(TerminalState::default());
            app.manage(RemoteState::default());
            let git_state = commands::git::init_git_state(app.handle().clone());
            app.manage(git_state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_dir,
            read_file,
            read_binary_file,
            write_binary_file,
            db_connections_load,
            db_connection_save,
            db_connection_delete,
            db_scan_local_connections,
            db_test_connection,
            db_open_session,
            db_disconnect,
            db_list_databases,
            db_list_tables,
            db_list_columns,
            db_list_indexes,
            db_table_data,
            db_table_save,
            db_execute,
            db_cancel_query,
            db_history_load,
            db_history_save,
            write_file_atomic,
            app_version,
            download_update,
            install_update,
            settings_path,
            create_file,
            create_dir,
            rename_path,
            delete_path,
            reveal_in_explorer,
            open_external_url,
            set_watch_roots,
            watch_dir,
            unwatch_dir,
            search_files,
            cancel_search,
            search_content,
            copy_to_clipboard,
            git_find_repo,
            git_output_list,
            git_output_clear,
            git_apply_patch,
            git_abort_operation,
            terminal_open,
            terminal_write,
            terminal_resize,
            terminal_close,
            remote_hosts_load,
            remote_host_save,
            remote_host_delete,
            remote_host_set_secret,
            remote_host_clear_secret,
            remote_ssh_connect,
            remote_ssh_write,
            remote_ssh_resize,
            remote_ssh_disconnect,
            remote_sftp_connect,
            remote_sftp_list,
            remote_sftp_realpath,
            remote_sftp_mkdir,
            remote_sftp_rename,
            remote_sftp_remove,
            remote_sftp_chmod,
            remote_sftp_read_text,
            remote_sftp_write_text,
            remote_sftp_close,
            remote_sftp_upload,
            remote_sftp_download,
            remote_sftp_upload_bytes,
            remote_sftp_cancel_transfer,
            remote_scripts_load,
            remote_script_save,
            remote_script_delete,
            remote_scripts_import,
            remote_scripts_export,
            remote_history_load,
            remote_history_append,
            remote_history_clear,
            remote_template_params,
            remote_template_expand,
            remote_shutdown,
            git_status,
            git_change_stats,
            git_branches,
            git_worktrees,
            git_worktree_add,
            git_worktree_remove,
            git_worktree_prune,
            git_merge,
            git_checkout,
            git_create_branch,
            git_rename_branch,
            git_delete_branch,
            git_stage,
            git_unstage,
            git_discard,
            git_ignore_path,
            git_commit,
            git_commit_files,
            git_log,
            git_diff,
            git_file_pair,
            git_fetch,
            git_pull,
            git_push,
            git_conflict_files,
            git_resolve_conflict,
            git_operation_status,
            git_operation_action,
            git_stash_push,
            git_stash_list,
            git_stash_files,
            git_stash_apply,
            git_stash_drop,
            git_tags,
            git_tag_create,
            git_tag_delete,
            git_reflog,
            git_reflog_reset
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
