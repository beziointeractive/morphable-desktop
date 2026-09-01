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

#[cfg(target_os = "windows")]
use tauri::Manager;

#[cfg(target_os = "windows")]
use crate::{PROJECT_EXTENSION, PROJECT_MIME_TYPE, PROG_ID};

/// Asks the application to give up the `.mrp` association and exit.
///
/// **Nothing passes it.** The comment here used to say the flag was named
/// beside the code that honours it "so the two cannot drift apart from the
/// installer script" — and there is no installer script: the NSIS block in
/// `tauri.conf.json` carries only an icon, and Tauri v1 has no installer-hook
/// setting to carry more (that is v2). So the association survives an
/// uninstall: the class keys stay in `HKCU\Software\Classes`, Explorer keeps
/// offering a deleted executable under "Open with", and a user who made
/// Morphable the default for `.mrp` gets "Windows cannot find …" from then on.
/// The in-app toggle is the only way out, and it stops existing when the
/// application does.
///
/// Kept rather than deleted because the fix is a build-time artefact — an NSIS
/// template whose uninstall section runs the executable with this flag before
/// removing it — and the half that belongs in this file is already correct and
/// tested. Recorded in `LIMITATIONS.md` so it is not mistaken for done.
const UNREGISTER_FLAG: &str = "--unregister-file-association";

/// Whether this launch is the uninstaller asking us to clean up.
pub(crate) fn unregister_requested(args: &[OsString]) -> bool {
    args.iter().skip(1).any(|arg| arg == UNREGISTER_FLAG)
}

// ===== WINDOWS SHELL REGISTRATION =====
//
// Tauri 1.x has no declarative file-association support, so the association is
// written at runtime. Registration targets HKEY_CURRENT_USER rather than
// HKEY_LOCAL_MACHINE, which means it needs no elevation, affects only the user
// who ran it, and can be undone by the same user. It also works for a portable
// build that was never run through an installer.

/// Path of the document icon within the bundled resources, relative to the
/// Tauri configuration directory. Declared in `tauri.conf.json` under
/// `bundle.resources`; the two must agree.
#[cfg(target_os = "windows")]
const DOCUMENT_ICON_RESOURCE: &str = "icons/document.ico";

/// The executable path and the icon string the shell should show for a project
/// document.
///
/// The document icon is a bundled resource rather than an icon compiled into the
/// executable, because the registry wants an icon *index* when pointing at an
/// executable and nothing guarantees which index a given icon group ends up at.
/// A file path has no such ambiguity.
///
/// A missing resource falls back to index 0 of the executable, which is the
/// application's own icon. That is a worse result than a document icon and a far
/// better one than a blank page, and it keeps registration working for a
/// portable build running outside an installed layout.
#[cfg(target_os = "windows")]
fn shell_paths(app: &tauri::AppHandle) -> Result<(String, String), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let exe = exe.to_string_lossy().to_string();

    let document_icon = app
        .path()
        .resolve(DOCUMENT_ICON_RESOURCE, tauri::path::BaseDirectory::Resource)
        .ok()
        .filter(|path| path.is_file())
        .map(|path| path.to_string_lossy().to_string());

    // Explorer reads this value literally and does not resolve an
    // extended-length prefix, so an extended-length icon path draws nothing at all.
    // `resolve` returns a canonicalised path, which on Windows carries that
    // prefix, so it is stripped here for the same reason the sidecar arguments
    // strip it.
    let icon = match document_icon {
        Some(path) => format!("\"{}\",0", crate::paths::plain_windows_path(&path)),
        None => format!("\"{}\",0", crate::paths::plain_windows_path(&exe)),
    };
    Ok((exe, icon))
}

#[cfg(target_os = "windows")]
#[tauri::command]
pub fn register_file_association(app: tauri::AppHandle) -> Result<(), String> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    let (exe, icon) = shell_paths(&app)?;
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);

    // The document class: display name, icon, and the command the shell runs.
    let (prog, _) = hkcu
        .create_subkey(format!("Software\\Classes\\{}", PROG_ID))
        .map_err(|e| e.to_string())?;
    prog.set_value("", &"Morphable Project")
        .map_err(|e| e.to_string())?;

    let (icon_key, _) = prog
        .create_subkey("DefaultIcon")
        .map_err(|e| e.to_string())?;
    icon_key.set_value("", &icon).map_err(|e| e.to_string())?;

    let (command, _) = prog
        .create_subkey("shell\\open\\command")
        .map_err(|e| e.to_string())?;
    // %1 is the file the user opened; the quoting matters because project paths
    // routinely contain spaces.
    command
        .set_value("", &format!("\"{}\" \"%1\"", exe))
        .map_err(|e| e.to_string())?;

    // The extension key is shared with every other application that handles
    // this type, so only the parts of it that are ours get written.
    let (ext, _) = hkcu
        .create_subkey(format!("Software\\Classes\\.{}", PROJECT_EXTENSION))
        .map_err(|e| e.to_string())?;

    // The default value is the legacy fallback, and it belongs to whichever
    // handler claimed the extension first. Since Windows 8 the shell consults
    // `UserChoice` before it, so taking it from another application wins
    // nothing and leaves that application nothing to fall back to. The same
    // reasoning covers the two type facts below: an existing owner may already
    // have set them, and they describe the extension rather than us.
    if may_claim_extension_default(ext.get_value::<String, _>("").ok().as_deref()) {
        ext.set_value("", &PROG_ID).map_err(|e| e.to_string())?;
    }
    if ext.get_value::<String, _>("Content Type").is_err() {
        ext.set_value("Content Type", &PROJECT_MIME_TYPE)
            .map_err(|e| e.to_string())?;
    }
    if ext.get_value::<String, _>("PerceivedType").is_err() {
        ext.set_value("PerceivedType", &"document")
            .map_err(|e| e.to_string())?;
    }

    // Additive and idempotent, and the only write the extension key owes us:
    // one value under here is all Windows needs to list an application as an
    // eligible handler and to offer it under "Open with".
    let (open_with, _) = ext
        .create_subkey("OpenWithProgids")
        .map_err(|e| e.to_string())?;
    open_with
        .set_value(PROG_ID, &"")
        .map_err(|e| e.to_string())?;

    notify_shell_of_association_change();
    Ok(())
}

/// A registry key with nothing of anyone's left in it.
#[cfg(target_os = "windows")]
fn key_is_empty(key: &winreg::RegKey) -> bool {
    key.query_info()
        .map(|info| info.sub_keys == 0 && info.values == 0)
        .unwrap_or(false)
}

/// The class the NSIS installer writes, taken from `fileAssociations.name` in
/// `tauri.conf.json`. The two must stay in step: change the name there and this
/// stops recognising the installer's own registration.
#[cfg(target_os = "windows")]
pub(crate) const INSTALLER_PROG_ID: &str = "Morphable Project";

/// Whether the extension's legacy default value is free to take.
///
/// Pure so it can be exercised without a registry. The rule is: claim the
/// fallback when nobody holds it, and also when the holder is this project's
/// own installer.
///
/// That second clause exists because the first is not enough. The installer
/// declares the association through the bundle and registers a class of its
/// own, named from `fileAssociations.name`, and the framework offers no way to
/// give that class a document icon — so it points at the executable and a
/// project file draws as a copy of the application. Without this clause the
/// running application then declined to correct it, because a class it did not
/// write was holding the value and the rule could not tell its own installer
/// from a third party.
///
/// A genuine third-party handler is still left alone, which is what the rule
/// was written to protect.
pub(crate) fn may_claim_extension_default(current: Option<&str>) -> bool {
    match current.map(str::trim) {
        None | Some("") => true,
        #[cfg(target_os = "windows")]
        Some(owner) => owner == INSTALLER_PROG_ID,
        #[cfg(not(target_os = "windows"))]
        Some(_) => false,
    }
}

#[cfg(target_os = "windows")]
#[tauri::command]
pub fn unregister_file_association() -> Result<(), String> {
    use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_WRITE};
    use winreg::RegKey;

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    // Absence is the desired end state, so a missing key is success rather than
    // an error to report.

    // Ours outright, so it goes in full.
    let _ = hkcu.delete_subkey_all(format!("Software\\Classes\\{}", PROG_ID));

    // The extension key is not ours. It used to be removed whole, which took
    // every other application's `OpenWithProgids` entry with it — so
    // unregistering Morphable silently unregistered everything else that
    // handled the type, with nothing anywhere to put it back.
    let ext_path = format!("Software\\Classes\\.{}", PROJECT_EXTENSION);
    if let Ok(ext) = hkcu.open_subkey_with_flags(&ext_path, KEY_READ | KEY_WRITE) {
        // An empty value name is the default value; release it only while it
        // still names us.
        if ext
            .get_value::<String, _>("")
            .map(|owner| owner == PROG_ID)
            .unwrap_or(false)
        {
            let _ = ext.delete_value("");
        }

        if let Ok(progids) = ext.open_subkey_with_flags("OpenWithProgids", KEY_READ | KEY_WRITE) {
            let _ = progids.delete_value(PROG_ID);
            // Non-recursive on purpose: it fails rather than cascading if the
            // key gained a child between the check and the delete, which is the
            // behaviour to want in a hive shared with other applications.
            if key_is_empty(&progids) {
                let _ = ext.delete_subkey("OpenWithProgids");
            }
        }
    }

    if hkcu
        .open_subkey(&ext_path)
        .map(|ext| key_is_empty(&ext))
        .unwrap_or(false)
    {
        let _ = hkcu.delete_subkey(&ext_path);
    }

    notify_shell_of_association_change();
    Ok(())
}

/// Whether the shell registration is present *and* says what it should.
///
/// An earlier version answered only whether the open command existed, which made
/// registration write-once: the launcher skips registering when this returns
/// true, so any later change to what gets written never reached a user who had
/// registered under an older build. That is how the document icon failed to
/// appear after it was added. The same fault applies to the command itself, so a
/// user who moved or reinstalled the application to a different directory kept a
/// registration pointing at the old path.
///
/// Comparing against the values `shell_paths` produces now makes the check
/// self-healing: whenever the registration and the running build disagree, the
/// launcher rewrites it.
#[cfg(target_os = "windows")]
#[tauri::command]
pub fn is_file_association_registered(app: tauri::AppHandle) -> bool {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    let Ok((exe, icon)) = shell_paths(&app) else {
        return false;
    };
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);

    let command_matches = hkcu
        .open_subkey(format!(
            "Software\\Classes\\{}\\shell\\open\\command",
            PROG_ID
        ))
        .and_then(|k| k.get_value::<String, _>(""))
        .map(|v| v == format!("\"{}\" \"%1\"", exe))
        .unwrap_or(false);

    let icon_matches = hkcu
        .open_subkey(format!("Software\\Classes\\{}\\DefaultIcon", PROG_ID))
        .and_then(|k| k.get_value::<String, _>(""))
        .map(|v| v == icon)
        .unwrap_or(false);

    // The extension side, which the class alone says nothing about. Without it
    // this reported "registered" after another application had removed our
    // entry from `OpenWithProgids` — and because the launcher only rewrites
    // when this returns false, the self-healing rewrite never fired.
    //
    // Presence is the whole meaning: we write an empty string and other
    // applications write `REG_NONE`, so the value is read raw rather than as a
    // string, which would fail on theirs.
    let listed_as_handler = hkcu
        .open_subkey(format!(
            "Software\\Classes\\.{}\\OpenWithProgids",
            PROJECT_EXTENSION
        ))
        .and_then(|key| key.get_raw_value(PROG_ID))
        .is_ok();

    command_matches && icon_matches && listed_as_handler
}

/// What the shell will actually run for this extension.
///
/// `UserChoice` decides, and the extension's legacy default value only gets a
/// say when there is no `UserChoice` at all.
pub(crate) fn effective_handler<'a>(
    user_choice: Option<&'a str>,
    extension_default: Option<&'a str>,
) -> Option<&'a str> {
    user_choice.or(extension_default)
}

/// ProgIDs are registry key names, which compare without regard to case.
pub(crate) fn holds_association(effective: Option<&str>, prog_id: &str) -> bool {
    effective
        .map(|handler| handler.eq_ignore_ascii_case(prog_id))
        .unwrap_or(false)
}

/// Whether this application is registered, and whether it is the default.
///
/// Two separate questions, and conflating them is what made the old answer
/// wrong. Being listed as a handler is something the application controls;
/// being *the* handler is not, and on Windows 10 and later there is no
/// supported way for a program to make itself the default. `UserChoice` is
/// validated against an undocumented hash of the user's SID, the extension and
/// the ProgID, and carries a deny ACE against writing it — so a program that
/// writes it directly does not merely fail, it can leave the extension with no
/// default at all. It is read here and never written.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AssociationStatus {
    registered: bool,
    is_default: bool,
    default_prog_id: Option<String>,
}

#[cfg(target_os = "windows")]
#[tauri::command]
pub fn file_association_status(app: tauri::AppHandle) -> AssociationStatus {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);

    let user_choice = hkcu
        .open_subkey(format!(
            "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.{}\\UserChoice",
            PROJECT_EXTENSION
        ))
        .and_then(|key| key.get_value::<String, _>("ProgId"))
        .ok();

    let extension_default = hkcu
        .open_subkey(format!("Software\\Classes\\.{}", PROJECT_EXTENSION))
        .and_then(|key| key.get_value::<String, _>(""))
        .ok();

    let effective = effective_handler(user_choice.as_deref(), extension_default.as_deref());

    AssociationStatus {
        registered: is_file_association_registered(app),
        is_default: holds_association(effective, PROG_ID),
        default_prog_id: effective.map(str::to_owned),
    }
}

#[cfg(not(target_os = "windows"))]
#[tauri::command]
pub fn file_association_status() -> AssociationStatus {
    AssociationStatus {
        registered: false,
        is_default: false,
        default_prog_id: None,
    }
}

/// Tell Explorer the association table changed, so the icon updates without a
/// sign-out. Without this the new icon appears only after the shell restarts.
#[cfg(target_os = "windows")]
fn notify_shell_of_association_change() {
    #[link(name = "shell32")]
    extern "system" {
        fn SHChangeNotify(
            event_id: i32,
            flags: u32,
            item1: *const std::ffi::c_void,
            item2: *const std::ffi::c_void,
        );
    }
    const SHCNE_ASSOCCHANGED: i32 = 0x0800_0000;
    const SHCNF_IDLIST: u32 = 0x0000;
    unsafe {
        SHChangeNotify(
            SHCNE_ASSOCCHANGED,
            SHCNF_IDLIST,
            std::ptr::null(),
            std::ptr::null(),
        );
    }
}

// Non-Windows builds expose the same command surface so the frontend needs no
// platform branching. Registration on macOS is declared in the bundle rather
// than written at runtime, and on Linux it belongs to the desktop entry
// installed by the package; both are described in the project documentation.
#[cfg(not(target_os = "windows"))]
#[tauri::command]
pub fn register_file_association() -> Result<(), String> {
    Err("File association is configured by the installer on this platform".to_string())
}

#[cfg(not(target_os = "windows"))]
#[tauri::command]
pub fn unregister_file_association() -> Result<(), String> {
    Err("File association is configured by the installer on this platform".to_string())
}

#[cfg(not(target_os = "windows"))]
#[tauri::command]
pub fn is_file_association_registered() -> bool {
    false
}
