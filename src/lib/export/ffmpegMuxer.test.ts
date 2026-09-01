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
import { AUDIO_PREFIX, INTERMEDIATE_PREFIX, isStaleIntermediate } from './ffmpegMuxer';

const PREFIXES = [INTERMEDIATE_PREFIX, AUDIO_PREFIX];

/** A moment far enough in that ages either side of the threshold are positive. */
const NOW = 1_800_000_000_000;
const HOUR_MS = 60 * 60 * 1000;

const named = (prefix: string, createdAt: number, extension: string) =>
    `${prefix}${createdAt}.${extension}`;

describe('isStaleIntermediate', () => {
    it('removes a leftover older than the threshold', () => {
        const name = named(INTERMEDIATE_PREFIX, NOW - 24 * HOUR_MS, 'mp4');

        expect(isStaleIntermediate(name, PREFIXES, NOW)).toBe(true);
    });

    it('leaves a leftover something may still be writing', () => {
        // The reason this rule exists: a second copy of the application sweeps
        // as its export starts, and the first one's encode is still running.
        const name = named(INTERMEDIATE_PREFIX, NOW - HOUR_MS, 'mp4');

        expect(isStaleIntermediate(name, PREFIXES, NOW)).toBe(false);
    });

    it('leaves one written this instant', () => {
        expect(isStaleIntermediate(named(AUDIO_PREFIX, NOW, 'wav'), PREFIXES, NOW)).toBe(false);
    });

    it('covers the soundtrack as well as the video', () => {
        const name = named(AUDIO_PREFIX, NOW - 24 * HOUR_MS, 'wav');

        expect(isStaleIntermediate(name, PREFIXES, NOW)).toBe(true);
    });

    it('leaves a file that is not a leftover of ours', () => {
        expect(isStaleIntermediate('settings.json', PREFIXES, NOW)).toBe(false);
        expect(isStaleIntermediate('My Project.mrp', PREFIXES, NOW)).toBe(false);
        expect(isStaleIntermediate(undefined, PREFIXES, NOW)).toBe(false);
    });

    it('removes one whose name carries no timestamp', () => {
        // An older build did not write one, so it is older than any threshold
        // this build could set.
        expect(isStaleIntermediate(`${INTERMEDIATE_PREFIX}old.mp4`, PREFIXES, NOW)).toBe(true);
    });
});
