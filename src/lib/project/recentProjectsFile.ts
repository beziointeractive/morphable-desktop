/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { Project } from '@/types/project';

/**
 * What the recents file may say, and what a reader makes of it.
 *
 * A module of its own because `recentProjects.ts` imports `@/lib/tauri`, which
 * reaches for the webview's window object as it loads — so nothing importing it
 * can be exercised under the `node` environment the suite runs in. The rule is
 * worth testing, so it lives where it can be.
 */

/** How many entries the recents list keeps before the oldest fall off. */
export const MAX_RECENT_PROJECTS = 100;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A non-empty string, which is what the list needs of a path and a name. */
function text(value: unknown): string | null {
    return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * One entry, or null when the file says something the launcher cannot use.
 *
 * A path and a name are what the list is: one to open and one to show. The
 * timestamp is only ordering, so a missing one costs an entry its place in the
 * order rather than its place in the list.
 */
function parseEntry(value: unknown): Project | null {
    if (!isRecord(value)) return null;

    const path = text(value.path);
    const name = text(value.name);
    if (!path || !name) return null;

    return {
        path,
        name,
        lastOpened: typeof value.lastOpened === 'string' ? value.lastOpened : '',
    };
}

/**
 * The recents list a stored file describes.
 *
 * Tolerant on purpose. This was a bare `JSON.parse` with a `Project[]`
 * annotation the compiler could not check, so a file that had been truncated —
 * or written by a build that stored something else — rejected the read, and
 * every caller funnelled into one catch that showed the launcher an empty list
 * with no explanation. Nothing rewrote the file, so it did that again on every
 * launch.
 *
 * What cannot be understood is dropped and the rest is kept, because the
 * alternative is losing a hundred good entries to one bad one.
 */
export function parseRecentProjects(raw: string): Project[] {
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return [];
    }

    if (!Array.isArray(parsed)) return [];

    return parsed
        .map(parseEntry)
        .filter((entry): entry is Project => entry !== null)
        .slice(0, MAX_RECENT_PROJECTS);
}
