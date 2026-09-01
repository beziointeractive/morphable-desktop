/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { describe, expect, it } from 'vitest';

import {
    advanceScrub,
    COARSE_MULTIPLIER,
    FINE_MULTIPLIER,
    readNumber,
    scrubBounds,
    scrubMultiplier,
    stepDecimals,
} from './numberScrub';

const PIXELS_PER_STEP = 2;

describe('readNumber', () => {
    it('takes a numeric attribute as it stands', () => {
        expect(readNumber(12.5, 0)).toBe(12.5);
    });

    it('parses the strings the DOM hands back for min, max and step', () => {
        expect(readNumber('0.1', 0)).toBe(0.1);
        expect(readNumber('-360', 0)).toBe(-360);
    });

    it('falls back for a blank box, which is how a mixed selection renders', () => {
        expect(readNumber('', 0)).toBe(0);
        expect(readNumber(undefined, 7)).toBe(7);
        expect(readNumber('any', 1)).toBe(1);
    });
});

describe('stepDecimals', () => {
    it('gives a whole step no decimals', () => {
        expect(stepDecimals(1)).toBe(0);
        expect(stepDecimals(10)).toBe(0);
    });

    it('matches the decimals the step is written to', () => {
        expect(stepDecimals(0.1)).toBe(1);
        expect(stepDecimals(0.01)).toBe(2);
    });

    it('caps a step that arrived as a float artefact', () => {
        expect(stepDecimals(0.1 * 0.1 * 0.1)).toBe(6);
    });
});

describe('scrubBounds', () => {
    it('leaves a box without min or max unbounded', () => {
        expect(scrubBounds({})).toEqual({ min: -Infinity, max: Infinity, step: 1 });
    });

    it('reads the attributes an input carries as strings', () => {
        expect(scrubBounds({ min: '0', max: '1', step: '0.01' }))
            .toEqual({ min: 0, max: 1, step: 0.01 });
    });

    it('refuses a step that would freeze the drag or run it backwards', () => {
        expect(scrubBounds({ step: 0 }).step).toBe(1);
        expect(scrubBounds({ step: -5 }).step).toBe(5);
    });
});

describe('scrubMultiplier', () => {
    it('moves a step at a time unmodified', () => {
        expect(scrubMultiplier({})).toBe(1);
    });

    it('coarsens under Shift and refines under Alt', () => {
        expect(scrubMultiplier({ shiftKey: true })).toBe(COARSE_MULTIPLIER);
        expect(scrubMultiplier({ altKey: true })).toBe(FINE_MULTIPLIER);
    });

    it('lets Shift win when both are held, so the drag never stalls unexpectedly', () => {
        expect(scrubMultiplier({ shiftKey: true, altKey: true })).toBe(COARSE_MULTIPLIER);
    });
});

describe('advanceScrub', () => {
    const unbounded = { min: -Infinity, max: Infinity, step: 1 };

    it('raises the value dragging right and lowers it dragging left', () => {
        expect(advanceScrub(10, 20, PIXELS_PER_STEP, 1, unbounded).value).toBe(20);
        expect(advanceScrub(10, -20, PIXELS_PER_STEP, 1, unbounded).value).toBe(0);
    });

    it('rounds the shown value to the step while carrying the remainder', () => {
        const position = advanceScrub(10, 1, PIXELS_PER_STEP, 1, unbounded);
        expect(position.value).toBe(11);
        expect(position.raw).toBe(10.5);
    });

    it('keeps a sub-pixel-per-move drag advancing instead of stalling', () => {
        // Ten one-pixel moves against a step of 1 at ten pixels per step.
        // Feeding back the shown value instead of the carried one would round
        // every move back to the start and the drag would never move at all.
        let position = { raw: 0, value: 0 };
        for (let move = 0; move < 10; move++) {
            position = advanceScrub(position.raw, 1, 10, 1, unbounded);
        }
        expect(position.value).toBe(1);
    });

    it('scales the travel by the modifier multiplier', () => {
        expect(advanceScrub(0, 10, PIXELS_PER_STEP, COARSE_MULTIPLIER, unbounded).value).toBe(50);
        expect(advanceScrub(0, 10, PIXELS_PER_STEP, FINE_MULTIPLIER, unbounded).value).toBe(0.5);
    });

    it('holds a fractional step to the decimals it is written to', () => {
        const bounds = { min: -Infinity, max: Infinity, step: 0.1 };
        expect(advanceScrub(0.2, 2, PIXELS_PER_STEP, 1, bounds).value).toBe(0.3);
    });

    it('gives fine mode a decimal below the step, so Alt actually moves something', () => {
        const bounds = { min: -Infinity, max: Infinity, step: 0.1 };
        expect(advanceScrub(0, 2, PIXELS_PER_STEP, FINE_MULTIPLIER, bounds).value).toBe(0.01);
    });

    it('clamps to the range the input declares', () => {
        const bounds = { min: 0, max: 1, step: 0.01 };
        expect(advanceScrub(0.99, 100, PIXELS_PER_STEP, 1, bounds).value).toBe(1);
        expect(advanceScrub(0.01, -100, PIXELS_PER_STEP, 1, bounds).value).toBe(0);
    });

    it('clamps the carried value too, so reversing off a bound responds at once', () => {
        const bounds = { min: 0, max: 100, step: 1 };
        // Overshooting the maximum by a long way and then easing back should
        // move the value immediately, not first unwind the banked overshoot.
        const overshot = advanceScrub(100, 1000, PIXELS_PER_STEP, 1, bounds);
        expect(overshot.raw).toBe(100);
        expect(advanceScrub(overshot.raw, -10, PIXELS_PER_STEP, 1, bounds).value).toBe(95);
    });
});
