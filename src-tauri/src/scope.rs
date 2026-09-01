/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use tauri::Manager;
use tauri_plugin_fs::FsExt;

use crate::paths::resolve_read_path;
use crate::settings::load_recent_projects;
use crate::PROJECT_EXTENSION;

// ===== FILESYSTEM SCOPE =====
//
// The allowlist names almost nothing: the export scratch directory and the
// easing thumbnail cache, both inside the application's own data folder. Every
// other path the frontend may touch is a project the user has chosen, and is
// opened to it here at the moment that choice is made.
//
// The alternative is to name the user's Documents, Desktop and Downloads in the
// allowlist, which is what this replaces. That hands `@tauri-apps/api/fs` the
// run of those trees and makes every validated command below decorative, since
// a caller can simply not use them.

/// Whether this path carries the project extension.
///
/// One function because three places asked the same question three ways, and
/// two of them answered differently. `project_path_from_args` compared without
/// regard to case; the other two compared exactly. On Windows, where the
/// filesystem does not distinguish them, `Project.MRP` is an ordinary file:
/// double-clicking it opened the editor, and then `names_a_project` refused to
/// grant its folder and `is_grantable_project` dropped it from the startup
/// grant — so the project opened with every image reported missing, and could
/// not be saved back to the place it came from.
pub(crate) fn has_project_extension(path: &Path) -> bool {
    path.extension()
        .map(|ext| ext.eq_ignore_ascii_case(PROJECT_EXTENSION))
        .unwrap_or(false)
}

/// The directory a project file sits in, when it has a usable one.
pub(crate) fn project_directory(project: &Path) -> Option<PathBuf> {
    match project.parent() {
        Some(directory) if !directory.as_os_str().is_empty() => Some(directory.to_path_buf()),
        _ => None,
    }
}

/// Opens one directory to the frontend.
///
/// Both scopes, because they answer different questions: the filesystem one
/// carries `readFile` and its neighbours, the asset protocol one carries what
/// the renderer is allowed to display. Granting either alone opens a project
/// whose pictures do not appear, or shows pictures from a project that cannot
/// be read.
///
/// Recursive, because a project's media is commonly kept in a subfolder beside
/// it — and safe to be, because recursion only ever widens downward. What
/// bounds a document naming a path outside its own tree is this scope, not the
/// document: the writer refuses to record an ascending relative reference and
/// the reader now refuses to resolve one, but neither is a property a
/// hand-written file has to have.
pub(crate) fn grant_directory(app: &tauri::AppHandle, directory: &Path) {
    // Reported rather than discarded. A grant that does not take opens the
    // project with every image reported missing, which is exactly the symptom
    // the note above describes — and there was nothing anywhere to connect the
    // two. It only fails on a glob the scope cannot build, so this is a line in
    // a log rather than a dialog.
    if let Err(error) = app.fs_scope().allow_directory(directory, true) {
        eprintln!(
            "could not grant read access to {}: {}",
            directory.display(),
            error
        );
    }
    if let Err(error) = app.asset_protocol_scope().allow_directory(directory, true) {
        eprintln!(
            "could not grant display access to {}: {}",
            directory.display(),
            error
        );
    }
}

/// Whether a remembered path may be turned into a grant at the next launch.
///
/// The recents list is where a startup grant comes from, and the comment that
/// used to sit above it said the list was safe because "only the commands below
/// write" it — which is true and is not the same thing, because
/// `save_recent_projects` *is* one of those commands and takes its contents
/// from the webview. It checked a size and that the payload parsed as JSON;
/// every `path` string in it was then handed to `grant_directory` on the next
/// launch, before any window loaded, with no check at all.
///
/// One line was enough to undo the narrowed allowlist permanently:
/// `save_recent_projects` with `[{"path": "C:\x.mrp"}]` makes the parent
/// directory `C:\`, and `allow_directory(_, true)` then registers `C:\**` in
/// both the filesystem scope and the asset scope. From the next start, ordinary
/// `readFile`, `writeFile` and `removeFile` reach the whole drive and `asset:`
/// renders any file on it — which is precisely the reach the allowlist was
/// narrowed to `$APPDATA/ffmpeg-work` to withhold.
///
/// Filtered on read rather than refused on write, for the reason
/// `validate_easing_key` gives about rejecting over sanitising, inverted: the
/// frontend's own list is its business and dropping entries from under it would
/// desynchronise the two. What the *host* may act on is the host's business.
///
/// The bare-name branch of `names_a_project` is deliberately not honoured here.
/// It exists so a save dialog that returns a name with no extension still names
/// a project, and a startup grant has no dialog behind it.
pub(crate) fn is_grantable_project(path: &Path) -> bool {
    if !has_project_extension(path) {
        return false;
    }

    // A project directly on a drive root would grant the drive. Nothing legible
    // is lost by refusing it, and it is the whole of the escalation above.
    match path.parent() {
        Some(parent) => parent.parent().is_some(),
        None => false,
    }
}

/// The projects the recents list offers, read by the host rather than supplied.
///
/// The list itself is webview-writable — see `is_grantable_project` — so what
/// comes back is filtered to entries that name a real project file sitting
/// somewhere a grant can reasonably reach.
fn remembered_project_paths(app: &tauri::AppHandle) -> Vec<PathBuf> {
    let stored = match load_recent_projects(app.clone()) {
        Ok(json) => json,
        Err(_) => return Vec::new(),
    };

    let entries: Vec<serde_json::Value> = serde_json::from_str(&stored).unwrap_or_default();
    entries
        .iter()
        .filter_map(|entry| entry.get("path").and_then(|path| path.as_str()))
        .map(PathBuf::from)
        .filter(|path| is_grantable_project(path))
        // Existence is checked here rather than inside the predicate so the
        // predicate stays pure: a remembered project that has since been
        // deleted or unplugged grants nothing.
        .filter(|path| path.is_file())
        .collect()
}

/// Opens every project the frontend can name without the user picking a file.
///
/// Runs before any window loads. The launcher reads the recents list as it
/// mounts, and checking whether each project still exists is itself a scoped
/// read — so a grant that arrived later would arrive after the list had already
/// pruned every entry as missing.
pub(crate) fn grant_known_projects(app: &tauri::AppHandle, launched_with: Option<&str>) {
    let mut projects = remembered_project_paths(app);

    // A double-clicked document is in neither the recents list nor a dialog.
    if let Some(path) = launched_with {
        projects.push(PathBuf::from(path));
    }

    // Recents share directories, and every pattern granted is one more the
    // scope check walks on each call.
    let mut granted: HashSet<PathBuf> = HashSet::new();
    for project in projects {
        if let Some(directory) = project_directory(&project) {
            if granted.insert(directory.clone()) {
                grant_directory(app, &directory);
            }
        }
    }
}

/// Opens the directory of a project the user has just chosen to open.
///
/// The path is named by the webview, so it may name only a path the webview can
/// already reach: one the user selected in a dialog this session, or one
/// `grant_known_projects` opened at startup. Without that condition the command
/// would hand straight back the reach the allowlist exists to withhold.
///
/// Needed even for a dialog-picked project, because the dialog grants the file
/// the user clicked and nothing else — and a project's media has not been
/// through a dialog at all.
#[tauri::command]
pub fn grant_project_scope(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let project = PathBuf::from(&path);

    if !names_a_project(&project) {
        return Err("That is not a project file.".to_string());
    }
    if !app.fs_scope().is_allowed(&project) {
        return Err("That project has not been opened by the user.".to_string());
    }

    if let Some(directory) = project_directory(&project) {
        grant_directory(&app, &directory);
    }
    Ok(())
}

/// Opens the directory of a project the recents list offers, and reports
/// whether the project is still on disk.
///
/// The startup grant is a snapshot. `grant_known_projects` reads the recents
/// list once, before any window loads, and a remembered project that was not on
/// disk at that moment — deleted since, or on a volume that was not mounted yet
/// — is granted nothing. The launcher goes on listing it, because a check that
/// cannot run is "unknown" rather than "gone", so the entry stays in front of
/// the user and every action on it then failed at the scope: `path not allowed
/// on the configured scope`, naming a path the user could see on the screen.
///
/// Deleting was the worst of the four. The entry the user was trying to get rid
/// of was stale precisely because its file had gone, and the delete refused at
/// the one step that had nothing left to do — so the entry could not be removed
/// by the only control offered for removing it.
///
/// `grant_project_scope` cannot answer this. It admits a path the webview can
/// already reach, which is exactly what a project outside the startup snapshot
/// is not.
///
/// The admission rule here is `is_grantable_project`: the startup grant's own
/// rule, applied to one path rather than a list. The set of directories the
/// recents list can open is therefore unchanged — what changes is that opening
/// one no longer waits for a restart.
///
/// `Ok(false)` says the file is not there and nothing was granted. It is an
/// answer rather than a failure: it is what lets the caller drop a stale entry
/// instead of reporting an error against it.
#[tauri::command]
pub fn grant_recent_project(app: tauri::AppHandle, path: String) -> Result<bool, String> {
    let project = PathBuf::from(&path);

    if !is_grantable_project(&project) {
        return Err("That is not a project file this can open.".to_string());
    }

    // Before the grant rather than left to the caller, because a directory
    // opened for a project that is not in it is reach bought for nothing.
    if !project.is_file() {
        return Ok(false);
    }

    if let Some(directory) = project_directory(&project) {
        grant_directory(&app, &directory);
    }
    Ok(true)
}

/// How many media references one project may open.
///
/// A grant is a pattern the scope walks on every later check, so an unbounded
/// list is a way to make the application slow rather than a way to read
/// anything. Well past any real project, and small enough to stay cheap.
const MAX_ASSET_GRANTS: usize = 512;

/// Opens the individual media files a project refers to.
///
/// `grant_project_scope` covers media kept beside the project, which is the
/// common arrangement and the only one that worked: the asset scope in
/// `tauri.conf.json` carries the easing cache and nothing else, so a video the
/// user picked from their Videos folder and a project saved to the Desktop had
/// no overlap at all. The reference survived the save — it is stored absolute
/// once it cannot be made relative — and came back as an `asset:` URL the
/// protocol then refused, so the object loaded with no picture and no error.
///
/// Per **file**, not per directory. `grant_directory` is recursive, and the
/// escalation `is_grantable_project` exists to stop is exactly what a document
/// naming `C:\clip.mp4` would otherwise reproduce here: the parent is the drive
/// root, and one grant would hand the webview the whole of it. A file grant
/// cannot widen to a tree, and a document referring to a hundred files needs a
/// hundred of them — which is the honest cost of the thing being asked for.
///
/// Every path goes through `resolve_read_path` first, so this cannot be used to
/// probe: it refuses traversal, relative paths, anything that is not an
/// ordinary file, and — on Windows — a name that reaches a device or a stream.
/// A path that fails is skipped rather than failing the open, because one
/// missing clip must not stop a project loading; the count that came back is
/// how the caller can tell.
#[tauri::command]
pub fn grant_asset_files(app: tauri::AppHandle, paths: Vec<String>) -> Result<usize, String> {
    if paths.len() > MAX_ASSET_GRANTS {
        return Err(format!(
            "A project may refer to at most {} media files.",
            MAX_ASSET_GRANTS
        ));
    }

    let mut granted = 0usize;
    for path in paths {
        let Ok(resolved) = resolve_read_path(&path) else {
            continue;
        };
        if app.asset_protocol_scope().allow_file(&resolved).is_err() {
            continue;
        }
        // Both, for the reason `grant_directory` gives: the asset scope decides
        // what the renderer may display, the filesystem scope what may be read.
        let _ = app.fs_scope().allow_file(&resolved);
        granted += 1;
    }

    Ok(granted)
}

/// Whether a path the user picked is one a project could be written to.
///
/// The extension, or none at all. A save dialog does not append its filter's
/// extension on every platform, so a user who types a bare name is handed back
/// exactly what they typed — and that is the path the dialog granted, and the
/// only one this can be asked about. The directory is the same either way, so
/// granting it covers the name the extension is appended to.
///
/// Anything carrying a *different* extension is refused, which is what keeps
/// this from widening to the folder of every image the user has ever imported.
pub(crate) fn names_a_project(path: &Path) -> bool {
    match path.extension() {
        Some(_) => has_project_extension(path),
        None => path.file_name().is_some(),
    }
}
