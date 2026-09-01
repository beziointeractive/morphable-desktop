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
    MARQUEE_START_THRESHOLD_PX,
    isMarqueeGesture,
    normalizeMarquee,
    rectsIntersect,
    selectMarqueeTargets,
    type MarqueeCandidate,
} from './marquee';

describe('normalizeMarquee', () => {
    it('spans two corners dragged down and to the right', () => {
        expect(normalizeMarquee({ x: 10, y: 20 }, { x: 40, y: 60 }))
            .toEqual({ x: 10, y: 20, width: 30, height: 40 });
    });

    it('gives a positive box when dragged up and to the left', () => {
        // The user drags in whichever direction suits them; everything
        // downstream assumes a positive width and height.
        expect(normalizeMarquee({ x: 40, y: 60 }, { x: 10, y: 20 }))
            .toEqual({ x: 10, y: 20, width: 30, height: 40 });
    });

    it('handles a drag that inverts on one axis only', () => {
        expect(normalizeMarquee({ x: 40, y: 20 }, { x: 10, y: 60 }))
            .toEqual({ x: 10, y: 20, width: 30, height: 40 });
    });

    it('collapses to a point when the pointer has not moved', () => {
        expect(normalizeMarquee({ x: 5, y: 5 }, { x: 5, y: 5 }))
            .toEqual({ x: 5, y: 5, width: 0, height: 0 });
    });
});

describe('rectsIntersect', () => {
    const box = { x: 100, y: 100, width: 100, height: 100 };

    it('finds an overlap', () => {
        expect(rectsIntersect(box, { x: 150, y: 150, width: 100, height: 100 })).toBe(true);
    });

    it('finds a box entirely inside another', () => {
        expect(rectsIntersect(box, { x: 120, y: 120, width: 10, height: 10 })).toBe(true);
        expect(rectsIntersect({ x: 120, y: 120, width: 10, height: 10 }, box)).toBe(true);
    });

    it('counts a shared edge as touching, which is what a marquee should pick up', () => {
        expect(rectsIntersect(box, { x: 200, y: 100, width: 50, height: 50 })).toBe(true);
    });

    it('rejects boxes that miss on either axis', () => {
        expect(rectsIntersect(box, { x: 201, y: 100, width: 50, height: 50 })).toBe(false);
        expect(rectsIntersect(box, { x: 100, y: 201, width: 50, height: 50 })).toBe(false);
        expect(rectsIntersect(box, { x: 40, y: 100, width: 50, height: 50 })).toBe(false);
    });

    it('lets a zero-area marquee still touch what is under it', () => {
        expect(rectsIntersect({ x: 150, y: 150, width: 0, height: 0 }, box)).toBe(true);
    });
});

describe('selectMarqueeTargets', () => {
    const candidates: MarqueeCandidate[] = [
        { id: 'a', bounds: { x: 0, y: 0, width: 50, height: 50 } },
        { id: 'b', bounds: { x: 100, y: 100, width: 50, height: 50 } },
        { id: 'c', bounds: { x: 400, y: 400, width: 50, height: 50 } },
    ];

    it('picks everything the box touches', () => {
        expect(selectMarqueeTargets(candidates, { x: 0, y: 0, width: 200, height: 200 }))
            .toEqual(['a', 'b']);
    });

    it('picks an object the box only clips a corner of', () => {
        expect(selectMarqueeTargets(candidates, { x: 45, y: 45, width: 60, height: 60 }))
            .toEqual(['a', 'b']);
    });

    it('picks nothing from empty canvas', () => {
        expect(selectMarqueeTargets(candidates, { x: 250, y: 250, width: 50, height: 50 }))
            .toEqual([]);
    });

    it('keeps the order it was given, so the primary selection is predictable', () => {
        expect(selectMarqueeTargets(candidates, { x: 0, y: 0, width: 1000, height: 1000 }))
            .toEqual(['a', 'b', 'c']);
    });
});

describe('isMarqueeGesture', () => {
    it('treats a press that barely moves as a click', () => {
        expect(isMarqueeGesture({ x: 0, y: 0 }, { x: 1, y: 1 }, 1)).toBe(false);
    });

    it('treats a real drag as a marquee', () => {
        expect(isMarqueeGesture({ x: 0, y: 0 }, { x: 40, y: 0 }, 1)).toBe(true);
    });

    it('measures in screen pixels, so the gesture feels the same at every zoom', () => {
        // Two canvas units is under the threshold at 1:1 but comfortably over
        // it at 20x, where the hand has moved 40 screen pixels.
        const start = { x: 0, y: 0 };
        const current = { x: 2, y: 0 };

        expect(isMarqueeGesture(start, current, 1)).toBe(false);
        expect(isMarqueeGesture(start, current, 20)).toBe(true);
    });

    it('needs more canvas travel when zoomed out', () => {
        expect(isMarqueeGesture({ x: 0, y: 0 }, { x: 10, y: 0 }, 0.1)).toBe(false);
        expect(isMarqueeGesture({ x: 0, y: 0 }, { x: 40, y: 0 }, 0.1)).toBe(true);
    });

    it('falls back to 1:1 for a nonsensical scale rather than locking the gesture out', () => {
        const travel = { x: MARQUEE_START_THRESHOLD_PX, y: 0 };
        expect(isMarqueeGesture({ x: 0, y: 0 }, travel, 0)).toBe(true);
        expect(isMarqueeGesture({ x: 0, y: 0 }, travel, NaN)).toBe(true);
    });
});
