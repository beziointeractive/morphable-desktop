/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { PROJECT_FILE_EXTENSION } from '../core/constants';

/**
 * Naming a copy of a project file.
 *
 * Kept apart from the code that writes one so the rule can be read and tested
 * without a filesystem: which name a duplicate takes is the part with edge
 * cases in it, and copying the bytes is the part that has none.
 */

/** A stem already ending in `copy`, or `copy 4`, so it is not doubled up. */
const COPY_SUFFIX = /\s+copy(?:\s+\d+)?$/i;

/**
 * The nth name a copy of `path` could take: 1 gives `… copy`, 2 `… copy 2`.
 *
 * A stem that is already a copy has that suffix taken off first, so duplicating
 * `groups copy` offers `groups copy 2` rather than `groups copy copy` — the
 * names stay a flat series beside the original instead of each one nesting
 * inside the last. The separator is whichever the source used, and the
 * extension is carried across untouched, falling back to the project's own for
 * a source that has none.
 */
export function copyCandidatePath(path: string, n: number): string {
    const lastSeparator = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
    const directory = lastSeparator === -1 ? '' : path.slice(0, lastSeparator + 1);
    const fileName = path.slice(lastSeparator + 1);

    // From the last dot, so a name carrying dots of its own keeps them; a
    // leading dot is the whole name rather than the start of an empty stem.
    const dot = fileName.lastIndexOf('.');
    const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
    const extension = dot > 0 ? fileName.slice(dot) : `.${PROJECT_FILE_EXTENSION}`;

    const base = stem.replace(COPY_SUFFIX, '');
    const suffix = n <= 1 ? 'copy' : `copy ${n}`;

    return `${directory}${base} ${suffix}${extension}`;
}
