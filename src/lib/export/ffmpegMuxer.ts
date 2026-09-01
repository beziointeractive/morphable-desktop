/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { ExportFormat } from '@/engine/Types';
import { MUX_PROGRESS_EVENT } from '@/lib/core/constants';

const WORK_DIRECTORY = 'ffmpeg-work';

/** FFmpeg reports elapsed output time in microseconds. */
const MICROSECONDS_PER_SECOND = 1_000_000;

/**
 * The directory every intermediate of an export is written to.
 *
 * Exported because the encoder writes one too. It used to put its intermediate
 * in the data directory's root instead, which the sweep below never looked in,
 * so every export that needed FFmpeg left a video file behind for good — and
 * which the allowlist no longer reaches.
 */
export async function ensureWorkDirectory(): Promise<string> {
  const { appDataDir, join } = await import('@tauri-apps/api/path');
  const { mkdir } = await import('@tauri-apps/plugin-fs');
  const dir = await join(await appDataDir(), WORK_DIRECTORY);
  await mkdir(dir, { recursive: true });
  return dir;
}

/**
 * Prefix for the intermediate the encoder writes before FFmpeg runs.
 *
 * Shared with the sweep below, so the name a run writes and the name a later
 * run recognises as leftover cannot drift apart.
 */
export const INTERMEDIATE_PREFIX = 'temp_video_';

/**
 * Prefix for the mixed soundtrack handed to FFmpeg.
 *
 * A constant for the same reason as `INTERMEDIATE_PREFIX`, and because that
 * reason had already been proven: the audio filename was an inline template
 * that no constant owned, and the sweep below — which knew only the video
 * prefix, and only the application data directory — never saw it. A crash
 * during a mux left the whole soundtrack behind permanently.
 */
export const AUDIO_PREFIX = 'audio_';

/** Name for this run's intermediate, in the container it was encoded as. */
export function intermediateFileName(container: string): string {
  return `${INTERMEDIATE_PREFIX}${Date.now()}.${container}`;
}

/** Name for this run's mixed soundtrack. */
export function audioWorkFileName(): string {
  return `${AUDIO_PREFIX}${Date.now()}.wav`;
}

/**
 * How old a leftover has to be before a sweep will remove it.
 *
 * The sweep used to take everything it recognised, on the grounds that only one
 * export runs at a time. That is true inside a process and says nothing about
 * two: a user can double-click two projects and get two copies of the
 * application, and the second one's sweep runs while the first one's export is
 * still writing — deleting an intermediate mid-encode.
 *
 * Age is the one thing a sweep can ask about a file it does not own, and the
 * names already carry the millisecond they were made. Generous, because the two
 * mistakes are not equal: leaving a dead file costs the next sweep one more
 * pass, and taking a live one destroys an export that may have been running for
 * hours.
 */
const STALE_AFTER_MS = 12 * 60 * 60 * 1000;

/**
 * Whether an entry is a leftover old enough that no run can still own it.
 *
 * Exported for its test; the age rule is the whole of the safety argument.
 */
export function isStaleIntermediate(
  name: string | undefined,
  prefixes: readonly string[],
  now: number,
): boolean {
  const prefix = name === undefined ? undefined : prefixes.find(candidate => name.startsWith(candidate));
  if (name === undefined || prefix === undefined) return false;

  const created = Number.parseInt(name.slice(prefix.length), 10);
  // A name carrying no timestamp came from a build that did not write one, so
  // it is older than any threshold this build could set.
  if (!Number.isFinite(created)) return true;
  return now - created > STALE_AFTER_MS;
}

/**
 * Delete intermediates that earlier exports left behind.
 *
 * Called as an export starts. A crashed or cancelled run cannot clean up after
 * itself, and each of these is the size of an entire encoded video — gigabytes
 * at 4K — sitting in the application data directory forever.
 */
export async function sweepStaleIntermediates(): Promise<void> {
  const { appDataDir, join } = await import('@tauri-apps/api/path');
  const root = await appDataDir();
  // The work directory alone. The export used to write its intermediate to the
  // application data root and this swept both — but the intermediate moved
  // beside the soundtrack, and the allowlist was narrowed to the work directory
  // at the same time. So the sweep of the root was refused by the scope on
  // every single export, logged as a warning, and had nothing left to find.
  await sweepDirectory(await join(root, WORK_DIRECTORY), [INTERMEDIATE_PREFIX, AUDIO_PREFIX]);
}

/** Removes the leftovers in `dir` that are too old for anything to still own. */
async function sweepDirectory(dir: string, prefixes: readonly string[]): Promise<void> {
  try {
    const { readDir } = await import('@tauri-apps/plugin-fs');
    const { join } = await import('@tauri-apps/api/path');
    const entries = await readDir(dir);
    const now = Date.now();
    const stale = entries.filter(entry => isStaleIntermediate(entry.name, prefixes, now));
    await Promise.all(stale.map(async entry => discardTempFile(await join(dir, entry.name))));
  } catch (err) {
    // Housekeeping: an export must not fail because a leftover could not be
    // read or removed — and the work directory does not exist until the first
    // mux, so a missing one is the normal case rather than a fault.
    console.warn('[ffmpeg] could not sweep', dir, err);
  }
}

/**
 * Stops the FFmpeg run this export started, if it has started one.
 *
 * The flag the frame loop reads cannot reach a child process. Without this,
 * cancelling once rendering had finished did nothing but change what the
 * window said — the mux kept running to completion.
 */
export async function cancelMux(): Promise<void> {
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('cancel_mux');
  } catch (err) {
    // The export is being abandoned either way; a child that could not be
    // killed must not turn the cancellation into an error.
    console.warn('[ffmpeg] could not stop the running mux', err);
  }
}

/**
 * Write an exported file to the destination the user chose.
 *
 * Through the host rather than the `fs` plugin, because the export has two
 * ways of producing its output and they answered differently: the FFmpeg path
 * writes through `mux_export` and is not scope-limited, while a direct write
 * was — so exporting to a folder outside the `fs` scope succeeded or failed
 * depending on whether the project had an audio track, and the failure came
 * only after every frame had been encoded.
 *
 * Returns where the bytes actually went, which is not always where they were
 * asked to go: the host repairs a file name Windows cannot address, so `aux.mp4`
 * is written as `aux_.mp4`. Reporting the requested path instead would replace
 * a refusal the user could act on with a completed export they cannot find.
 */
export async function writeExportFile(path: string, contents: Uint8Array): Promise<string> {
  const { invoke } = await import('@tauri-apps/api/core');

  // The whole export crosses in one call, as raw bytes. Tauri v2 carries a
  // Uint8Array invoke body over the binary IPC channel without marshalling it
  // through JSON, so the v1 `Array.from` element ceiling — the reason this call
  // used to be sent a piece at a time — and its roughly nine-seconds-per-hundred-
  // megabytes of marshalling are both gone. The destination rides the
  // `x-export-path` header because the body is the bytes themselves.
  //
  // The host writes into the same `.part` file the atomic write uses and puts
  // it into place only once the bytes are on disk, so a reader never sees a
  // half-written export. A zero-length body is a real call too: it replaces
  // whatever was at the destination with an empty file rather than leaving the
  // old contents there.
  return await invoke<string>('write_export_file', contents, {
    headers: { 'x-export-path': path },
  });
}

/** Remove a file, ignoring the case where it is already gone. */
export async function discardTempFile(path: string): Promise<void> {
  try {
    const { exists, remove } = await import('@tauri-apps/plugin-fs');
    if (await exists(path)) await remove(path);
  } catch (err) {
    // A leftover temporary file is a housekeeping problem, not an export
    // failure, and reporting it would replace a completed export with an error.
    console.warn('[ffmpeg] could not remove temporary file', path, err);
  }
}

/**
 * Subscribes to the host's progress ticks for the duration of one mux.
 *
 * The frame loop's progress stops when rendering does, and the mux has work
 * the bar cannot predict; without these ticks it would sit at the same
 * percentage until the file was done.
 */
async function watchMuxProgress(
  onProgress: (secondsWritten: number) => void,
): Promise<() => void> {
  const { listen } = await import('@tauri-apps/api/event');
  return listen<number>(MUX_PROGRESS_EVENT, event => {
    onProgress(event.payload / MICROSECONDS_PER_SECOND);
  });
}

/**
 * Writes the finished file by stream-copying the intermediate into the chosen
 * container, adding the mixed audio track if there is one.
 *
 * The FFmpeg command line is assembled in Rust, not here. The shell scope in
 * Tauri v1 is a positional argument allowlist keyed by command name, so it
 * cannot describe a variable-length argument list — the only way to permit
 * every shape this export produces was to allow all arguments, which lets
 * anything running in the webview invoke FFmpeg against arbitrary paths. Naming
 * the three paths and letting the host build the rest keeps that surface to
 * what the export actually needs.
 *
 * The format is passed rather than inferred from the extension: the host
 * chooses the muxer and codec from it, not from the file name.
 *
 * Returns the destination the host used, which may differ from the one asked
 * for — see `writeExportFile`.
 */
export async function muxWithFFmpeg(
  videoPath: string,
  audioWavBlob: Blob | null,
  outputPath: string,
  format: ExportFormat,
  onProgress?: (secondsWritten: number) => void,
): Promise<string> {
  const { invoke } = await import('@tauri-apps/api/core');
  const { join } = await import('@tauri-apps/api/path');
  const workDir = await ensureWorkDirectory();
  const audioPath = audioWavBlob ? await join(workDir, audioWorkFileName()) : null;
  const stopWatching = onProgress ? await watchMuxProgress(onProgress) : null;

  try {
    if (audioWavBlob && audioPath) {
      // Chunked, like the video. Sixteen-bit stereo at 44.1 kHz is 176,400
      // bytes a second, so the engine's array ceiling landed at eleven minutes
      // fifty-three seconds of export — and the throw came after the whole
      // video had already been rendered and encoded.
      await writeExportFile(audioPath, new Uint8Array(await audioWavBlob.arrayBuffer()));
    }

    return await invoke<string>('mux_export', { videoPath, audioPath, outputPath, format });
  } finally {
    stopWatching?.();
    if (audioPath) {
      await discardTempFile(audioPath);
    }
  }
}
