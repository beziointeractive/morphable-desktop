/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

use std::ffi::OsString;
use std::path::Path;

#[cfg(any(target_os = "macos", target_os = "ios", target_os = "android"))]
use std::collections::HashSet;

#[cfg(any(target_os = "macos", target_os = "ios", target_os = "android"))]
use std::path::PathBuf;

use tauri::{Emitter, Manager};

use crate::scope::{grant_directory, has_project_extension, project_directory};
use crate::windowing::{borderless, build_editor_window};
use crate::{PendingProject, WINDOW_LABEL_EDITOR, WINDOW_LABEL_LAUNCHER};

// ===== OS-ROUTED DOCUMENTS (RUNNING APP) =====
//
// A cold start reads its project from argv (`project_path_from_args`). That is
// the only path that existed, and it is what a fully-quit application running
// from Finder gets. It is not what an *already-running* application gets: macOS
// and friends deliver a file to a live app through the event loop, and without
// a listener that document lands nowhere while the app carries on in the
// background. The events come from `src/lib/core/constants.ts`; they must not drift
// from the strings the frontend listens for.

/// Extract a project path from the arguments the operating system passed.
///
/// Returns the first argument that names an existing file with the project
/// extension. Anything else, including the flags a debug launch adds, is
/// ignored rather than treated as a path.
pub(crate) fn project_path_from_args(args: &[OsString]) -> Option<String> {
    args.iter().skip(1).find_map(|arg| {
        let path = Path::new(arg);
        let names_a_project = has_project_extension(path) && path.is_file();

        if !names_a_project {
            return None;
        }

        // `OsString` rather than `String` because `std::env::args()` panics on
        // an argument that is not valid Unicode — which is a filename the user
        // chose, on a path that runs before any window exists to report a
        // crash. A path this build cannot represent is skipped instead: the
        // pending slot and the IPC channel that drains it are both `String`, so
        // it could never have reached the frontend, and the launcher opens as
        // it does for any other launch.
        match path.to_str() {
            Some(text) => Some(text.to_string()),
            None => {
                eprintln!("[morphable] ignoring a project path that is not valid Unicode");
                None
            }
        }
    })
}

/// Hand the editor the project the user opened, clearing it so a later reload
/// does not reopen it.
#[tauri::command]
pub fn take_pending_project(state: tauri::State<PendingProject>) -> Option<String> {
    state.0.lock().ok().and_then(|mut slot| slot.take())
}

/// Sent to the editor to load a project into it. Mirrors
/// `WINDOW_EVENTS.loadProject` in the frontend.
const LOAD_PROJECT_EVENT: &str = "load-project";

/// Sent to the launcher to open a project the OS handed us. Mirrors
/// `WINDOW_EVENTS.openProject` in the frontend.
const OPEN_PROJECT_EVENT: &str = "open-project";

/// Convert an OS file URL into a filesystem path, when the scheme is `file`.
///
/// `RunEvent::Opened` carries `file://` URLs on macOS. A URL that is not a file
/// scheme, or that cannot map to a local path, is the operating system's own
/// business (a web link, for instance) and is not a project this application
/// could address anyway.
#[cfg(any(target_os = "macos", target_os = "ios", target_os = "android"))]
fn file_url_to_path(url: &tauri::Url) -> Option<PathBuf> {
    if url.scheme() != "file" {
        return None;
    }
    url.to_file_path().ok()
}

/// Route one OS-opened project at runtime.
///
/// The launcher is the designated entry point, but the editor may already be
/// open — on macOS an application stays running with all windows closed, and
/// on Windows/Linux single-instance delivers double-clicked files here:
///
///   * editor already open → tell it to load the project (raise + emit), so a
///     second double-click replaces the project in a window that is already up;
///   * otherwise launcher open → ask it to open the project, reusing the exact
///     create-or-raise path a user-initiated open takes;
///   * otherwise no window → park the path in `PendingProject` and build the
///     editor window directly.
///
/// In every branch the project directory is granted to both scopes first, so a
/// project's media loads rather than showing up as missing. The grant is
/// idempotent (`grant_directory` widens an existing grant), so the repeated
/// call for a project already open this session costs nothing but a scope walk.
pub(crate) fn route_opened_project(app: &tauri::AppHandle, path: &Path) {
    if !has_project_extension(path) || !path.is_file() {
        return;
    }

    if let Some(directory) = project_directory(path) {
        grant_directory(app, &directory);
    }

    // A live editor is the fastest and least surprising target: raise it and
    // load straight in, exactly what the launcher itself does when it finds an
    // editor already open under that label.
    if let Some(editor) = app.get_webview_window(WINDOW_LABEL_EDITOR) {
        let _ = editor.show();
        let _ = editor.set_focus();
        let _ = editor.emit(LOAD_PROJECT_EVENT, path.to_string_lossy().to_string());
        return;
    }

    // Otherwise ask the launcher to open it; the launcher owns the create-or-
    // raise logic for the editor and the sizing that goes with it.
    if let Some(launcher) = app.get_webview_window(WINDOW_LABEL_LAUNCHER) {
        let _ = launcher.emit(OPEN_PROJECT_EVENT, path.to_string_lossy().to_string());
        return;
    }

    // No window is up yet (or all windows were closed). Park it for the editor
    // to pull once it mounts, and spawn the editor window directly.
    if let Some(state) = app.try_state::<PendingProject>() {
        if let Ok(mut slot) = state.0.lock() {
            *slot = Some(path.to_string_lossy().to_string());
        }
    }

    let name = path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "Project".to_string());

    if let Ok(window) = build_editor_window(app, &name) {
        borderless::setup_window(&window.as_ref().window());
    }
}

/// Open every project the operating system routed to an already-running app.
#[cfg(any(target_os = "macos", target_os = "ios", target_os = "android"))]
pub(crate) fn handle_opened_projects(app: &tauri::AppHandle, urls: Vec<tauri::Url>) {
    let mut seen: HashSet<PathBuf> = HashSet::new();
    for url in urls {
        let Some(path) = file_url_to_path(&url) else {
            continue;
        };
        let Ok(path) = path.canonicalize() else {
            continue;
        };
        if seen.insert(path.clone()) {
            route_opened_project(app, &path);
        }
    }
}
