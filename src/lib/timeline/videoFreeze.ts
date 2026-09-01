/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

/** A span, in seconds, during which a clip's picture is held on one frame. */
export interface FreezeInterval {
    start: number;
    end: number;
}

/** One scheduled stretch of a source file against the export timeline. */
export interface PlaybackSegment {
    /** Export-range second at which this stretch begins playing. */
    when: number;
    /** Second within the source file that it begins at. */
    offset: number;
    /** How long it plays for. */
    duration: number;
}

/** The subset of an animation this module reads. */
export interface FreezeAnimation {
    /** Milliseconds from the start of the timeline. */
    delay: number;
    type?: string;
    to?: { videoFreezeTime?: number };
}

/** Marks the end of a freeze rather than the start of one. */
const UNFREEZE_MARKER = -1;

/**
 * The timeline spans a video spends frozen.
 *
 * A `videoFreeze` animation holds the picture from its delay until the matching
 * unfreeze; a freeze with no unfreeze after it runs to `timelineEndSec`. Repeat
 * freezes while one is already running are ignored, matching how the preview
 * resolves them.
 */
export function getFreezeIntervals(
    animations: readonly FreezeAnimation[],
    timelineEndSec: number,
): FreezeInterval[] {
    const ordered = [...animations]
        .filter(anim => anim.type === 'videoFreeze')
        .sort((a, b) => a.delay - b.delay);

    const intervals: FreezeInterval[] = [];
    let openedAt: number | null = null;

    for (const anim of ordered) {
        const atSec = anim.delay / 1000;
        if (atSec > timelineEndSec) break;

        if (anim.to?.videoFreezeTime === UNFREEZE_MARKER) {
            if (openedAt !== null && atSec > openedAt) intervals.push({ start: openedAt, end: atSec });
            openedAt = null;
        } else if (openedAt === null) {
            openedAt = atSec;
        }
    }

    if (openedAt !== null && timelineEndSec > openedAt) {
        intervals.push({ start: openedAt, end: timelineEndSec });
    }
    return intervals;
}

/**
 * Splits a clip's play window around the spans where its picture is frozen.
 *
 * Without this the soundtrack keeps running while the picture holds, so
 * everything after the first freeze plays ahead of what is on screen by the
 * total frozen time — a drift that grows with every freeze. Holding the audio
 * for the same spans keeps the two together.
 *
 * All times are in export-range seconds except `sourceStart`, which is a
 * position inside the source file.
 */
export function planPlaybackSegments(
    windowStart: number,
    windowEnd: number,
    sourceStart: number,
    freezes: readonly FreezeInterval[],
): PlaybackSegment[] {
    if (!(windowEnd > windowStart)) return [];

    const relevant = [...freezes]
        .map(f => ({ start: Math.max(f.start, windowStart), end: Math.min(f.end, windowEnd) }))
        .filter(f => f.end > f.start)
        .sort((a, b) => a.start - b.start);

    const segments: PlaybackSegment[] = [];
    let cursor = windowStart;
    let source = sourceStart;
    let frozenUntil = windowStart;

    for (const freeze of relevant) {
        // Overlapping freezes would otherwise rewind the cursor and replay audio.
        if (freeze.end <= frozenUntil) continue;
        const start = Math.max(freeze.start, cursor);

        if (start > cursor) {
            const duration = start - cursor;
            segments.push({ when: cursor, offset: source, duration });
            source += duration;
        }
        cursor = Math.max(cursor, freeze.end);
        frozenUntil = cursor;
    }

    if (windowEnd > cursor) {
        segments.push({ when: cursor, offset: source, duration: windowEnd - cursor });
    }
    return segments;
}
