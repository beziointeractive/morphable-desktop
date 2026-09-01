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
import { copyCandidatePath } from './projectFile';

describe('copyCandidatePath', () => {
    it('names the first copy without a number', () => {
        expect(copyCandidatePath('C:\\Users\\me\\groups.mrp', 1))
            .toBe('C:\\Users\\me\\groups copy.mrp');
    });

    it('numbers every copy after the first', () => {
        expect(copyCandidatePath('C:\\Users\\me\\groups.mrp', 2))
            .toBe('C:\\Users\\me\\groups copy 2.mrp');
        expect(copyCandidatePath('C:\\Users\\me\\groups.mrp', 7))
            .toBe('C:\\Users\\me\\groups copy 7.mrp');
    });

    it('keeps copies a flat series rather than nesting them', () => {
        // Duplicating a duplicate offers the next name beside the original,
        // not `groups copy copy`.
        expect(copyCandidatePath('C:\\Users\\me\\groups copy.mrp', 2))
            .toBe('C:\\Users\\me\\groups copy 2.mrp');
        expect(copyCandidatePath('C:\\Users\\me\\groups copy 2.mrp', 3))
            .toBe('C:\\Users\\me\\groups copy 3.mrp');
    });

    it('leaves a name that merely contains the word alone', () => {
        expect(copyCandidatePath('/home/me/copy of groups.mrp', 1))
            .toBe('/home/me/copy of groups copy.mrp');
        expect(copyCandidatePath('/home/me/hardcopy.mrp', 1))
            .toBe('/home/me/hardcopy copy.mrp');
    });

    it('keeps the separator the source path used', () => {
        expect(copyCandidatePath('/home/me/groups.mrp', 1))
            .toBe('/home/me/groups copy.mrp');
        expect(copyCandidatePath('C:\\Users\\me\\groups.mrp', 1))
            .toBe('C:\\Users\\me\\groups copy.mrp');
    });

    it('splits at the last dot, so a name carrying dots keeps them', () => {
        expect(copyCandidatePath('/home/me/v1.2 final.mrp', 1))
            .toBe('/home/me/v1.2 final copy.mrp');
    });

    it('gives the project extension to a source that has none', () => {
        expect(copyCandidatePath('/home/me/groups', 1))
            .toBe('/home/me/groups copy.mrp');
    });

    it('treats a leading dot as the whole name rather than an empty stem', () => {
        expect(copyCandidatePath('/home/me/.groups', 1))
            .toBe('/home/me/.groups copy.mrp');
    });

    it('handles a bare file name with no directory', () => {
        expect(copyCandidatePath('groups.mrp', 1)).toBe('groups copy.mrp');
    });
});
