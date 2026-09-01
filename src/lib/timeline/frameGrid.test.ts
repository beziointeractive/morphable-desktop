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
import {
    frameAtTime,
    nextFrameTime,
    previousFrameTime,
    snapTimeToFrame,
    timeAtFrame,
} from './frameGrid';

/** Well past the end of anything these tests step towards. */
const NO_CEILING = Number.MAX_SAFE_INTEGER;

describe('timeAtFrame and frameAtTime', () => {
    it('samples frame n at n / fps seconds', () => {
        expect(timeAtFrame(0, 30)).toBe(0);
        expect(timeAtFrame(30, 30)).toBe(1000);
        expect(timeAtFrame(1, 25)).toBe(40);
    });

    it('reads back the frame a moment belongs to', () => {
        expect(frameAtTime(1234, 30)).toBe(37);
        expect(frameAtTime(1000, 25)).toBe(25);
        expect(frameAtTime(0, 30)).toBe(0);
    });

    it('reads back a boundary as the frame it is, not the one before', () => {
        // 33.333…ms is not representable, so a time this module produced comes
        // back a hair either side of the boundary it was built from. Without
        // the tolerance the answer here is 36.
        expect(frameAtTime(timeAtFrame(37, 30), 30)).toBe(37);
        for (let frame = 0; frame < 200; frame++) {
            expect(frameAtTime(timeAtFrame(frame, 30), 30)).toBe(frame);
        }
    });
});

describe('nextFrameTime', () => {
    it('lands on the frame ahead rather than a frame further on', () => {
        // Stepping used to add 1000/fps to wherever the playhead was, so from
        // 1234 at 30fps it went to 1267.33 and then 1300.67 — never onto a
        // boundary, and compounding for the rest of the session.
        expect(nextFrameTime(1234, 30, NO_CEILING)).toBeCloseTo(timeAtFrame(38, 30), 9);
    });

    it('takes the frame ahead even from past the middle of the one it is on', () => {
        // The half of the rule that rounding cannot stand in for: 1260ms is
        // four fifths of the way through frame 37, so the frame ahead is 38 and
        // the *nearest* frame is already 38. Rounding then steps to 39 and
        // skips one.
        expect(nextFrameTime(1260, 30, NO_CEILING)).toBeCloseTo(timeAtFrame(38, 30), 9);
    });

    it('moves exactly one frame from an aligned position', () => {
        let time = 0;
        for (let frame = 1; frame <= 60; frame++) {
            time = nextFrameTime(time, 30, NO_CEILING);
            expect(frameAtTime(time, 30)).toBe(frame);
        }
    });

    it('does not stall on a boundary it produced itself', () => {
        // The failure the tolerance exists for: ceil() of an already-aligned
        // position is the frame it is already on, so the key moved on every
        // second press.
        const first = nextFrameTime(0, 30, NO_CEILING);

        expect(nextFrameTime(first, 30, NO_CEILING)).toBeGreaterThan(first);
    });

    it('stops at the ceiling', () => {
        expect(nextFrameTime(990, 30, 1000)).toBe(1000);
        expect(nextFrameTime(1000, 30, 1000)).toBe(1000);
    });
});

describe('previousFrameTime', () => {
    it('lands on the frame the moment is inside', () => {
        // The first press back aligns the playhead onto the frame already on
        // screen; every press after that moves a whole frame.
        expect(previousFrameTime(1234, 30)).toBeCloseTo(timeAtFrame(37, 30), 9);
    });

    it('takes the frame it is on even from just inside it', () => {
        // The mirror of the forward case: 1240ms is a fifth of the way into
        // frame 37, so back is 37 while the nearest frame is also 37 — rounding
        // then steps to 36 and skips one.
        expect(previousFrameTime(1240, 30)).toBeCloseTo(timeAtFrame(37, 30), 9);
    });

    it('moves exactly one frame from an aligned position', () => {
        let time = timeAtFrame(60, 30);
        for (let frame = 59; frame >= 0; frame--) {
            time = previousFrameTime(time, 30);
            expect(frameAtTime(time, 30)).toBe(frame);
        }
    });

    it('does not go below the start', () => {
        expect(previousFrameTime(0, 30)).toBe(0);
        expect(previousFrameTime(10, 30)).toBe(0);
    });
});

describe('a step forward and back returns to the frame you were on', () => {
    it('holds at every rate the project allows', () => {
        for (const fps of [1, 24, 25, 30, 50, 59.94, 60, 120]) {
            const start = timeAtFrame(12, fps);
            const there = nextFrameTime(start, fps, NO_CEILING);

            expect(previousFrameTime(there, fps)).toBeCloseTo(start, 9);
        }
    });
});

describe('snapTimeToFrame', () => {
    it('takes the nearer boundary in either direction', () => {
        expect(snapTimeToFrame(1234, 30)).toBeCloseTo(timeAtFrame(37, 30), 9);
        expect(snapTimeToFrame(1250, 30)).toBeCloseTo(timeAtFrame(38, 30), 9);
    });

    it('leaves a position that is already on one', () => {
        expect(snapTimeToFrame(timeAtFrame(9, 25), 25)).toBeCloseTo(timeAtFrame(9, 25), 9);
    });

    it('never returns a negative moment', () => {
        expect(snapTimeToFrame(-500, 30)).toBe(0);
    });
});

describe('a rate that cannot define a grid', () => {
    it('leaves the moment alone rather than answering NaN', () => {
        // These run on every pointer move, so failing loud is the wrong shape
        // here — the export path is where a bad rate should stop the world.
        for (const fps of [0, -30, Number.NaN, Number.POSITIVE_INFINITY]) {
            expect(snapTimeToFrame(1234, fps)).toBe(1234);
            expect(nextFrameTime(1234, fps, NO_CEILING)).toBe(1234);
            expect(previousFrameTime(1234, fps)).toBe(1234);
        }
    });
});
