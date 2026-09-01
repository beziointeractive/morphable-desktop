/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use tauri::Manager;

use crate::durable::write_atomically;
use crate::EASING_CACHE_KEY_SEPARATOR;

// ===== EASING PRESETS =====
//
// User-authored easing curves live as one JSON file per preset under the
// application data directory, with their rendered thumbnails beside them in a
// cache sub-directory. A folder of small files rather than a single index
// keeps a corrupt or hand-edited preset from taking the rest down with it.

/// Upper bound on a single stored preset. A preset is a name and four control
/// points; anything approaching this is malformed or hostile.
const MAX_EASING_PRESET_BYTES: usize = 8 * 1024;

/// Upper bound on a cached curve thumbnail.
const MAX_EASING_CACHE_BYTES: usize = 1024 * 1024;

/// Longest identifier or cache key accepted. Both name files, so the limit
/// exists to keep the resulting path well inside every platform maximum.
pub(crate) const MAX_EASING_KEY_LEN: usize = 128;

// `EASING_CACHE_KEY_SEPARATOR` is generated from the frontend's constants,
// which is where the keys are composed. It separates a cached render's subject
// from the signature of the curve that produced it, so a stale render can be
// found and replaced without the host knowing how either half is built.

#[derive(serde::Serialize)]
pub(crate) struct EasingCacheEntry {
    key: String,
    path: String,
}

/// Reject an identifier that would name a file outside the easing folder.
///
/// Rejecting beats sanitising here: a silently rewritten identifier no longer
/// matches the record the frontend holds, so its preset becomes unreachable
/// instead of unsaved.
pub(crate) fn validate_easing_key(raw: &str) -> Result<(), String> {
    if raw.is_empty() || raw.len() > MAX_EASING_KEY_LEN {
        return Err("Easing identifier has an unusable length".to_string());
    }

    if !raw
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err("Easing identifier contains unsupported characters".to_string());
    }

    Ok(())
}

/// The subject a cached render belongs to, being everything before the
/// signature of the control points it was drawn from.
pub(crate) fn easing_cache_owner(key: &str) -> &str {
    match key.find(EASING_CACHE_KEY_SEPARATOR) {
        Some(index) => &key[..index],
        None => key,
    }
}

/// Where the presets and their renders live, without touching the disk.
///
/// Resolving and creating used to be the same call, so *reading* the list of
/// presets created the folder it was about to read — and failed the read
/// outright when it could not. Every other reader in this file already
/// separates the two: `load_app_settings`, `load_dock_layout` and
/// `load_recent_projects` resolve without creating and answer with a default
/// when the file is absent, while only their `save_` siblings create. The
/// easing readers were the ones that did not.
pub(crate) fn easing_paths(data_dir: &Path) -> (PathBuf, PathBuf) {
    let presets = data_dir.join("easing");
    let cache = presets.join("cache");
    (presets, cache)
}

fn easing_data_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map_err(|e| e.to_string())
}

fn easing_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(easing_paths(&easing_data_dir(app)?).0)
}

fn easing_cache_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(easing_paths(&easing_data_dir(app)?).1)
}

fn ensure_easing_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = easing_dir(app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn ensure_easing_cache_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = easing_cache_dir(app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// What a failed directory listing means to a reader.
///
/// A folder that is not there yet is the ordinary first-run state and means an
/// empty list. Anything else — a denied ACL, a redirected profile, an exhausted
/// quota — is a real failure and has to be said out loud, because the list the
/// user is looking at would otherwise claim they had saved nothing.
pub(crate) fn listing_error(err: &io::Error) -> Option<String> {
    match err.kind() {
        io::ErrorKind::NotFound => None,
        _ => Some(err.to_string()),
    }
}

/// A cache key read back off disk, or `None` if the rest of the API could never
/// accept it.
///
/// The listing is the one place a key is *read* rather than composed, so it is
/// the one place a name can arrive that `validate_easing_key` would refuse — a
/// file copied in Explorer becomes `... - Copy.png`, and a name carrying an
/// unpaired surrogate comes back through `to_string_lossy` with a replacement
/// character in it. Neither can be passed to save or purge, so listing them
/// hands the frontend a key that names nothing it can act on.
pub(crate) fn cache_key_from_stem(stem: &std::ffi::OsStr) -> Option<String> {
    let key = stem.to_str()?;
    validate_easing_key(key).ok()?;
    Some(key.to_string())
}

/// Read one stored preset, bounded by what a preset is allowed to be.
///
/// `read_stored_document`'s ceiling is the *project* ceiling — sixteen
/// megabytes — while the writer here refuses anything over eight kilobytes. The
/// listing therefore read and JSON-parsed two thousand times what it would ever
/// agree to write, on the main thread, for a file it had not put there.
fn read_easing_preset(path: &Path) -> Result<String, String> {
    let size = fs::metadata(path).map_err(|e| e.to_string())?.len();
    if size > MAX_EASING_PRESET_BYTES as u64 {
        return Err("Stored easing preset exceeds the permitted size".to_string());
    }
    fs::read_to_string(path).map_err(|e| e.to_string())
}

/// Every stored preset, as a JSON array.
///
/// A file that will not parse is skipped rather than failing the listing: one
/// damaged preset must not hide every other one the user has saved.
#[tauri::command]
pub fn load_easing_presets(app: tauri::AppHandle) -> Result<String, String> {
    let dir = easing_dir(&app)?;
    let mut presets: Vec<serde_json::Value> = Vec::new();

    match fs::read_dir(&dir) {
        Ok(entries) => {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.extension().map(|ext| ext == "json").unwrap_or(false) {
                    if let Ok(text) = read_easing_preset(&path) {
                        if let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) {
                            presets.push(value);
                        }
                    }
                }
            }
        }
        // Nothing saved yet is an empty list, not a failure.
        Err(err) => {
            if let Some(reason) = listing_error(&err) {
                return Err(reason);
            }
        }
    }

    serde_json::to_string(&presets).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn save_easing_preset(app: tauri::AppHandle, id: String, preset: String) -> Result<(), String> {
    validate_easing_key(&id)?;

    if preset.len() > MAX_EASING_PRESET_BYTES {
        return Err("Easing preset payload exceeds the permitted size".to_string());
    }

    let parsed: serde_json::Value = serde_json::from_str(&preset)
        .map_err(|e| format!("Easing preset payload is not valid JSON: {}", e))?;

    // The identifier names the file, so a payload carrying a different one
    // would be written where nothing looks for it.
    if parsed.get("id").and_then(|value| value.as_str()) != Some(id.as_str()) {
        return Err("Easing preset identifier does not match its payload".to_string());
    }

    let path = ensure_easing_dir(&app)?.join(format!("{}.json", id));
    write_atomically(&path, preset.as_bytes())
}

#[tauri::command]
pub fn delete_easing_preset(app: tauri::AppHandle, id: String) -> Result<(), String> {
    validate_easing_key(&id)?;

    let path = easing_dir(&app)?.join(format!("{}.json", id));
    if path.exists() {
        fs::remove_file(path).map_err(|e| e.to_string())?;
    }

    Ok(())
}

/// Cached curve renders currently on disk, so the frontend draws only the
/// curves it has no render for.
#[tauri::command]
pub fn list_easing_curve_cache(app: tauri::AppHandle) -> Result<Vec<EasingCacheEntry>, String> {
    let dir = easing_cache_dir(&app)?;
    let mut entries: Vec<EasingCacheEntry> = Vec::new();

    let listing = match fs::read_dir(&dir) {
        Ok(listing) => listing,
        // Nothing cached yet is an empty list, not a failure.
        Err(err) => {
            return match listing_error(&err) {
                Some(reason) => Err(reason),
                None => Ok(entries),
            }
        }
    };

    for entry in listing.flatten() {
        let path = entry.path();
        if !path.extension().map(|ext| ext == "png").unwrap_or(false) {
            continue;
        }

        // Only keys the rest of this API would accept back. A stray file gets
        // no index entry rather than one that names nothing.
        if let Some(key) = path.file_stem().and_then(cache_key_from_stem) {
            entries.push(EasingCacheEntry {
                key,
                path: path.to_string_lossy().to_string(),
            });
        }
    }

    Ok(entries)
}

/// Store a rendered curve and return the path the webview should load it from.
///
/// Renders of the same subject made from older control points are removed in
/// the same pass, which is what keeps an edited preset from accumulating one
/// file per revision.
#[tauri::command]
pub fn save_easing_curve_cache(
    app: tauri::AppHandle,
    key: String,
    image: Vec<u8>,
) -> Result<String, String> {
    validate_easing_key(&key)?;

    if image.is_empty() {
        return Err("Refusing to cache an empty render".to_string());
    }
    if image.len() > MAX_EASING_CACHE_BYTES {
        return Err("Curve render exceeds the permitted size".to_string());
    }
    if !image.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        return Err("Curve render is not a PNG".to_string());
    }

    let dir = ensure_easing_cache_dir(&app)?;
    let path = dir.join(format!("{}.png", key));
    write_atomically(&path, &image)?;

    // Discarded here, deliberately, and this is the call site the tolerance in
    // `purge_easing_cache_owner` was written for: the render the user asked for
    // is already on disk, and failing this write because an *older* render
    // would not delete would cost them the edit to save a few kilobytes.
    let _ = purge_easing_cache_owner(&dir, easing_cache_owner(&key), Some(key.as_str()));

    Ok(path.to_string_lossy().to_string())
}

/// Drop every cached render belonging to a subject, used when its preset is
/// deleted and nothing will ask for that render again.
#[tauri::command]
pub fn purge_easing_curve_cache(app: tauri::AppHandle, owner: String) -> Result<(), String> {
    validate_easing_key(&owner)?;

    // Not the ensuring form: a purge has nothing to do in a folder that does
    // not exist, and creating one as a side effect of clearing it is absurd.
    let dir = easing_cache_dir(&app)?;
    // Reported here, unlike above, because purging *is* the whole job. It used
    // to answer `Ok` after failing to so much as list the directory, so a
    // deleted preset's renders stayed on disk for good — nothing rescans them,
    // and no later purge names that owner again.
    purge_verdict(purge_easing_cache_owner(&dir, &owner, None))
}

/// Whether a cached render belongs to this subject and is not the one to keep.
///
/// Split out because the obvious simplification is wrong: `starts_with` would
/// match a *sibling* subject. `makeEasingPresetId` really does produce both
/// `preset-a` and `preset-a-2`, so purging the first that way would take the
/// second's renders with it.
pub(crate) fn should_purge_render(stem: &str, owner: &str, keep: Option<&str>) -> bool {
    easing_cache_owner(stem) == owner && Some(stem) != keep
}

/// What a purge managed to do.
pub(crate) struct PurgeOutcome {
    pub(crate) removed: usize,
    pub(crate) failed: usize,
    pub(crate) listed: bool,
}

/// Whether a purge did its job, for the caller whose job it was.
pub(crate) fn purge_verdict(outcome: PurgeOutcome) -> Result<(), String> {
    if !outcome.listed {
        return Err("The cached curves could not be read, so none were removed".to_string());
    }
    if outcome.failed > 0 {
        return Err(format!(
            "{} cached curve{} could not be removed",
            outcome.failed,
            if outcome.failed == 1 { "" } else { "s" }
        ));
    }
    Ok(())
}

/// Remove the cached renders of one subject, optionally sparing the current
/// one. A file that will not delete is left alone: a stale render costs disk
/// space, while failing the write that produced its replacement would cost the
/// user their edit. Whether that happened is reported rather than assumed, so
/// the caller for whom this *is* the job can say so.
pub(crate) fn purge_easing_cache_owner(dir: &Path, owner: &str, keep: Option<&str>) -> PurgeOutcome {
    let mut outcome = PurgeOutcome {
        removed: 0,
        failed: 0,
        listed: false,
    };

    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        // A folder that is not there holds no renders; anything else is a
        // failure to look, which is not the same as nothing to find.
        Err(err) => {
            outcome.listed = err.kind() == io::ErrorKind::NotFound;
            return outcome;
        }
    };
    outcome.listed = true;

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.extension().map(|ext| ext == "png").unwrap_or(false) {
            continue;
        }

        let stem = match path.file_stem() {
            Some(stem) => stem.to_string_lossy().to_string(),
            None => continue,
        };

        if should_purge_render(&stem, owner, keep) {
            match fs::remove_file(&path) {
                Ok(()) => outcome.removed += 1,
                Err(_) => outcome.failed += 1,
            }
        }
    }

    outcome
}
