/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

/** The timeline window one audio clip occupies, as the mixer reads it. */
export interface TrackWindow {
    /** Timeline second the clip begins. */
    readonly delay: number;
    /** Timeline second it stops. `Infinity` when it runs to the end. */
    readonly stopAt: number;
    /** Head trim into the source file. */
    readonly startOffset?: number;
}

/** Where one clip lands against the range being exported. */
export interface TrackPlacement {
    /** Second within the export at which it begins sounding. */
    readonly when: number;
    /** Second within the source file to begin reading from. */
    readonly offset: number;
    /** How long it sounds, in seconds. */
    readonly duration: number;
}

/**
 * Where a clip sits in an export that may begin partway through the timeline,
 * or `null` when it contributes nothing to that range.
 *
 * Three numbers, and each is wrong in its own silent way. A wrong `offset` is a
 * soundtrack taken from the wrong part of the song; a wrong `when` is one that
 * is early or late against the picture; a wrong `duration` is one that stops
 * short or runs over. None of them raises anything — they are found by playing
 * back a file that took minutes to render. And a negative `offset` or a
 * non-finite `duration` is worse in the other direction: `AudioBufferSourceNode.start`
 * throws for both, which kills the export at the mixing step.
 *
 * The two clamps below are the same question asked twice — *does the export
 * begin before or after this clip does* — and they were written two different
 * ways, in two places, with nothing tying them together. Answering it once is
 * most of the point of this function.
 */
export function placeTrack(
    track: TrackWindow,
    exportStartSec: number,
    exportDurationSec: number,
): TrackPlacement | null {
    const exportEndSec = exportStartSec + exportDurationSec;

    // Wholly outside the range, on either side. Redundant with the duration
    // check below, and kept because a clip that was never going to play must
    // not draw a warning from the caller about its start offset.
    if (track.stopAt <= exportStartSec) return null;
    if (track.delay >= exportEndSec) return null;

    const alreadyPlaying = exportStartSec > track.delay;

    // Where the clip begins sounding: at its own start, or immediately if the
    // range opened partway through it.
    const when = alreadyPlaying ? 0 : track.delay - exportStartSec;

    // Where to read from inside the file: past whatever the range has already
    // missed, and then past the user's head trim. The two add — a trimmed clip
    // that is already playing has to skip both.
    const missed = alreadyPlaying ? exportStartSec - track.delay : 0;
    const offset = missed + (track.startOffset || 0);

    const playEnd = Math.min(track.stopAt, exportEndSec);
    const duration = playEnd - Math.max(track.delay, exportStartSec);

    if (!(duration > 0)) return null;

    return { when, offset, duration };
}
