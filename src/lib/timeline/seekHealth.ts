/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

/** How one attempt to move a video to a frame ended. */
export type SeekOutcome = 'seeked' | 'timeout' | 'error';

/**
 * How many timeouts in a row before a source is given up on.
 *
 * A single slow seek is ordinary — a large clip on a cold cache takes a moment
 * — and treating it as fatal froze that clip for the whole of the rest of the
 * export. Three in a row is a source that has stopped answering.
 */
export const MAX_CONSECUTIVE_SEEK_TIMEOUTS = 3;

/** What is known about one video's willingness to be seeked. */
export interface SeekHealth {
    /** Timeouts since the last seek that landed. */
    readonly consecutiveTimeouts: number;
    /** Once given up on, never waited for again. */
    readonly writtenOff: boolean;
}

export const HEALTHY_SEEK: SeekHealth = { consecutiveTimeouts: 0, writtenOff: false };

/**
 * How one seek's outcome changes what is known about a source.
 *
 * One record rather than two collections. It was a `WeakSet` of written-off
 * elements beside a `WeakMap` of counters, which is two answers to one question
 * and they could disagree — and the counter is the half that is easy to get
 * wrong, because "three in a row" and "three altogether" look the same until an
 * export is long enough for the difference to matter.
 *
 * A decode error is conclusive on its own; a timeout is not. And a seek that
 * lands clears the count, which is the whole point: over a ten-minute render
 * almost any clip will be slow three times, and a cumulative counter would
 * write off every one of them and draw them frozen for the rest of the file.
 */
export function recordSeekOutcome(previous: SeekHealth, outcome: SeekOutcome): SeekHealth {
    if (previous.writtenOff) return previous;

    if (outcome === 'error') {
        return { consecutiveTimeouts: previous.consecutiveTimeouts, writtenOff: true };
    }

    if (outcome === 'seeked') {
        return { consecutiveTimeouts: 0, writtenOff: false };
    }

    const consecutiveTimeouts = previous.consecutiveTimeouts + 1;
    return {
        consecutiveTimeouts,
        writtenOff: consecutiveTimeouts >= MAX_CONSECUTIVE_SEEK_TIMEOUTS,
    };
}

/** Whether this source is still worth waiting on. */
export function shouldAwaitSeek(health: SeekHealth): boolean {
    return !health.writtenOff;
}

/** How far into a source a seek should go, and whether it is needed at all. */
export interface SeekPlan {
    /** The source second to move to. Always finite and never negative. */
    readonly targetTime: number;
    /** False when the element is already showing that frame. */
    readonly needsSeek: boolean;
}

/**
 * A video is close enough to its target when it is within this of it.
 *
 * Deliberately the same magnitude as the end-clamp below: a source parked on
 * its own last frame must read as already there, or it re-seeks on every
 * remaining frame of the export.
 */
export const SEEK_EPSILON_SEC = 0.001;

/**
 * Where to move a video for one frame, and whether to bother.
 *
 * Every guard here exists to avoid writing a `currentTime` that never settles
 * or throws — and either costs the same: the seek times out, three of those
 * write the clip off, and the rest of the export draws it frozen.
 *
 *   - Past the end never resolves, so the target stops just inside the last
 *     frame rather than on the duration itself.
 *   - `duration` is `NaN` before metadata arrives and `Infinity` for a stream,
 *     and `Math.min(t, NaN)` is `NaN`, which throws on assignment — writing off
 *     precisely the clip that was only slow to load.
 *   - Negative is reachable: a clip's source time runs behind zero before its
 *     in-point, and assigning a negative `currentTime` throws.
 *   - An element that has not decoded anything reads `currentTime` as 0, so
 *     without the readiness test frame 0 of every clip looks like it is already
 *     there and the export draws an undecoded frame.
 */
export function planSeek(
    sourceTime: number,
    duration: number,
    currentTime: number,
    readyState: number,
): SeekPlan {
    let targetTime = Math.max(0, Number.isFinite(sourceTime) ? sourceTime : 0);

    if (Number.isFinite(duration)) {
        targetTime = Math.min(targetTime, Math.max(0, duration - SEEK_EPSILON_SEC));
    }

    // `HAVE_CURRENT_DATA`: the element has a frame for its current position.
    const decoded = readyState >= 2;
    const alreadyThere = Math.abs(currentTime - targetTime) < SEEK_EPSILON_SEC;

    return { targetTime, needsSeek: !(decoded && alreadyThere) };
}
