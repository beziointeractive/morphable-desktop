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
import { unitLocalProgress, unitWindow } from './textAnimTiming';

const STAGGERS = [0, 12.5, 30, 50, 75, 100];
const COUNTS = [1, 2, 3, 7, 20];

describe('unitWindow', () => {
    it('divides the span so the last unit ends exactly at its end', () => {
        // width + (n-1)*step must telescope to exactly 1, which is what makes the
        // animation's duration the total span. A formula that does not leaves the
        // last unit unfinished when the bar reaches its right edge.
        for (const count of COUNTS) {
            for (const stagger of STAGGERS) {
                const { width, step } = unitWindow(count, stagger);
                expect(width + (count - 1) * step).toBeCloseTo(1, 12);
            }
        }
    });

    it('keeps every window a positive width', () => {
        // A zero width is a division by zero in unitLocalProgress, and the NaN
        // reaches the transform and blanks the object rather than erroring.
        for (const count of COUNTS) {
            for (const stagger of STAGGERS) {
                expect(unitWindow(count, stagger).width).toBeGreaterThan(0);
                expect(unitWindow(count, stagger).width).toBeCloseTo(
                    Math.max(1 / count, unitWindow(count, stagger).width), 12,
                );
            }
        }
    });

    it('gives every unit the whole span at zero stagger', () => {
        expect(unitWindow(8, 0)).toEqual({ width: 1, step: 0 });
    });

    it('gives disjoint back-to-back windows at full stagger', () => {
        expect(unitWindow(4, 100)).toEqual({ width: 0.25, step: 0.25 });
    });
});

describe('unitLocalProgress', () => {
    it('moves every unit together at zero stagger', () => {
        for (let index = 0; index < 5; index += 1) {
            expect(unitLocalProgress(0.4, index, 5, 0, 'beginning')).toBeCloseTo(0.4, 12);
        }
    });

    it('finishes each unit before the next starts at full stagger', () => {
        // Unit k must be complete at (k+1)/n and unit k+1 untouched there.
        expect(unitLocalProgress(0.25, 0, 4, 100, 'beginning')).toBe(1);
        expect(unitLocalProgress(0.25, 1, 4, 100, 'beginning')).toBe(0);
    });

    it('lands the last unit exactly on the end of the span', () => {
        for (const count of COUNTS) {
            for (const stagger of STAGGERS) {
                expect(unitLocalProgress(1, count - 1, count, stagger, 'beginning')).toBe(1);
                expect(unitLocalProgress(1, 0, count, stagger, 'end')).toBe(1);
            }
        }
    });

    it('ignores stagger when there is only one unit', () => {
        // resolution 'all' collapses to a single unit, and it must not inherit a
        // window narrowed by a stagger the user cannot see the effect of.
        for (const stagger of STAGGERS) {
            expect(unitLocalProgress(0.3, 0, 1, stagger, 'beginning')).toBeCloseTo(0.3, 12);
        }
    });

    it('plays the last unit first when ordered from the end', () => {
        expect(unitLocalProgress(0.25, 3, 4, 100, 'end')).toBe(1);
        expect(unitLocalProgress(0.25, 0, 4, 100, 'end')).toBe(0);
    });

    it('clamps a unit outside the range rather than reading past the map', () => {
        expect(unitLocalProgress(1, 99, 4, 100, 'beginning')).toBe(1);
        expect(unitLocalProgress(0, -3, 4, 100, 'beginning')).toBe(0);
    });
});
