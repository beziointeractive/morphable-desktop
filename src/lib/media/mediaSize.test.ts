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
import { resolveReplacementSize } from './mediaSize';

describe('resolveReplacementSize', () => {
    it('keeps the footprint the user gave the object', () => {
        // The whole point: swapping a thumbnail for a 4K photograph must not
        // resize the object to 3840x2160.
        expect(resolveReplacementSize({ width: 400, height: 225 }, { width: 3840, height: 2160 }))
            .toEqual({ width: 400, height: 225 });
    });

    it('fits a portrait replacement inside a landscape box without stretching it', () => {
        const size = resolveReplacementSize({ width: 400, height: 200 }, { width: 1000, height: 2000 });

        expect(size).toEqual({ width: 100, height: 200 });
        expect(size.width / size.height).toBeCloseTo(0.5, 6);
    });

    it('fits a landscape replacement inside a portrait box', () => {
        expect(resolveReplacementSize({ width: 200, height: 400 }, { width: 2000, height: 1000 }))
            .toEqual({ width: 200, height: 100 });
    });

    it('scales a small file up to the box it is replacing something in', () => {
        expect(resolveReplacementSize({ width: 800, height: 800 }, { width: 100, height: 50 }))
            .toEqual({ width: 800, height: 400 });
    });

    it('preserves the incoming aspect ratio whatever the previous box was', () => {
        const size = resolveReplacementSize({ width: 640, height: 480 }, { width: 1920, height: 1080 });
        expect(size.width / size.height).toBeCloseTo(1920 / 1080, 6);
    });

    it('never grows beyond the previous box on either axis', () => {
        const previous = { width: 300, height: 300 };
        const size = resolveReplacementSize(previous, { width: 1920, height: 1080 });

        expect(size.width).toBeLessThanOrEqual(previous.width);
        expect(size.height).toBeLessThanOrEqual(previous.height);
    });

    it('takes the incoming size when the object has none of its own', () => {
        // A freshly placed asset has nothing to preserve.
        expect(resolveReplacementSize(undefined, { width: 1280, height: 720 }))
            .toEqual({ width: 1280, height: 720 });
        expect(resolveReplacementSize({}, { width: 1280, height: 720 }))
            .toEqual({ width: 1280, height: 720 });
    });

    it('derives the missing axis from the incoming aspect ratio', () => {
        expect(resolveReplacementSize({ width: 400 }, { width: 1000, height: 500 }))
            .toEqual({ width: 400, height: 200 });
        expect(resolveReplacementSize({ height: 400 }, { width: 1000, height: 500 }))
            .toEqual({ width: 800, height: 400 });
    });

    it('leaves the object alone when the new file reports no dimensions', () => {
        // Some containers expose no video track metadata; collapsing the object
        // to a default would be worse than keeping it where it was.
        expect(resolveReplacementSize({ width: 320, height: 240 }, {}))
            .toEqual({ width: 320, height: 240 });
        expect(resolveReplacementSize({ width: 320, height: 240 }, { width: 0, height: 0 }))
            .toEqual({ width: 320, height: 240 });
    });

    it('rejects non-finite dimensions from either side', () => {
        expect(resolveReplacementSize({ width: NaN, height: 240 }, { width: 100, height: 100 }))
            .toEqual({ width: 240, height: 240 });
        expect(resolveReplacementSize({ width: 320, height: 240 }, { width: Infinity, height: 100 }))
            .toEqual({ width: 320, height: 240 });
    });

    it('always returns whole, positive pixels', () => {
        const size = resolveReplacementSize({ width: 101, height: 101 }, { width: 3, height: 7 });

        expect(Number.isInteger(size.width)).toBe(true);
        expect(Number.isInteger(size.height)).toBe(true);
        expect(size.width).toBeGreaterThan(0);
        expect(size.height).toBeGreaterThan(0);
    });
});
