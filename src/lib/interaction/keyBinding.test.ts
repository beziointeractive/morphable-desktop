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
import { matchesBracket, matchesLetter } from './keyBinding';

describe('matchesLetter', () => {
    describe('on a US layout, where key and code agree', () => {
        it('matches the letter that was typed', () => {
            expect(matchesLetter({ key: 'z', code: 'KeyZ' }, 'z')).toBe(true);
        });

        it('does not match a different letter', () => {
            expect(matchesLetter({ key: 'z', code: 'KeyZ' }, 'y')).toBe(false);
        });

        it('reads a shifted letter as its lower case', () => {
            expect(matchesLetter({ key: 'S', code: 'KeyS' }, 's')).toBe(true);
        });
    });

    describe('on a QWERTZ layout, where Z and Y are swapped', () => {
        // The key printed Z sits where QWERTY's Y is.
        const printedZ = { key: 'z', code: 'KeyY' };

        it('matches Undo', () => {
            expect(matchesLetter(printedZ, 'z')).toBe(true);
        });

        it('does not also match Redo', () => {
            // It did, through the `code` half. Undo ran, Redo ran on the same
            // event, and Ctrl+Z was a no-op on every German keyboard.
            expect(matchesLetter(printedZ, 'y')).toBe(false);
        });
    });

    describe('on an AZERTY layout, where W sits under QWERTY Z', () => {
        const printedW = { key: 'w', code: 'KeyZ' };

        it('does not bind Undo to the W key', () => {
            // Ctrl+W is close-window everywhere else on the machine.
            expect(matchesLetter(printedW, 'z')).toBe(false);
        });

        it('still binds Undo to the key printed Z', () => {
            expect(matchesLetter({ key: 'z', code: 'KeyW' }, 'z')).toBe(true);
        });
    });

    describe('on a layout that produces no Latin letter', () => {
        // Nothing typed can equal 'z', so the physical key is all there is —
        // and it cannot collide, because no Latin binding matched either.
        it('falls back to the physical key position', () => {
            expect(matchesLetter({ key: 'я', code: 'KeyZ' }, 'z')).toBe(true);
        });

        it('still tells two positions apart', () => {
            expect(matchesLetter({ key: 'н', code: 'KeyY' }, 'z')).toBe(false);
        });

        it('treats a dead key that reports no character as positional', () => {
            expect(matchesLetter({ key: 'Dead', code: 'KeyS' }, 's')).toBe(true);
        });
    });
});

describe('matchesBracket', () => {
    it('matches the glyph a layout produced', () => {
        expect(matchesBracket({ key: ']', code: 'BracketRight' }, ']')).toBe(true);
    });

    it('tells the two brackets apart when both are printed', () => {
        // Reading the position as an alternative bound both restack directions
        // to whichever key produced the other glyph.
        expect(matchesBracket({ key: ']', code: 'BracketLeft' }, '[')).toBe(false);
    });

    it('falls back to position where the layout produced neither', () => {
        expect(matchesBracket({ key: 'è', code: 'BracketLeft' }, '[')).toBe(true);
    });
});
