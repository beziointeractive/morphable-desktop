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
    HEALTHY_SEEK,
    MAX_CONSECUTIVE_SEEK_TIMEOUTS,
    planSeek,
    recordSeekOutcome,
    SEEK_EPSILON_SEC,
    shouldAwaitSeek,
    type SeekHealth,
    type SeekOutcome,
} from './seekHealth';

/** Replay a run of outcomes from a fresh source. */
const after = (...outcomes: SeekOutcome[]): SeekHealth =>
    outcomes.reduce(recordSeekOutcome, HEALTHY_SEEK);

describe('giving up on a video that stops answering', () => {
    it('waits on a source that has done nothing wrong', () => {
        expect(shouldAwaitSeek(HEALTHY_SEEK)).toBe(true);
    });

    it('gives up at once on a decode error', () => {
        // Conclusive on its own: the element has told us it cannot play this.
        expect(after('error').writtenOff).toBe(true);
    });

    it('tolerates a slow seek, and a second', () => {
        // A large clip on a cold cache takes a moment. Treating one timeout as
        // fatal froze that clip for the whole rest of the export.
        expect(after('timeout').writtenOff).toBe(false);
        expect(after('timeout', 'timeout').writtenOff).toBe(false);
    });

    it('gives up on the third in a row', () => {
        expect(after('timeout', 'timeout', 'timeout').writtenOff).toBe(true);
    });

    it('counts in a row, not altogether', () => {
        // The assertion this module exists for. Over a ten-minute render almost
        // any clip is slow three times; a cumulative count would write off
        // every one of them and draw them frozen for the rest of the file.
        expect(after('timeout', 'seeked', 'timeout', 'timeout').writtenOff).toBe(false);
    });

    it('starts counting again from zero after a seek lands', () => {
        expect(after('timeout', 'timeout', 'seeked').consecutiveTimeouts).toBe(0);
    });

    it('gives up on exactly the third, not the fourth', () => {
        const two = after(...Array<SeekOutcome>(MAX_CONSECUTIVE_SEEK_TIMEOUTS - 1).fill('timeout'));
        expect(two.writtenOff).toBe(false);
        expect(recordSeekOutcome(two, 'timeout').writtenOff).toBe(true);
    });

    it('does not take a source back once it has been given up on', () => {
        // A recovery path here would resume waiting on a dead element, and the
        // export's own report of which clips froze would gain a duplicate.
        const dead = after('error');

        expect(recordSeekOutcome(dead, 'seeked').writtenOff).toBe(true);
        expect(shouldAwaitSeek(recordSeekOutcome(dead, 'seeked'))).toBe(false);
    });
});

describe('where to move a video for one frame', () => {
    const READY = 2;

    it('stops just inside the last frame rather than on the end', () => {
        // Seeking past the end never resolves, so every frame past a clip's
        // last one would burn the timeout, and three of those write it off.
        const plan = planSeek(9, 5, 0, READY);

        expect(plan.targetTime).toBeLessThan(5);
        expect(plan.targetTime).toBeCloseTo(5 - SEEK_EPSILON_SEC, 10);
    });

    it('clamps a source time that runs behind the clip', () => {
        // Ordinary before a clip's in-point, and assigning a negative
        // `currentTime` throws — which the caller records as a decode error and
        // writes the clip off for.
        expect(planSeek(-0.4, 5, 0, READY).targetTime).toBe(0);
    });

    it('leaves the target alone while the duration is still unknown', () => {
        // `NaN` before metadata arrives, and `Math.min(t, NaN)` is `NaN`, which
        // throws on assignment — writing off precisely the clip that was only
        // slow to load.
        expect(planSeek(3, NaN, 0, READY).targetTime).toBe(3);
        expect(planSeek(3, Infinity, 0, READY).targetTime).toBe(3);
    });

    it('never produces a target that is not a number', () => {
        expect(planSeek(NaN, 5, 0, READY).targetTime).toBe(0);
    });

    it('skips the seek when the element already shows that frame', () => {
        expect(planSeek(3, 5, 3, READY).needsSeek).toBe(false);
    });

    it('seeks anyway when the element has decoded nothing', () => {
        // An unloaded element reads `currentTime` as 0, so without this frame 0
        // of every clip looks like it is already there and the export draws an
        // undecoded frame.
        expect(planSeek(0, 5, 0, 1).needsSeek).toBe(true);
        expect(planSeek(0, 5, 0, 0).needsSeek).toBe(true);
    });

    it('seeks when the element is showing a different frame', () => {
        expect(planSeek(3, 5, 1, READY).needsSeek).toBe(true);
    });

    it('leaves a clip parked on its own last frame alone', () => {
        // The end clamp and the tolerance are the same magnitude on purpose. If
        // they were not, a source sitting at its final frame would re-seek on
        // every remaining frame of the export.
        const duration = 5;
        const plan = planSeek(duration, duration, duration - SEEK_EPSILON_SEC, READY);

        expect(plan.needsSeek).toBe(false);
    });
});
