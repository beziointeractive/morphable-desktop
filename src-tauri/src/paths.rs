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
use std::path::{Component, Path, PathBuf};

// ===== SECURITY BOUNDARY =====
//
// Every command below treats the webview as an untrusted caller. A compromised
// dependency or an exploited media decoder executes as the frontend, so any
// check performed only on the frontend side is performed by the attacker.

/// Names Windows reserves for devices rather than files.
///
/// Matched with the extension attached as well, which is the conservative
/// reading rather than the measured one: on Windows 11 build 26200 only the
/// bare `NUL` reached the device — `NUL.mp4` and `AUX.log` were created and
/// read back as ordinary files by three separate Win32 callers. Microsoft
/// documents them as reserved regardless of extension, and that has been
/// honoured differently across builds and filesystems, so a name that is only
/// safe on the machine it was tested on is not safe enough for a destination
/// the user will not be able to find afterwards.
///
/// The conservative reading is affordable because a write no longer pays for it
/// with the export: `aux.mp4` is written as `aux_.mp4` rather than refused. A
/// *read* still refuses, since there is nothing to repair.
const WINDOWS_RESERVED_STEMS: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// A file name as it will reach the disk, beside the reason it was changed.
pub(crate) struct SafeName {
    /// The name to write under. Equal to the one asked for when `repair` is `None`.
    pub(crate) name: String,
    /// Why it had to be changed, phrased to follow the name in a sentence.
    pub(crate) repair: Option<&'static str>,
}

/// Stands in for a character, or a whole name, Windows cannot carry.
const NAME_REPLACEMENT: char = '_';

/// Characters that reach the disk only because the verbatim prefix stopped
/// Win32 from looking at them.
fn is_unusable_char(c: char) -> bool {
    c == ':' || "<>\"|?*".contains(c) || (c as u32) < 0x20
}

/// The name Windows will actually give this file, and why it differs.
///
/// `resolve_write_path` joins the name onto a *canonicalised* parent, and on
/// Windows canonicalising yields a `\?\` verbatim path. Joining onto a
/// verbatim prefix switches Win32 path parsing **off**, so the host takes the
/// name exactly as written while every other program on the machine does not.
/// Measured on build 26200, writing each of these through the real resolver and
/// then looking for the file:
///
///   - `out:stream.mp4` writes to an NTFS alternate data stream. Through the
///     mux this is a **silent** loss: FFmpeg writes the destination itself, so
///     it exits 0 with the video inside the stream and the folder showing a
///     zero-byte husk. Through the two direct writers it is a confusing one
///     rather than a silent one — the write lands and the rename that follows
///     it fails with os error 87, leaving the same zero-byte husk behind and an
///     error that does not explain it. (`out.mp4:stream` never got this far:
///     the extension reads as `mp4:stream`, which the format check refuses.)
///   - `out.mp4.` — a trailing dot, or a trailing space — is stored literally by
///     the direct writers, and no ordinary path carries the trailing character,
///     so the file cannot afterwards be opened, renamed or deleted by the name
///     it was given. The mux takes the same input to a *different* end: FFmpeg
///     receives the de-verbatimised path, Win32 strips the dot, the extension
///     is then empty and it exits -22. One destination, two outcomes, decided
///     by whether the project happened to have an audio track.
///   - `NUL`, bare, is a real file under the verbatim path while every ordinary
///     path resolves that same string to the device: reading gives nothing,
///     `Path::exists` says false, and deleting is refused. The bytes are on
///     disk and unreachable by any tool that does not build the same verbatim
///     path.
///
/// A destination is **repaired** rather than refused: `aux.mp4` is written as
/// `aux_.mp4` and the export proceeds. Refusing was defensible while the rule
/// was the only thing standing between a device name and a render that reports
/// success with no file anywhere, but it turns a naming quibble into a lost
/// export, and `aux.mp4` is a reasonable name for an auxiliary pass. What makes
/// the substitution honest rather than a second silent failure is that the
/// write commands return the path they actually used, and the export window
/// shows that — so the user is told where the file went, not where it was asked
/// to go.
///
/// A *read* target is still refused, because there is nothing to repair: the
/// file has to exist under the name given, and inventing a different one only
/// changes which missing file is reported.
///
/// The order is load-bearing. Substitution runs first so a colon cannot survive
/// into the stem test; the trailing trim runs before the device test so `aux.`
/// is still recognised as `aux`; and the empty check runs last because the two
/// steps before it can empty a name that arrived non-empty (`...` trims away to
/// nothing).
pub(crate) fn windows_safe_file_name(raw: &str) -> SafeName {
    let mut repair = None;
    let mut name: String = raw
        .chars()
        .map(|c| {
            if !is_unusable_char(c) {
                return c;
            }
            repair = Some("contained a character a Windows path cannot carry");
            NAME_REPLACEMENT
        })
        .collect();

    // Trimmed rather than substituted, because trimming is what every ordinary
    // Win32 path does to these — so the file lands under the name the user
    // would have got from any other program, instead of one only this host can
    // address.
    let trimmed = name.trim_end_matches(|c| c == '.' || c == ' ');
    if trimmed.len() != name.len() {
        repair = Some("ended in a dot or a space, which Windows strips from every ordinary path");
        name = trimmed.to_string();
    }

    let stem = name.split('.').next().unwrap_or("").to_string();
    if WINDOWS_RESERVED_STEMS
        .iter()
        .any(|reserved| stem.eq_ignore_ascii_case(reserved))
    {
        // Suffixed onto the stem rather than prefixed onto the name, so the
        // extension survives and the file still sorts beside its siblings.
        name = format!("{}{}{}", stem, NAME_REPLACEMENT, &name[stem.len()..]);
        repair = Some("named a device rather than a file");
    }

    if name.is_empty() {
        name.push(NAME_REPLACEMENT);
        repair = Some("was empty");
    }

    SafeName { name, repair }
}

/// Refuse a file name the host cannot address.
///
/// The read side only. A write repairs the name instead — see
/// `windows_safe_file_name`, which is the rule both sides consult so there is
/// no second copy of it to drift.
///
/// Windows only: a colon, a trailing dot and a name like `NUL` are all ordinary
/// characters in a POSIX file name, and refusing them there would reject names
/// the user is entitled to.
#[cfg(windows)]
pub(crate) fn reject_unusable_name(name: &std::ffi::OsStr) -> Result<(), String> {
    let text = name.to_string_lossy();
    match windows_safe_file_name(&text).repair {
        Some(reason) => Err(format!("\"{}\" {}", text, reason)),
        None => Ok(()),
    }
}

#[cfg(not(windows))]
pub(crate) fn reject_unusable_name(_name: &std::ffi::OsStr) -> Result<(), String> {
    Ok(())
}

/// The name a write should use in place of the one it was given.
///
/// Substituted only when something had to change: `to_string_lossy` does not
/// round-trip, so a name carrying an unpaired surrogate must reach the disk as
/// the caller spelled it rather than as its lossy rendering.
#[cfg(windows)]
fn usable_file_name(name: &std::ffi::OsStr) -> std::ffi::OsString {
    let safe = windows_safe_file_name(&name.to_string_lossy());
    match safe.repair {
        Some(_) => std::ffi::OsString::from(safe.name),
        None => name.to_os_string(),
    }
}

#[cfg(not(windows))]
fn usable_file_name(name: &std::ffi::OsStr) -> std::ffi::OsString {
    name.to_os_string()
}

/// Reject a path before it reaches the filesystem.
///
/// There is deliberately no containment root here: the only writer left is the
/// export muxer, and its destination is whatever the user picked in a save
/// dialog. What this does guarantee is that the path names a real, already
/// existing directory, reached without traversal — the parent is canonicalised
/// rather than the path itself because the target file does not exist yet on a
/// write, and canonicalising resolves any symbolic link in the ancestry before
/// it is trusted.
///
/// The final component is checked separately: canonicalising the parent says
/// nothing about the name joined onto it, and an existing symlink there would
/// carry the write back out of the directory that was just resolved.
pub(crate) fn resolve_write_path(raw: &str) -> Result<PathBuf, String> {
    let candidate = Path::new(raw);

    if raw.trim().is_empty() {
        return Err("Empty path".to_string());
    }

    if candidate
        .components()
        .any(|c| matches!(c, Component::ParentDir))
    {
        return Err("Path traversal segments are not permitted".to_string());
    }

    if !candidate.is_absolute() {
        return Err("Path must be absolute".to_string());
    }

    let parent = candidate
        .parent()
        .ok_or_else(|| "Path has no parent directory".to_string())?;

    let resolved_parent = parent
        .canonicalize()
        .map_err(|e| format!("Target directory is not reachable: {}", e))?;

    let file_name = candidate
        .file_name()
        .ok_or_else(|| "Path has no file name".to_string())?;

    // Before the join, because the join is what makes it unaddressable: the
    // canonicalised parent carries a verbatim prefix, and joining onto one
    // switches off the path parsing that would otherwise have rejected the
    // name — or quietly changed it — on the way to the disk. Repairing it here
    // is what the caller then reports, so the two cannot disagree.
    let target = resolved_parent.join(usable_file_name(file_name));

    // `symlink_metadata` does not follow the link, which is the point: writing
    // through one would land outside the directory canonicalisation just
    // vouched for. A missing file is the ordinary case and is not an error.
    if let Ok(meta) = fs::symlink_metadata(&target) {
        if meta.file_type().is_symlink() {
            return Err("Refusing to write through a symbolic link".to_string());
        }
    }

    Ok(target)
}

/// Reject an input path before it is handed to a child process, or read here.
///
/// The same reasoning as `resolve_write_path`, with the file itself
/// canonicalised because a read target has to exist already. The `is_file`
/// check at the end is doing more than it looks: it refuses a directory, and it
/// refuses the things that are not ordinary files and block forever when
/// opened — a FIFO, a device, a named pipe.
pub(crate) fn resolve_read_path(raw: &str) -> Result<PathBuf, String> {
    let candidate = Path::new(raw);

    if raw.trim().is_empty() {
        return Err("Empty path".to_string());
    }

    if candidate
        .components()
        .any(|c| matches!(c, Component::ParentDir))
    {
        return Err("Path traversal segments are not permitted".to_string());
    }

    if !candidate.is_absolute() {
        return Err("Path must be absolute".to_string());
    }

    if let Some(file_name) = candidate.file_name() {
        // The same rule as the write side. A read is the milder case — the
        // worst of it is reading a stream nobody meant to hand over — but the
        // app's own inputs are files it wrote itself, so nothing legitimate is
        // turned away by asking.
        reject_unusable_name(file_name)?;
    }

    let resolved = candidate
        .canonicalize()
        .map_err(|e| format!("Input file is not reachable: {}", e))?;

    if !resolved.is_file() {
        return Err("Input path does not name a file".to_string());
    }

    Ok(resolved)
}

/// The plain form of a Windows extended-length path.
///
/// Canonicalisation returns extended-length paths, and FFmpeg splits an
/// argument on ':' looking for a protocol prefix, so it is handed the ordinary
/// form instead. There are two extended prefixes: `\\?\` before a drive
/// letter, and `\\?\UNC\` before a server name. Stripping only the first turned
/// a network share into `UNC\server\share\file` — a *relative* path — so every
/// export to a share failed with an FFmpeg error that named no cause.
pub(crate) fn plain_windows_path(path: &str) -> String {
    if let Some(rest) = path.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{}", rest);
    }
    path.strip_prefix(r"\\?\").unwrap_or(path).to_string()
}

/// Whether the host's default filesystem treats two spellings as one file.
const HOST_FOLDS_FILE_NAME_CASE: bool = cfg!(windows) || cfg!(target_os = "macos");

/// Whether two resolved paths name the same file as far as the host is
/// concerned.
///
/// Compared component by component rather than as strings, because the two
/// sides are built by different rules and cannot be compared as text: a read
/// path is canonicalised whole — which on Windows returns the true on-disk
/// casing — while a write path keeps the caller's spelling of the final
/// component, since the file it names does not exist yet to be canonicalised.
///
/// Case-folded where the host's default filesystem folds case, which is
/// Windows **and macOS**: APFS is case-insensitive unless a volume was
/// deliberately formatted otherwise, so a Mac was matching exactly and getting
/// the truncation above. Linux is exact, which is right for ext4, btrfs and
/// xfs.
///
/// Where the guess is wrong it is wrong in the cheap direction. On a
/// case-sensitive Mac volume this refuses an export whose destination differs
/// from an FFmpeg input only by case — and those inputs are intermediates this
/// application just wrote into its own work directory, so the refusal is
/// close to unreachable and costs a rename if it ever fires. On a
/// case-insensitive Linux mount the old hazard remains, because there is
/// nothing in a path that says which kind of volume it lands on.
///
/// ASCII folding only. A name that differs by case outside ASCII compares as
/// two files here and may be one on disk; the destructive case needs a
/// destination the user typed to differ from a generated intermediate name by
/// nothing but case, and those names are ASCII.
///
/// This does not see through a hard link or a junction; that needs the file
/// identity from its metadata, and a file that does not exist yet has none.
pub(crate) fn paths_collide(first: &Path, second: &Path) -> bool {
    let mut left = first.components();
    let mut right = second.components();

    loop {
        match (left.next(), right.next()) {
            (None, None) => return true,
            (Some(a), Some(b)) => {
                let same = if HOST_FOLDS_FILE_NAME_CASE {
                    a.as_os_str()
                        .to_string_lossy()
                        .eq_ignore_ascii_case(&b.as_os_str().to_string_lossy())
                } else {
                    a == b
                };
                if !same {
                    return false;
                }
            }
            _ => return false,
        }
    }
}
