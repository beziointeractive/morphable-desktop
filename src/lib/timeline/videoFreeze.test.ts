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
import { getFreezeIntervals, planPlaybackSegments, type FreezeAnimation } from './videoFreeze';

const freeze = (delayMs: number): FreezeAnimation => ({ delay: delayMs, type: 'videoFreeze' });
const unfreeze = (delayMs: number): FreezeAnimation => ({
    delay: delayMs,
    type: 'videoFreeze',
    to: { videoFreezeTime: -1 },
});

describe('getFreezeIntervals', () => {
    it('pairs each freeze with the unfreeze that follows it', () => {
        expect(getFreezeIntervals([freeze(1000), unfreeze(3000)], 10))
            .toEqual([{ start: 1, end: 3 }]);
    });

    it('runs an unterminated freeze to the end of the range', () => {
        expect(getFreezeIntervals([freeze(4000)], 10)).toEqual([{ start: 4, end: 10 }]);
    });

    it('ignores a second freeze while one is already running', () => {
        expect(getFreezeIntervals([freeze(1000), freeze(2000), unfreeze(3000)], 10))
            .toEqual([{ start: 1, end: 3 }]);
    });

    it('ignores an unfreeze with no freeze before it', () => {
        expect(getFreezeIntervals([unfreeze(1000), freeze(2000), unfreeze(4000)], 10))
            .toEqual([{ start: 2, end: 4 }]);
    });

    it('reads the animations in time order, not the order they were added', () => {
        expect(getFreezeIntervals([unfreeze(3000), freeze(1000)], 10))
            .toEqual([{ start: 1, end: 3 }]);
    });

    it('skips animations scheduled past the end of the range', () => {
        expect(getFreezeIntervals([freeze(20000), unfreeze(21000)], 10)).toEqual([]);
    });

    it('leaves out other animation types', () => {
        expect(getFreezeIntervals([{ delay: 1000, type: 'text' }], 10)).toEqual([]);
    });
});

describe('planPlaybackSegments', () => {
    it('plays straight through when nothing is frozen', () => {
        expect(planPlaybackSegments(0, 10, 0, []))
            .toEqual([{ when: 0, offset: 0, duration: 10 }]);
    });

    it('holds the source position across a freeze instead of running on', () => {
        // Frozen from 2s to 5s: the second stretch resumes at source second 2,
        // not 5, which is what keeps it level with the held picture.
        expect(planPlaybackSegments(0, 10, 0, [{ start: 2, end: 5 }])).toEqual([
            { when: 0, offset: 0, duration: 2 },
            { when: 5, offset: 2, duration: 5 },
        ]);
    });

    it('carries the start offset into the source position', () => {
        expect(planPlaybackSegments(0, 6, 30, [{ start: 2, end: 3 }])).toEqual([
            { when: 0, offset: 30, duration: 2 },
            { when: 3, offset: 32, duration: 3 },
        ]);
    });

    it('accumulates the hold across several freezes', () => {
        expect(planPlaybackSegments(0, 10, 0, [{ start: 1, end: 2 }, { start: 5, end: 7 }])).toEqual([
            { when: 0, offset: 0, duration: 1 },
            { when: 2, offset: 1, duration: 3 },
            { when: 7, offset: 4, duration: 3 },
        ]);
    });

    it('emits nothing when the whole window is frozen', () => {
        expect(planPlaybackSegments(2, 6, 0, [{ start: 0, end: 9 }])).toEqual([]);
    });

    it('clips a freeze that starts before the clip does', () => {
        expect(planPlaybackSegments(4, 10, 0, [{ start: 1, end: 6 }]))
            .toEqual([{ when: 6, offset: 0, duration: 4 }]);
    });

    it('treats overlapping freezes as one hold rather than rewinding', () => {
        expect(planPlaybackSegments(0, 10, 0, [{ start: 2, end: 6 }, { start: 3, end: 5 }])).toEqual([
            { when: 0, offset: 0, duration: 2 },
            { when: 6, offset: 2, duration: 4 },
        ]);
    });

    it('returns nothing for an empty or inverted window', () => {
        expect(planPlaybackSegments(5, 5, 0, [])).toEqual([]);
        expect(planPlaybackSegments(8, 3, 0, [])).toEqual([]);
    });

    it('keeps the total played time equal to the window minus the frozen time', () => {
        const segments = planPlaybackSegments(0, 12, 0, [{ start: 3, end: 4 }, { start: 8, end: 10 }]);
        const played = segments.reduce((sum, s) => sum + s.duration, 0);
        expect(played).toBe(12 - 1 - 2);
    });
});
