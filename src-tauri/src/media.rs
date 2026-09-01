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
use std::io::{self, Read};

use crate::paths::resolve_read_path;

/// Bytes read from a media file to identify it by content signature.
pub(crate) const SIGNATURE_PROBE_BYTES: usize = 16;

/// Read the whole probe, or as much of the file as there is.
///
/// `Read::read` is allowed to return fewer bytes than asked for even when more
/// are waiting, and a single call was being trusted to fill the buffer. Every
/// branch of `identify_signature` is length-gated, so a short read cannot index
/// past the end — it misclassifies instead. Four bytes back from an MP4 fails
/// the `>= 12` gate that reaches `ftyp`, and the frontend refuses the user's
/// perfectly good video with no reason given and no way to reproduce it.
///
/// Not `read_exact`, which errors on a file shorter than the probe — and a file
/// shorter than sixteen bytes is a legitimate thing to be handed.
pub(crate) fn fill_probe<R: Read>(source: &mut R) -> io::Result<Vec<u8>> {
    let mut header = [0u8; SIGNATURE_PROBE_BYTES];
    let mut filled = 0usize;

    while filled < header.len() {
        match source.read(&mut header[filled..])? {
            0 => break,
            read => filled += read,
        }
    }

    Ok(header[..filled].to_vec())
}

/// Identify a file by its leading byte signature rather than its extension.
///
/// The read is bounded to the header so that probing a multi-gigabyte video
/// costs the same as probing an icon. A declared extension is a hint with no
/// authority; this is what the frontend checks against.
///
/// `async` so the open and the read do not run on the main thread. This command
/// takes a path from the webview, and a path naming a pipe, a FIFO or a
/// disconnected network share blocks until it is answered — on the main thread
/// that is the whole application frozen by one call. `resolve_read_path`
/// refuses most of those outright; the ones it cannot foresee now cost a
/// runtime worker rather than the UI.
#[tauri::command]
pub async fn verify_file_signature(path: String) -> Result<String, String> {
    let resolved = resolve_read_path(&path)?;

    let mut file = fs::File::open(resolved).map_err(|e| e.to_string())?;
    let header = fill_probe(&mut file).map_err(|e| e.to_string())?;

    Ok(identify_signature(&header).to_string())
}

/// The same identification, for content that has no path to read.
///
/// A file dropped onto the window arrives as a `File` handle, which has no path
/// until something has written it somewhere — so the check that guards the
/// picker could not guard the dropzone, and drag-and-drop trusted the browser's
/// `File.type`, which is derived from the extension.
///
/// The frontend slices the header off the `Blob` and sends the bytes here
/// rather than identifying them itself. One rule, in one language: a second
/// copy in TypeScript would be free to drift from this one, and a signature
/// table that disagrees with itself refuses files the host would accept and
/// accepts files it would not.
///
/// Bounded by the caller to `SIGNATURE_PROBE_BYTES`; anything longer is ignored
/// rather than refused, so a caller that sends a generous slice still works.
#[tauri::command]
pub fn identify_header_signature(header: Vec<u8>) -> String {
    let bounded = &header[..header.len().min(SIGNATURE_PROBE_BYTES)];
    identify_signature(bounded).to_string()
}

pub(crate) fn identify_signature(header: &[u8]) -> &'static str {
    if header.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        return "png";
    }
    if header.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return "jpeg";
    }
    if header.starts_with(b"GIF87a") || header.starts_with(b"GIF89a") {
        return "gif";
    }
    if header.len() >= 12 && header.starts_with(b"RIFF") {
        match &header[8..12] {
            b"WEBP" => return "webp",
            b"WAVE" => return "wav",
            b"AVI " => return "avi",
            _ => {}
        }
    }
    if header.len() >= 12 && &header[4..8] == b"ftyp" {
        // ISO base media: MP4, M4A, and QuickTime all share this box.
        return match &header[8..12] {
            b"qt  " => "mov",
            b"M4A " => "m4a",
            _ => "mp4",
        };
    }
    if header.starts_with(&[0x1A, 0x45, 0xDF, 0xA3]) {
        return "matroska"; // WebM and MKV share the EBML header.
    }
    // MP3: either an ID3 tag, or a bare frame header. A frame header is eleven
    // set sync bits, so the test is 0xFF followed by a byte whose top three
    // bits are set. Matching only the two most common second bytes, as an
    // earlier version did, refused valid files: MPEG-2 and MPEG-2.5 streams and
    // several bitrate and layer combinations produce other values entirely, and
    // a user whose track happened to be one of them could not import it.
    if header.starts_with(b"ID3") {
        return "mp3";
    }
    if header.len() >= 2 && header[0] == 0xFF && (header[1] & 0xE0) == 0xE0 {
        return "mp3";
    }
    if header.starts_with(b"OggS") {
        return "ogg";
    }
    if header.starts_with(b"fLaC") {
        return "flac";
    }
    // SVG and other XML dialects are text; the frontend sanitiser handles them.
    if header.starts_with(b"<?xml") || header.starts_with(b"<svg") {
        return "xml";
    }
    "unknown"
}
