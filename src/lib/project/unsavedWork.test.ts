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
import { UNSAVED_WORK_CHOICES, unsavedWorkMessage } from './unsavedWork';

describe('unsavedWorkMessage', () => {
    it('names the project by its file name, not its path', () => {
        // The close prompt split on '/' alone, so a project on Windows was
        // named by the whole path it lives at.
        expect(unsavedWorkMessage('C:\Users\me\Work\Hero.mrp', 'closing'))
            .toContain('Hero.mrp has changes');
        expect(unsavedWorkMessage('/home/me/work/Hero.mrp', 'closing'))
            .toContain('Hero.mrp has changes');
    });

    it('stands in for a project that has never been saved', () => {
        expect(unsavedWorkMessage(null, 'closing')).toContain('This project has changes');
    });

    it('says what is about to happen', () => {
        expect(unsavedWorkMessage(null, 'closing')).toContain('Closing now loses them.');
        expect(unsavedWorkMessage(null, 'opening'))
            .toContain('Opening another project now loses them.');
    });

    it('asks the same question either way', () => {
        const closing = unsavedWorkMessage('/a/Hero.mrp', 'closing');
        const opening = unsavedWorkMessage('/a/Hero.mrp', 'opening');

        expect(closing.split(String.fromCharCode(10))[0])
            .toBe(opening.split(String.fromCharCode(10))[0]);
    });
});

describe('UNSAVED_WORK_CHOICES', () => {
    it('offers a way to keep the work as well as ways to lose it', () => {
        // Three answers rather than two: the user did mean to do it, and what
        // they need is a way to keep their work while doing it.
        expect(UNSAVED_WORK_CHOICES.map(choice => choice.id)).toEqual(['cancel', 'discard', 'save']);
    });
});
