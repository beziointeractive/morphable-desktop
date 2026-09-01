/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

// Compiled only for the test binary. The build script pulls the same file in
// with `include!` to generate the shared constants; declaring it here is what
// puts its parsers under `cargo test`, which never looks inside a build script.
#[cfg(test)]
mod constants_parser;

// The unit tests, in one place. They exercise the private core of the modules
// below, so they compile inside this crate rather than under `tests/`, which
// cargo builds as a separate crate that cannot see any of it.
#[cfg(test)]
mod tests;

mod association;
mod durable;
mod easing;
mod export;
mod media;
mod paths;
mod peaks;
mod projects;
mod scope;
mod settings;
mod shell_open;
mod windowing;

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::Manager;
use tauri_plugin_shell::process::CommandChild;

use association::{unregister_file_association, unregister_requested};
use projects::{project_path_from_args, route_opened_project};
use scope::grant_known_projects;
use windowing::{borderless, build_editor_window};

#[cfg(target_os = "windows")]
use association::{is_file_association_registered, register_file_association};

#[cfg(any(target_os = "macos", target_os = "ios", target_os = "android"))]
use projects::handle_opened_projects;

// ===== SHARED CONSTANTS =====
//
// Generated at build time from src/lib/core/constants.ts by build.rs. Supplies
// KNOWN_WINDOW_LABELS, PROJECT_EXTENSION, PROJECT_MIME_TYPE and PROG_ID.
// Editing these values means editing the frontend constants file; the build
// fails rather than drifting if the generator cannot find them.
include!(concat!(env!("OUT_DIR"), "/shared_constants.rs"));

/// A project path supplied on the command line by the operating system when the
/// user opens a document, held until the editor asks for it.
///
/// The editor pulls this rather than the host pushing it. Emitting an event
/// immediately after creating a window races the frontend's listener
/// registration: the payload arrives before the listener exists and the project
/// silently fails to open. Having the window request the value once it has
/// mounted removes the race entirely rather than papering over it with a delay.
#[derive(Default)]
pub(crate) struct PendingProject(pub(crate) Mutex<Option<String>>);

/// The FFmpeg child of the export currently running, if one is.
///
/// Held so a cancellation can reach it. Cancelling used to be checked only by
/// the frame loop, so a cancel that arrived once encoding had finished did
/// nothing at all — leaving FFmpeg running to completion after the user had
/// already asked to stop. Only one export runs at a time, so one slot is
/// enough.
pub(crate) struct MuxProcess(pub(crate) Mutex<Option<CommandChild>>);

fn main() {
    let launch_args: Vec<OsString> = std::env::args_os().collect();

    // Before any window exists, because there is nothing to show: the
    // uninstaller runs this to release the file association it cannot reach
    // itself. The keys live in HKCU and are written by the running
    // application, so an installer — which may not even be the same user — has
    // no way to remove them.
    if unregister_requested(&launch_args) {
        let _ = unregister_file_association();
        return;
    }

    let opened_project = project_path_from_args(&launch_args);

    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            let args: Vec<OsString> = argv.into_iter().map(OsString::from).collect();
            if let Some(path_str) = project_path_from_args(&args) {
                let path = PathBuf::from(path_str);
                route_opened_project(app, &path);
            } else {
                if let Some(editor) = app.get_webview_window(WINDOW_LABEL_EDITOR) {
                    let _ = editor.show();
                    let _ = editor.set_focus();
                } else if let Some(launcher) = app.get_webview_window(WINDOW_LABEL_LAUNCHER) {
                    let _ = launcher.show();
                    let _ = launcher.set_focus();
                }
            }
        }))
        .manage(PendingProject(Mutex::new(opened_project.clone())))
        .manage(MuxProcess(Mutex::new(None)))
        .setup(move |app| {
            grant_known_projects(&app.handle(), opened_project.as_deref());

            #[cfg(target_os = "windows")]
            {
                if !is_file_association_registered(app.handle().clone()) {
                    let _ = register_file_association(app.handle().clone());
                }
            }

            // Launched by opening a document: go straight to the editor and
            // never show the launcher, which is the behaviour a user double
            // clicking a project file expects.
            if let Some(path) = opened_project.clone() {
                let name = Path::new(&path)
                    .file_stem()
                    .map(|s| s.to_string_lossy().to_string())
                    .unwrap_or_else(|| "Project".to_string());

                if let Some(launcher) = app.get_webview_window(WINDOW_LABEL_LAUNCHER) {
                    let _ = launcher.close();
                }

                // The same dimensions the launcher builds it at, read from the
                // same declaration — they had drifted 200px apart, so a project
                // opened by double-click was a different size from the same
                // project opened from the launcher.
                build_editor_window(app.handle(), &name)?;
            }

            #[cfg(target_os = "macos")]
            if let Some(launcher) = app.get_webview_window(WINDOW_LABEL_LAUNCHER) {
                let _ = launcher.set_decorations(true);
            }

            for (_, window) in app.webview_windows() {
                borderless::setup_window(&window.as_ref().window());
            }

            Ok(())
        })
        .on_page_load(|webview, _payload| {
            borderless::setup_window(&webview.window());
        })
        .invoke_handler(tauri::generate_handler![
            windowing::send_to_window,
            windowing::set_window_background,
            settings::save_app_settings,
            settings::load_app_settings,
            peaks::peaks_cache_key,
            peaks::load_cached_peaks,
            peaks::save_cached_peaks,
            settings::save_dock_layout,
            settings::load_dock_layout,
            settings::save_recent_projects,
            settings::load_recent_projects,
            media::verify_file_signature,
            media::identify_header_signature,
            projects::take_pending_project,
            scope::grant_project_scope,
            scope::grant_recent_project,
            scope::grant_asset_files,
            association::register_file_association,
            association::unregister_file_association,
            association::is_file_association_registered,
            association::file_association_status,
            export::mux_export,
            export::cancel_mux,
            export::write_export_file,
            easing::load_easing_presets,
            easing::save_easing_preset,
            easing::delete_easing_preset,
            easing::list_easing_curve_cache,
            easing::save_easing_curve_cache,
            easing::purge_easing_curve_cache,
            shell_open::open_url,
            shell_open::open_in_explorer,
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app, event| {
            // A mux outlives the application otherwise. Tauri v1's child handle
            // has no `Drop` that kills, so closing the window during a mux
            // left FFmpeg running to completion, writing into a staging file
            // that no surviving process would ever rename away.
            if matches!(event, tauri::RunEvent::Exit) {
                let child = app
                    .state::<MuxProcess>()
                    .0
                    .lock()
                    .ok()
                    .and_then(|mut slot| slot.take());
                if let Some(child) = child {
                    let _ = child.kill();
                }
            }

            // A document opened while the app is already running arrives here
            // rather than on the command line. Without this arm the file was
            // dropped: the user double-clicks a project, the app is already in
            // the background, and nothing happens. macOS is the desktop case
            // (the variant is compiled in for macOS/iOS/Android).
            #[cfg(any(target_os = "macos", target_os = "ios", target_os = "android"))]
            if let tauri::RunEvent::Opened { urls } = &event {
                handle_opened_projects(app, urls.clone());
            }
        });
}
