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
import { CUSTOM_RESOLUTION_ID, matchResolution, resolutionOptions } from './exportResolutions';

const LANDSCAPE = { width: 1920, height: 1080 };
const PORTRAIT = { width: 1080, height: 1920 };

describe('resolutionOptions', () => {
    it('scales both edges of the canvas it is given', () => {
        const portrait = resolutionOptions(PORTRAIT);
        expect(portrait.find(o => o.id === '4k')).toMatchObject({ width: 2160, height: 3840 });
        expect(portrait.find(o => o.id === '720p')).toMatchObject({ width: 720, height: 1280 });
    });

    it('names a size by its short edge, whichever way round the canvas is', () => {
        // The labels were fixed strings written for 16:9, so a vertical project
        // offered "4K (2160p)" for an export 3840 pixels tall.
        const label = (base: { width: number; height: number }, id: string) =>
            resolutionOptions(base).find(o => o.id === id)?.label;

        expect(label(PORTRAIT, '4k')).toBe('4K (2160p)');
        expect(label(LANDSCAPE, '4k')).toBe('4K (2160p)');
        expect(label(PORTRAIT, '1080p')).toBe('1080p');
        expect(label(LANDSCAPE, '1080p')).toBe('1080p');
    });
});

describe('matchResolution', () => {
    const options = resolutionOptions(LANDSCAPE);

    it('identifies a size that is one of the presets', () => {
        expect(matchResolution(options, 1280, 720)).toBe('720p');
    });

    it('reports a size that is no preset as custom rather than as 1080p', () => {
        // It used to fall back to the 1080p entry, so a custom size displayed
        // "1080p (Full HD)" — and selecting that entry to correct it did
        // nothing, because the control already believed it was selected.
        expect(matchResolution(options, 1600, 900)).toBe(CUSTOM_RESOLUTION_ID);
        expect(matchResolution(options, 1920, 1081)).toBe(CUSTOM_RESOLUTION_ID);
    });
});
