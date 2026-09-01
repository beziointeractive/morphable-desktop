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
import { ungroupWarning, type DissolvingGroup } from './ungroupWarning';

const group = (name: string, over: Partial<DissolvingGroup> = {}): DissolvingGroup =>
    ({ name, animated: false, unevenlyScaled: false, tilted: false, ...over });

describe('ungroupWarning', () => {
    it('says nothing about a plain group, which loses nothing', () => {
        // A static, evenly scaled group maps exactly onto its members. Warning
        // about the ordinary case is how a warning stops being read.
        expect(ungroupWarning([group('Logo')])).toBeNull();
    });

    it('says nothing when there is no group at all', () => {
        expect(ungroupWarning([])).toBeNull();
    });

    it('names the animated group and what happens to its members', () => {
        const warning = ungroupWarning([group('Logo', { animated: true })]);

        expect(warning).toContain('"Logo"');
        expect(warning).toContain('its own animation');
        expect(warning).toContain('keep the pose');
    });

    it('speaks of several animated groups together', () => {
        const warning = ungroupWarning([
            group('Logo', { animated: true }),
            group('Title', { animated: true }),
        ]);

        expect(warning).toContain('"Logo" and "Title"');
        expect(warning).toContain('their own animations');
    });

    it('joins three names with commas and a final and', () => {
        const warning = ungroupWarning([
            group('A', { animated: true }),
            group('B', { animated: true }),
            group('C', { animated: true }),
        ]);

        expect(warning).toContain('"A", "B" and "C"');
    });

    it('warns separately about an unevenly scaled group', () => {
        const warning = ungroupWarning([group('Banner', { unevenlyScaled: true })]);

        expect(warning).toContain('"Banner"');
        expect(warning).toContain('unevenly');
        expect(warning).not.toContain('animation');
    });

    it('says both things when one group is both', () => {
        const warning = ungroupWarning([group('Banner', { animated: true, unevenlyScaled: true })]);

        expect(warning).toContain('animation');
        expect(warning).toContain('unevenly');
    });

    it('leaves the untouched groups out of the sentence', () => {
        const warning = ungroupWarning([group('Plain'), group('Moving', { animated: true })]);

        expect(warning).toContain('"Moving"');
        expect(warning).not.toContain('"Plain"');
    });
});

describe('ungroupWarning for a group in 3D', () => {
    it('says the tilt is going, because no member can be given one', () => {
        const warning = ungroupWarning([group('Card', { tilted: true })]);
        expect(warning).toContain('"Card"');
        expect(warning).toContain('3D tilt');
        expect(warning).toContain('released flat');
    });

    it('still says nothing about a group that is merely flat', () => {
        expect(ungroupWarning([group('Card', { tilted: false })])).toBeNull();
    });

    it('names several tilted groups in one sentence', () => {
        const warning = ungroupWarning([
            group('Card', { tilted: true }),
            group('Panel', { tilted: true }),
        ]);
        expect(warning).toContain('"Card" and "Panel"');
        expect(warning).toContain('their 3D tilts');
    });

    it('says all of what a group loses at once', () => {
        const warning = ungroupWarning([
            group('Card', { tilted: true, animated: true, unevenlyScaled: true }),
        ]);
        expect(warning).toContain('own animation');
        expect(warning).toContain('3D tilt');
        expect(warning).toContain('stretched');
    });
});
