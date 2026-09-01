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
use std::io::Write;
use std::path::Path;

use tauri::Emitter;
use tauri_plugin_shell::process::CommandEvent;
use tauri_plugin_shell::ShellExt;

use crate::durable::{discard_partial, partial_path};
use crate::paths::{paths_collide, plain_windows_path, resolve_read_path, resolve_write_path};
use crate::{MUX_PROGRESS_EVENT, MuxProcess};

/// One export format: the container it writes and the codecs that go in it.
struct MuxTarget {
    /// Matches `ExportFormat` in the frontend's type definitions.
    format: &'static str,
    extension: &'static str,
    /// What to pass to `-f`, since the output is written to a staging name that
    /// FFmpeg could not guess a container from.
    muxer: &'static str,
    /// Video arguments. `copy` for every format: the WebCodecs pass has already
    /// produced the codec the container wants.
    video: &'static [&'static str],
    /// Audio arguments, used only when there is an audio track to add.
    audio: &'static [&'static str],
    /// Container-level flags applied whether or not there is audio.
    container: &'static [&'static str],
}

/// Every format the export can produce.
const MUX_TARGETS: [MuxTarget; 3] = [
    MuxTarget {
        format: "mp4",
        extension: "mp4",
        muxer: "mp4",
        video: &["-c:v", "copy"],
        audio: &["-c:a", "aac", "-b:a", "192k"],
        container: &["-movflags", "+faststart"],
    },
    MuxTarget {
        format: "mov",
        extension: "mov",
        muxer: "mov",
        video: &["-c:v", "copy"],
        audio: &["-c:a", "aac", "-b:a", "192k"],
        container: &["-movflags", "+faststart"],
    },
    MuxTarget {
        format: "webm",
        extension: "webm",
        muxer: "webm",
        video: &["-c:v", "copy"],
        audio: &["-c:a", "libopus", "-b:a", "128k"],
        container: &[],
    },
];

/// The header carrying the export destination when the body is raw bytes.
const EXPORT_PATH_HEADER: &str = "x-export-path";

/// Write an exported file to the destination the user chose.
///
/// Here rather than through the `fs` plugin because that is limited by the
/// Tauri `fs` scope and this is not — and the export has two write paths. One
/// goes through FFmpeg's `mux_export`, which was never scope-limited; the
/// other writes the encoded bytes directly. So whether an export could be
/// saved to a chosen folder depended on whether the project happened to have
/// audio, and the one that failed did so only after every frame had been
/// encoded.
///
/// The bytes arrive as the raw IPC body rather than a JSON-marshalled array.
/// That is what removed the v1 ceiling this command's predecessor worked
/// around — a whole export now crosses in one call, with no JSON walk — and
/// it is also why the destination travels in the `x-export-path` header: the
/// body is the bytes themselves, so there is nowhere else to put it. A call
/// that arrives as JSON instead of raw bytes is refused rather than guessed
/// at, so a frontend that lost the raw-body convention fails loudly here.
///
/// `resolve_write_path` applies the same checks the mux destination gets.
///
/// The same `.part` file the atomic write uses, for the same reason: a reader
/// never sees a half-written export, and a crash leaves a file that is
/// obviously incomplete rather than one that looks finished. One call writes
/// the whole export and puts it into place, truncating whatever an abandoned
/// earlier attempt left in the `.part` file.
#[tauri::command]
pub fn write_export_file(request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let path = request
        .headers()
        .get(EXPORT_PATH_HEADER)
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| "The export request carried no destination header".to_string())?;

    let contents = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => bytes,
        tauri::ipc::InvokeBody::Json(_) => {
            return Err("The export must be sent as raw IPC bytes, not JSON".to_string());
        }
    };

    let target = resolve_write_path(path)?;
    write_export_bytes(&target, contents)
}

/// The destination write itself, without the IPC wrapper — what the tests
/// exercise without a running application.
pub(crate) fn write_export_bytes(target: &Path, contents: &[u8]) -> Result<String, String> {
    let temp = partial_path(target);

    // Truncates, so a retry after a failure does not append to what the
    // previous attempt left behind.
    let mut file = fs::OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(&temp)
        .map_err(|e| format!("Could not open the export for writing: {}", e))?;

    // Cleaned up on the way out, not only when the rename fails. A disk that
    // fills part way through a multi-gigabyte export used to leave the rest
    // sitting in the user's own folder under a name Explorer cannot open,
    // with nothing in the application aware of it: the intermediate sweep
    // only visits the work directory and only recognises its own prefixes.
    if let Err(error) = file.write_all(contents) {
        drop(file);
        discard_partial(&temp);
        return Err(format!("Could not write the export: {}", error));
    }

    let written = plain_windows_path(&target.to_string_lossy());

    if let Err(error) = file.sync_all() {
        drop(file);
        discard_partial(&temp);
        return Err(error.to_string());
    }
    drop(file);

    fs::rename(&temp, target).map_err(|e| {
        discard_partial(&temp);
        format!("Could not put the export into place: {}", e)
    })?;

    Ok(written)
}

/// Assemble the FFmpeg command line for one export.
///
/// Built here rather than in the webview on purpose. Tauri v1's shell scope is
/// a positional argument allowlist keyed by command name, so it cannot express
/// an argument list whose length varies; permitting every shape the export
/// produces meant allowing arbitrary arguments, which turns the sidecar into a
/// general-purpose file reader and writer for anything running in the webview.
/// The frontend now names three paths and a format, and nothing else.
pub(crate) fn ffmpeg_mux_args(
    format: &str,
    video: &Path,
    audio: Option<&Path>,
    output: &Path,
    // Where FFmpeg actually writes: a sibling of `output` carrying no useful
    // extension, which is why `-f` names the container explicitly below.
    staging: &Path,
) -> Result<Vec<String>, String> {
    let target = MUX_TARGETS
        .iter()
        .find(|t| t.format == format)
        .ok_or_else(|| format!("Unsupported export format: {}", format))?;

    // The frontend keeps the path's extension in step with the format; a
    // mismatch here means the two disagreed, and FFmpeg would pick the muxer
    // from the extension and ignore the codecs chosen above.
    let extension = output
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .ok_or_else(|| "Output path has no file extension".to_string())?;
    if extension != target.extension {
        return Err(format!(
            "Export format {} writes .{} files, but the output path ends in .{}",
            format, target.extension, extension
        ));
    }

    let as_arg = |p: &Path| -> Result<String, String> {
        p.to_str()
            .map(plain_windows_path)
            .ok_or_else(|| "Path is not valid UTF-8".to_string())
    };

    // Progress goes to stdout as newline-terminated `key=value` blocks, which
    // leaves stderr carrying only diagnostics. The default stats line is
    // carriage-return delimited, so it would arrive as one unbounded line and
    // crowd the error tail out; `-nostats` turns it off.
    let mut args = vec![
        "-y".into(),
        "-nostats".into(),
        "-progress".into(),
        "pipe:1".into(),
        "-i".to_string(),
        as_arg(video)?,
    ];

    if let Some(audio) = audio {
        args.push("-i".to_string());
        args.push(as_arg(audio)?);
    }

    args.extend(target.video.iter().map(|a| a.to_string()));

    if audio.is_some() {
        args.extend(target.audio.iter().map(|a| a.to_string()));
        // The mixer targets the encoded video's exact length, but a WAV frame
        // is not the same size as a video frame; without this the file ends on
        // whichever stream rounded up.
        args.push("-shortest".to_string());
    }

    // Put the index before the media data so a player can start without
    // reading the whole file first.
    args.extend(target.container.iter().map(|a| a.to_string()));

    // Named rather than guessed: the staging file's extension is `.part`.
    args.push("-f".to_string());
    args.push(target.muxer.to_string());

    args.push(as_arg(staging)?);
    Ok(args)
}

/// The FFmpeg sidecar, as `new_sidecar` expects to be given it.
///
/// Not the `"bin/ffmpeg"` string `externalBin` is configured with: the bundler
/// places the binary beside the application executable, and `new_sidecar`
/// resolves its argument relative to that directory without stripping any
/// leading path. Tauri's own shell endpoint takes the last component of the
/// configured name before calling the same function, which is why the JS API
/// accepts the longer form.
const FFMPEG_SIDECAR: &str = "ffmpeg";

// `MUX_PROGRESS_EVENT` is generated from the frontend's constants, where the
// listener lives. The payload is microseconds of output written — time rather
// than frames, because `frame=` is absent whenever the video stream is copied,
// which is every format — the video stream is always copied — while
// `out_time_us=` is reported for all of them.

/// Number of stderr lines kept to explain a failure.
///
/// FFmpeg writes its banner and per-frame progress to stderr as well, so the
/// tail is what carries the actual error; keeping all of it would attach
/// thousands of progress lines to the message the user sees.
const FFMPEG_STDERR_TAIL: usize = 20;

/// Read one `out_time_us` value out of a `-progress` line.
///
/// FFmpeg reports a large negative sentinel before the first packet is written,
/// which would run the progress bar backwards, so only real elapsed times are
/// returned.
pub(crate) fn parse_progress_microseconds(line: &str) -> Option<u64> {
    line.trim()
        .strip_prefix("out_time_us=")
        .and_then(|value| value.trim().parse::<i64>().ok())
        .filter(|elapsed| *elapsed >= 0)
        .map(|elapsed| elapsed as u64)
}

/// Mux the rendered video, and the mixed audio if there is one, into the file
/// the user chose.
///
/// The sidecar's environment is deliberately left inherited. Clearing it is the
/// obvious hardening step and it breaks FFmpeg on Windows, where the loader
/// reads `SystemRoot` to resolve system libraries and a process started without
/// it fails before `main`. Building a minimal environment by hand would mean
/// enumerating the platform-specific variables each build of FFmpeg needs, a
/// list that changes without notice, and a control that works on one platform
/// while silently breaking export on another is worse than the exposure it
/// addresses.
#[tauri::command]
pub async fn mux_export(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    mux: tauri::State<'_, MuxProcess>,
    format: String,
    video_path: String,
    audio_path: Option<String>,
    output_path: String,
) -> Result<String, String> {
    let video = resolve_read_path(&video_path)?;
    let audio = match audio_path.as_deref() {
        Some(path) => Some(resolve_read_path(path)?),
        None => None,
    };
    let output = resolve_write_path(&output_path)?;

    // FFmpeg refuses an output that matches an input — by comparing the two
    // strings. The two arrive here built by different rules: a read path is
    // canonicalised whole, so Windows hands back the true on-disk casing, while
    // a write path keeps the caller's spelling of the file name. So `casetest.mp4`
    // and `CaseTest.mp4` are one file to NTFS and two strings to FFmpeg, which
    // then opened the input for writing, truncated it, read back what it had
    // just destroyed, and **exited 0**.
    if let Some(clash) = [Some(&video), audio.as_ref()]
        .into_iter()
        .flatten()
        .find(|input| paths_collide(input, &output))
    {
        return Err(format!(
            "The export destination is one of the files being read from: {}",
            clash.display()
        ));
    }

    // Written beside the destination and renamed on success, the way
    // `write_atomically` treats every other file this application writes.
    // Handing FFmpeg the destination itself meant `-y` truncated it at
    // output-open, before a single packet was muxed — so cancelling an export,
    // or any failure at all, left the file the user had chosen to overwrite
    // destroyed. Cancelling then reported "Export cancelled. No file was
    // written," which was true of the export and false of their file.
    let staging = partial_path(&output);
    let args = ffmpeg_mux_args(&format, &video, audio.as_deref(), &output, &staging)?;

    let (mut events, child) = app.shell().sidecar(FFMPEG_SIDECAR)
        .map_err(|e| format!("The FFmpeg sidecar is unavailable: {}", e))?
        .args(args)
        .spawn()
        .map_err(|e| format!("FFmpeg could not be started: {}", e))?;

    // A previous export's child cannot still be here — the slot is cleared
    // before this returns — but replacing it rather than asserting keeps a
    // cancellation from being aimed at a process that has already exited.
    if let Ok(mut slot) = mux.0.lock() {
        *slot = Some(child);
    }

    let outcome = follow_mux(&window, &mut events).await;

    // Cleared on every path out, so a later cancellation is never aimed at a
    // process that has already exited and whose identifier may have been reused.
    if let Ok(mut slot) = mux.0.lock() {
        *slot = None;
    }

    match outcome {
        // The destination rather than the one that was asked for: the name may
        // have been repaired on the way in, and the caller reports what it is
        // told here.
        Ok(()) => fs::rename(&staging, &output)
            .map(|()| plain_windows_path(&output.to_string_lossy()))
            .map_err(|e| {
                let _ = fs::remove_file(&staging);
                format!("The export could not be moved into place: {}", e)
            }),
        Err(reason) => {
            // A half-written file helps nobody, and leaving it beside the
            // destination is how the next run finds a stale one.
            let _ = fs::remove_file(&staging);
            Err(reason)
        }
    }
}

/// Relays one FFmpeg run's progress and reports how it ended.
///
/// Split from `mux_export` so that every way out of this loop — including the
/// error returns — passes through the one place that releases the child.
async fn follow_mux(
    window: &tauri::WebviewWindow,
    events: &mut tauri::async_runtime::Receiver<CommandEvent>,
) -> Result<(), String> {
    let mut stderr_tail: Vec<String> = Vec::new();

    while let Some(event) = events.recv().await {
        match event {
            CommandEvent::Stdout(bytes) => {
                let line = String::from_utf8_lossy(&bytes);
                if let Some(elapsed) = parse_progress_microseconds(&line) {
                    // Best effort: losing a progress tick must not fail an
                    // export that is otherwise going fine.
                    let _ = window.emit(MUX_PROGRESS_EVENT, elapsed);
                }
            }
            CommandEvent::Stderr(bytes) => {
                let line = String::from_utf8_lossy(&bytes);
                if stderr_tail.len() == FFMPEG_STDERR_TAIL {
                    stderr_tail.remove(0);
                }
                stderr_tail.push(line.into_owned());
            }
            CommandEvent::Error(err) => {
                return Err(format!("FFmpeg failed: {}", err));
            }
            CommandEvent::Terminated(payload) => {
                return match payload.code {
                    Some(0) => Ok(()),
                    Some(code) => Err(format!(
                        "FFmpeg exited with code {}:\n{}",
                        code,
                        stderr_tail.join("\n")
                    )),
                    None => Err(format!(
                        "FFmpeg was terminated before it finished:\n{}",
                        stderr_tail.join("\n")
                    )),
                };
            }
            _ => {}
        }
    }

    Err("FFmpeg exited without reporting a status.".to_string())
}

/// Stop the FFmpeg run belonging to the export being cancelled.
///
/// The frame loop was the only thing that consulted the cancel flag, so a
/// cancel arriving during the mux was ignored — leaving FFmpeg running to
/// completion after the user asked to stop. Killing the child makes it exit
/// non-zero, which `mux_export` reports as a failure and the caller has
/// already turned into a cancellation.
#[tauri::command]
pub fn cancel_mux(mux: tauri::State<'_, MuxProcess>) -> Result<(), String> {
    let child = mux
        .0
        .lock()
        .map_err(|_| "The export state is unavailable".to_string())?
        .take();

    match child {
        // Nothing running is the ordinary case: a cancel during the frame loop
        // arrives long before FFmpeg is spawned.
        None => Ok(()),
        Some(child) => child
            .kill()
            .map_err(|e| format!("FFmpeg could not be stopped: {}", e)),
    }
}
