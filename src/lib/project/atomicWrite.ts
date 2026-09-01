/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { remove, rename, writeTextFile } from '@tauri-apps/plugin-fs';

/**
 * Suffix a half-written copy carries while it is being written.
 *
 * The host has a constant of the same name for the files it writes itself.
 * They are deliberately not shared: each side renames its own temporary within
 * one call and never reads the other's. They match so that a `.part` file left
 * behind by a crash has one explanation rather than two.
 */
const PARTIAL_WRITE_SUFFIX = 'part';

/**
 * Writes a file so that no reader ever sees a partial one.
 *
 * `writeTextFile` truncates in place, so a kill, a full disk or a volume pulled
 * between the truncate and the last byte leaves a file that exists and is
 * wrong. For a project that is worse than it sounds: the document is one base64
 * payload with no length and no checksum, so a truncated one does not decode at
 * all and opens as "That project file is damaged". Autosave enters that window
 * on a timer, unattended, over the file the user is working in.
 *
 * The temporary sits beside the target, because a rename is only atomic within
 * one filesystem — and because the project's own directory is the one place the
 * narrowed scope grants. On failure it is removed and the previous copy is left
 * exactly as it was: a save that does not happen is recoverable, and one that
 * half happens is not.
 */
export async function writeFileAtomically(path: string, contents: string): Promise<void> {
    const partial = `${path}.${PARTIAL_WRITE_SUFFIX}`;
    await writeTextFile(partial, contents);

    try {
        await rename(partial, path);
    } catch (error) {
        // Best effort: the target still holds the previous copy either way, and
        // failing the save for a leftover temporary would report the wrong
        // problem.
        await remove(partial).catch(() => undefined);
        throw error;
    }
}
