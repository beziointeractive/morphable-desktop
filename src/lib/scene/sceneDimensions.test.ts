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
import { MIN_SCENE_SECONDS, aspectDimensions, durationFromSeconds, sceneDimensions } from './sceneDimensions';
import { ASPECT_RATIOS, DEFAULT_STAGE_WIDTH, DEFAULT_STAGE_HEIGHT } from '../core/constants';
import type { SceneMeta } from '@/engine/Types';

const DEFAULT_STAGE = { width: DEFAULT_STAGE_WIDTH, height: DEFAULT_STAGE_HEIGHT };

describe('aspectDimensions', () => {
    it('returns the stage a known preset names', () => {
        for (const [name, dimensions] of Object.entries(ASPECT_RATIOS)) {
            expect(aspectDimensions(name)).toEqual(dimensions);
        }
    });

    it('falls back for a preset this build does not know', () => {
        // The validator accepts an unrecognised canvas size on the stated
        // grounds that this falls back rather than producing a NaN-sized stage.
        expect(aspectDimensions('preset_from_a_later_release')).toEqual(DEFAULT_STAGE);
    });

    it('falls back for a name that names an inherited member', () => {
        // `ASPECT_RATIOS['toString']` is a function, and a function has no
        // width — so the export sized its render from `undefined` and every
        // frame came out NaN wide.
        for (const name of ['toString', 'valueOf', 'constructor']) {
            expect(aspectDimensions(name)).toEqual(DEFAULT_STAGE);
        }
    });

    it('falls back when nothing is named at all', () => {
        expect(aspectDimensions(undefined)).toEqual(DEFAULT_STAGE);
    });
});

describe('sceneDimensions', () => {
    const scene = (aspectRatio: string) => ({ aspectRatio } as unknown as SceneMeta);

    it('reads the scene own canvas size', () => {
        const [name, dimensions] = Object.entries(ASPECT_RATIOS)[0];
        expect(sceneDimensions(scene(name))).toEqual(dimensions);
    });

    it('falls back with no scene at all', () => {
        // The viewport renders in the moment between a runtime being created
        // and the store mirroring it.
        expect(sceneDimensions(null)).toEqual(DEFAULT_STAGE);
        expect(sceneDimensions(undefined)).toEqual(DEFAULT_STAGE);
    });

    it('falls back for a scene naming an inherited member', () => {
        expect(sceneDimensions(scene('toString'))).toEqual(DEFAULT_STAGE);
    });
});

describe('durationFromSeconds', () => {
    it('reads a fractional number of seconds', () => {
        // parseInt of '0.5' is 0, which fell through the old ten-second
        // fallback and made half a second into ten seconds.
        expect(durationFromSeconds('0.5')).toBe(500);
        expect(durationFromSeconds('2.25')).toBe(2250);
    });

    it('reads a whole number of seconds', () => {
        expect(durationFromSeconds('7')).toBe(7000);
    });

    it('falls to the floor rather than to ten seconds when the box is empty', () => {
        // Anything parsing to zero took the same wrong branch, so the field
        // could not be cleared without the project quietly becoming ten
        // seconds long.
        expect(durationFromSeconds('')).toBe(MIN_SCENE_SECONDS * 1000);
        expect(durationFromSeconds('abc')).toBe(MIN_SCENE_SECONDS * 1000);
        expect(durationFromSeconds('0')).toBe(MIN_SCENE_SECONDS * 1000);
    });

    it('refuses a negative length', () => {
        expect(durationFromSeconds('-5')).toBe(MIN_SCENE_SECONDS * 1000);
    });
});
