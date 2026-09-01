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

use tauri::Manager;

use crate::durable::{read_stored_document, write_atomically};

/// Upper bound on a settings or recents payload. These files hold a handful of
/// scalar preferences; anything approaching this size is malformed or hostile.
const MAX_SETTINGS_BYTES: usize = 1024 * 1024;

#[tauri::command]
pub fn save_app_settings(app: tauri::AppHandle, settings: String) -> Result<(), String> {
    if settings.len() > MAX_SETTINGS_BYTES {
        return Err("Settings payload exceeds the permitted size".to_string());
    }
    serde_json::from_str::<serde_json::Value>(&settings)
        .map_err(|e| format!("Settings payload is not valid JSON: {}", e))?;

    let config_dir = app
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?;

    fs::create_dir_all(&config_dir).map_err(|e| e.to_string())?;
    let settings_path = config_dir.join("settings.json");
    write_atomically(&settings_path, settings.as_bytes())?;

    Ok(())
}

#[tauri::command]
pub fn load_app_settings(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let config_dir = app
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?;

    let settings_path = config_dir.join("settings.json");

    if settings_path.exists() {
        read_stored_document(&settings_path).map(Some)
    } else {
        // `None`, which the frontend reads as "use the defaults" — the same
        // answer `load_dock_layout` gives for the same reason.
        //
        // It used to answer with a JSON literal restating the defaults, and the
        // two copies had already parted company: the literal omitted three real
        // settings and invented three that belong to a *project* rather than to
        // the application, one of them with a value that matched neither side.
        // Nothing broke, because the frontend spreads its own defaults
        // underneath whatever arrives — but the phantom keys were then written
        // back into `settings.json` the first time the user changed anything,
        // and the next setting whose default is not simply "absent" would have
        // found a second opinion nobody remembered was there. The host holds no
        // opinion about what a setting means.
        Ok(None)
    }
}

/// The docked panel arrangement. Kept beside the settings rather than in the
/// webview's local storage: it is a per-machine preference like any other, and
/// storage scoped to a webview origin is neither backed up nor inspectable.
#[tauri::command]
pub fn save_dock_layout(app: tauri::AppHandle, layout: String) -> Result<(), String> {
    if layout.len() > MAX_SETTINGS_BYTES {
        return Err("Panel layout payload exceeds the permitted size".to_string());
    }
    serde_json::from_str::<serde_json::Value>(&layout)
        .map_err(|e| format!("Panel layout payload is not valid JSON: {}", e))?;

    let config_dir = app
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?;

    fs::create_dir_all(&config_dir).map_err(|e| e.to_string())?;
    let layout_path = config_dir.join("panel-layout.json");
    write_atomically(&layout_path, layout.as_bytes())?;

    Ok(())
}

/// Returns `None` when no layout has been saved yet, which the frontend reads
/// as "build the default arrangement" rather than as a failure.
#[tauri::command]
pub fn load_dock_layout(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let config_dir = app
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?;

    let layout_path = config_dir.join("panel-layout.json");

    if layout_path.exists() {
        read_stored_document(&layout_path).map(Some)
    } else {
        Ok(None)
    }
}

#[tauri::command]
pub fn save_recent_projects(app: tauri::AppHandle, recents: String) -> Result<(), String> {
    if recents.len() > MAX_SETTINGS_BYTES {
        return Err("Recents payload exceeds the permitted size".to_string());
    }
    serde_json::from_str::<serde_json::Value>(&recents)
        .map_err(|e| format!("Recents payload is not valid JSON: {}", e))?;

    let config_dir = app
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?;

    fs::create_dir_all(&config_dir).map_err(|e| e.to_string())?;
    let recents_path = config_dir.join("recents.json");
    write_atomically(&recents_path, recents.as_bytes())?;

    Ok(())
}

#[tauri::command]
pub fn load_recent_projects(app: tauri::AppHandle) -> Result<String, String> {
    let config_dir = app
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?;

    let recents_path = config_dir.join("recents.json");

    if recents_path.exists() {
        read_stored_document(&recents_path)
    } else {
        Ok(r#"[]"#.to_string())
    }
}
