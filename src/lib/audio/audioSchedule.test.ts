/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { describe, it, expect } from 'vitest';
import { placeTrack, type TrackWindow } from './audioSchedule';

/** A clip that runs from the start of the timeline to the end. */
const whole = (over: Partial<TrackWindow> = {}): TrackWindow =>
    ({ delay: 0, stopAt: Infinity, ...over });

describe('a clip that begins inside the range', () => {
    it('waits its turn and plays from its own head', () => {
        // Exporting seconds 10-15 of a timeline; the clip starts at 12.
        expect(placeTrack(whole({ delay: 12 }), 10, 5))
            .toEqual({ when: 2, offset: 0, duration: 3 });
    });

    it('reads from the head of the file, not from partway in', () => {
        // Subtracting unconditionally gives a negative offset here, and
        // `start()` throws for one — killing the export at the mixing step for
        // every range export whose clips begin after the range does.
        expect(placeTrack(whole({ delay: 12 }), 10, 5)?.offset).toBe(0);
    });
});

describe('a clip already sounding when the range opens', () => {
    it('starts immediately', () => {
        expect(placeTrack(whole(), 10, 5)?.when).toBe(0);
    });

    it('is seeked forward by exactly what the range has missed', () => {
        // Lose this and an export of seconds 10-15 carries the song's *first*
        // five seconds: a video that looks right with the wrong music under it.
        expect(placeTrack(whole(), 10, 5)?.offset).toBe(10);
    });

    it('adds the head trim to the seek rather than replacing it', () => {
        // A trimmed clip that is already playing has to skip both. Replacing
        // rather than adding plays it from 10s instead of 13s — three seconds
        // out of step with the picture.
        expect(placeTrack(whole({ startOffset: 3 }), 10, 5)?.offset).toBe(13);
    });
});

describe('the invariants that hold across every placement', () => {
    const cases: [string, TrackWindow, number, number][] = [
        ['from the top', whole(), 0, 10],
        ['range opens mid-clip', whole(), 10, 5],
        ['clip opens mid-range', whole({ delay: 12 }), 10, 5],
        ['trimmed and mid-range', whole({ startOffset: 3 }), 10, 5],
        ['trimmed and later', whole({ delay: 12, startOffset: 3 }), 10, 5],
        ['stops early', whole({ stopAt: 12 }), 10, 5],
        ['starts and stops inside', { delay: 11, stopAt: 13 }, 10, 5],
    ];

    it.each(cases)('%s: waits or seeks, never both', (_name, track, start, duration) => {
        const placed = placeTrack(track, start, duration);

        // The two clamps are one question asked twice, and they were written
        // two different ways with nothing tying them together. A clip that has
        // to wait cannot also have missed anything.
        if (placed && placed.when > 0) {
            expect(placed.offset).toBe(track.startOffset ?? 0);
        }
    });

    it.each(cases)('%s: stays inside the range that is being rendered', (_name, track, start, duration) => {
        const placed = placeTrack(track, start, duration);
        if (!placed) return;

        // The offline context is sized to the export range. Web Audio discards
        // whatever is scheduled past its end without saying so, and the tail of
        // the soundtrack simply goes missing.
        expect(placed.when).toBeGreaterThanOrEqual(0);
        expect(placed.when + placed.duration).toBeLessThanOrEqual(duration + 1e-9);
    });

    it.each(cases)('%s: gives three real numbers', (_name, track, start, duration) => {
        const placed = placeTrack(track, start, duration);
        if (!placed) return;

        // `start()` throws on a negative offset and on a non-finite duration,
        // and that throw is the whole export.
        expect(Number.isFinite(placed.when)).toBe(true);
        expect(Number.isFinite(placed.offset)).toBe(true);
        expect(Number.isFinite(placed.duration)).toBe(true);
        expect(placed.offset).toBeGreaterThanOrEqual(0);
        expect(placed.duration).toBeGreaterThan(0);
    });
});

describe('where the clip stops', () => {
    it('is cut short by its own out point', () => {
        // Using the range end unconditionally keeps a trimmed clip sounding
        // over the shot that follows it.
        expect(placeTrack(whole({ stopAt: 12 }), 10, 5)?.duration).toBe(2);
    });

    it('runs to the end of the range when it has no out point', () => {
        // The caller substitutes `Infinity` for an untrimmed clip, and
        // `Infinity - Infinity` is NaN — which `start()` throws for, failing
        // the whole export over a clip nobody had trimmed.
        expect(placeTrack(whole(), 0, 5)?.duration).toBe(5);
    });
});

describe('a clip outside the range', () => {
    it('is not scheduled when it has already finished', () => {
        expect(placeTrack({ delay: 0, stopAt: 10 }, 10, 5)).toBeNull();
    });

    it('is not scheduled when it has not started yet', () => {
        expect(placeTrack(whole({ delay: 15 }), 10, 5)).toBeNull();
    });

    it('is not scheduled when it only touches the edge', () => {
        // A zero-length source node is a node that does nothing, warns about
        // nothing, and costs a decode.
        expect(placeTrack({ delay: 9, stopAt: 10 }, 10, 5)).toBeNull();
        expect(placeTrack({ delay: 15, stopAt: 20 }, 10, 5)).toBeNull();
    });
});
