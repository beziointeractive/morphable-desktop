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
use std::path::{Path, PathBuf};

use tauri::Manager;

use crate::durable::write_atomically;
use crate::paths::resolve_read_path;

/// Longest filename a cache entry may carry. Keys are hex digests the frontend
/// mints, so this is generous; the point is that anything not shaped like one
/// cannot name a file here.
pub(crate) const PEAKS_CACHE_KEY_MAX_LEN: usize = 64;
/// Ceiling on a single cached peak file — several hours of audio at the
/// fifty-pairs-a-second fine level. A cache is not a place to keep whatever
/// arrives.
const MAX_PEAKS_CACHE_BYTES: usize = 16 * 1024 * 1024;

/// Whether `key` is a safe cache filename: plain hex, and a digest-shaped
/// length. The frontend mints these from digests it is handed, but the command
/// is reachable by anything in the webview, and a key carrying `..` must never
/// become a path.
pub(crate) fn is_peaks_cache_key(key: &str) -> bool {
    (8..=PEAKS_CACHE_KEY_MAX_LEN).contains(&key.len())
        && key.bytes().all(|b| b.is_ascii_hexdigit())
}

fn peaks_cache_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?
        .join("peaks");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

pub(crate) fn peaks_cache_path(dir: &Path, key: &str) -> Result<PathBuf, String> {
    if !is_peaks_cache_key(key) {
        return Err("Cache key is not a digest".to_string());
    }
    Ok(dir.join(format!("{key}.bin")))
}

/// A stable identity for a media file's waveform: where it is, how big it is,
/// and when it last changed. A re-encoded or replaced file gets a new digest
/// and its stale peaks are simply never read again.
fn peaks_cache_identity(raw: &str) -> Option<String> {
    let resolved = resolve_read_path(raw).ok()?;
    let meta = fs::metadata(&resolved).ok()?;
    let len = meta.len();
    let modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis())
        .unwrap_or(0);

    // FNV-1a 64: no dependency, and a digest of path+size+mtime needs nothing
    // stronger — its only job is to be stable and to differ when any part does.
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in format!("{}|{}|{}", resolved.to_string_lossy(), len, modified).as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }

    Some(format!("{hash:016x}"))
}

/// The digest naming a media file's cached waveform peaks, or `None` when the
/// file is not there to be digested.
#[tauri::command]
pub fn peaks_cache_key(path: String) -> Result<Option<String>, String> {
    Ok(peaks_cache_identity(&path))
}

/// A media file's cached waveform peaks, exactly as `save_cached_peaks` stored
/// them. `None` is an ordinary answer: the first session with any given file
/// computes and stores them, and every session after that reads this back
/// instead of decoding the media again — the same arrangement as Premiere's
/// `.pek` media cache and Audacity's block summaries.
#[tauri::command]
pub fn load_cached_peaks(app: tauri::AppHandle, key: String) -> Result<Option<Vec<u8>>, String> {
    let dir = peaks_cache_dir(&app)?;
    let path = peaks_cache_path(&dir, &key)?;

    if path.exists() {
        fs::read(&path).map(Some).map_err(|e| e.to_string())
    } else {
        Ok(None)
    }
}

/// Stores a media file's waveform peaks under its digest. Computed once, off
/// the UI thread, the first time the file is ever seen.
#[tauri::command]
pub fn save_cached_peaks(app: tauri::AppHandle, key: String, data: Vec<u8>) -> Result<(), String> {
    if data.len() > MAX_PEAKS_CACHE_BYTES {
        return Err("Peak payload exceeds the permitted size".to_string());
    }

    let dir = peaks_cache_dir(&app)?;
    let path = peaks_cache_path(&dir, &key)?;
    write_atomically(&path, &data)?;

    Ok(())
}
