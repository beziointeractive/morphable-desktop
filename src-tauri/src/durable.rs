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
use std::io::{self, Write};
use std::path::{Path, PathBuf};

/// Suffix a half-written copy carries while it is being written.
const PARTIAL_WRITE_SUFFIX: &str = "part";

/// Ceiling on a stored document this application wrote itself.
///
/// Not a security boundary — these files live in the application's own config
/// directory, which the narrowed filesystem scope no longer exposes to the
/// webview. It bounds the damage from a file some other process has corrupted:
/// without it a reader hands the frontend however many bytes it finds, on the
/// main thread, before anything looks at what they say.
const MAX_STORED_DOCUMENT_BYTES: u64 = 16 * 1024 * 1024;

/// The path a half-written copy occupies, beside its target.
///
/// Appended rather than substituted for the extension, so `movie.mp4` yields
/// `movie.mp4.part` and cannot collide with a file the user already keeps.
pub(crate) fn partial_path(target: &Path) -> PathBuf {
    let mut name = target.as_os_str().to_os_string();
    name.push(".");
    name.push(PARTIAL_WRITE_SUFFIX);
    PathBuf::from(name)
}

/// Writes a file so that no reader ever sees a partial one.
///
/// `fs::write` truncates in place, so a kill, a full disk or a volume pulled
/// between the truncate and the last byte leaves a file that exists and is
/// wrong. Every one of these is read back at startup and taken as
/// authoritative: a half-written settings file loses every preference, and a
/// half-written project is a base64 payload that no longer decodes at all.
///
/// The temporary sits beside the target rather than in a system temp directory,
/// because `rename` is only atomic within one filesystem. On failure it is
/// removed and the previous copy is left exactly as it was — a write that does
/// not happen is recoverable, and one that half happens is not.
pub(crate) fn write_atomically(target: &Path, contents: &[u8]) -> Result<(), String> {
    let temp = partial_path(target);

    // Flushed to the device before the rename, which is what the paragraph
    // above actually promises. `fs::write` returns once the bytes are in the
    // page cache, so the rename could reach stable storage first and the file
    // come back empty after a power cut — defeating the kill case and not the
    // one the comment names. `write_export_bytes` does this correctly a
    // thousand lines below; this is the copy that did not.
    //
    // The cost is real: every settings write now waits on the disk. These are
    // kilobyte files written on a user action, so it is a cost worth paying
    // here and would not be inside a frame loop.
    let write = (|| -> io::Result<()> {
        let mut file = fs::File::create(&temp)?;
        file.write_all(contents)?;
        file.sync_all()
    })();

    if let Err(error) = write {
        discard_partial(&temp);
        return Err(error.to_string());
    }

    fs::rename(&temp, target).map_err(|e| {
        discard_partial(&temp);
        e.to_string()
    })
}

/// Remove a half-written file, best effort.
///
/// Best effort because there is nothing useful to say about a temporary that
/// will not delete, and the caller already has a real failure to report.
pub(crate) fn discard_partial(temp: &Path) {
    let _ = fs::remove_file(temp);
}

/// Reads a stored document, refusing one larger than this application writes.
pub(crate) fn read_stored_document(path: &Path) -> Result<String, String> {
    let size = fs::metadata(path).map_err(|e| e.to_string())?.len();
    if size > MAX_STORED_DOCUMENT_BYTES {
        return Err(format!(
            "{} is {} bytes, past the {} this application stores",
            path.display(),
            size,
            MAX_STORED_DOCUMENT_BYTES
        ));
    }
    fs::read_to_string(path).map_err(|e| e.to_string())
}
