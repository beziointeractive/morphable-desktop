/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { describe, it, expect, vi } from 'vitest';
import { commitNumber, readNumericEntry } from './numericEntry';

describe('readNumericEntry', () => {
    it('reads a plain number', () => {
        expect(readNumericEntry('42')).toEqual({ kind: 'value', value: 42 });
        expect(readNumericEntry('-250')).toEqual({ kind: 'value', value: -250 });
        expect(readNumericEntry('0.5')).toEqual({ kind: 'value', value: 0.5 });
    });

    it('commits a deliberate zero as a zero', () => {
        // `parseFloat(text) || 0` gave the same answer for this and for a blank
        // box, so the store could not tell them apart and neither could undo.
        expect(readNumericEntry('0')).toEqual({ kind: 'value', value: 0 });
    });

    it('commits nothing for a blank box', () => {
        expect(readNumericEntry('').kind).toBe('pending');
        expect(readNumericEntry('   ').kind).toBe('pending');
    });

    it('commits nothing for a number that is not finished', () => {
        // The constraint the whole policy turns on: `<input type="number">`
        // hands onChange an empty string for anything not yet a valid number,
        // so these arrive exactly as a cleared box does. Committing anything
        // for a blank therefore moves the object while it is being typed at —
        // an object jumped to x=0 on the first keystroke of "-250".
        // Read strictly, so a value that trails off is not taken as the
        // number in front of it: parseFloat would call '1e' one and '12abc'
        // twelve, which the two percent boxes typed as text would have shown.
        for (const partial of ['-', '.', '1e', '1-', '+', '12abc', '1.2.3']) {
            expect(readNumericEntry(partial).kind).toBe('pending');
        }
    });

    it('refuses a value that is not finite', () => {
        // `Infinity` is the one the old idiom missed, because it is truthy:
        // `parseFloat('1e999') || 0` is Infinity, which reached props and was
        // written to the file as null.
        expect(readNumericEntry('1e999').kind).toBe('pending');
        expect(readNumericEntry('-1e999').kind).toBe('pending');
        expect(readNumericEntry('abc').kind).toBe('pending');
    });

    it('answers unset only where the field asked for it', () => {
        expect(readNumericEntry('', { onBlank: 'unset' }).kind).toBe('unset');
        expect(readNumericEntry('', { onBlank: 'keep' }).kind).toBe('pending');
        expect(readNumericEntry('12', { onBlank: 'unset' })).toEqual({ kind: 'value', value: 12 });
    });

    it('converts from what the box shows to what the document stores', () => {
        expect(readNumericEntry('50', { displayScale: 100 })).toEqual({ kind: 'value', value: 0.5 });
    });

    it('takes the scale from the descriptor when the property names one', () => {
        expect(readNumericEntry('50', { property: 'colorOpacity' }))
            .toEqual({ kind: 'value', value: 0.5 });
    });

    it('holds a described property to its hard domain and nothing else', () => {
        // The settled rule: a slider's range is comfort, a hard domain is
        // meaning. A scale past its slider is unusual; an alpha past 1 is not
        // a value.
        expect(readNumericEntry('500', { property: 'colorOpacity' }))
            .toEqual({ kind: 'value', value: 1 });
        expect(readNumericEntry('500', { property: 'scale' }))
            .toEqual({ kind: 'value', value: 500 });
    });
});

describe('commitNumber', () => {
    it('applies a value', () => {
        const apply = vi.fn();

        commitNumber('7', apply);

        expect(apply).toHaveBeenCalledWith(7);
    });

    it('applies nothing while the box is blank or half-typed', () => {
        const apply = vi.fn();

        commitNumber('', apply);
        commitNumber('-', apply);
        commitNumber('1e999', apply);

        expect(apply).not.toHaveBeenCalled();
    });

    it('applies nothing for an unset, which the caller has to handle itself', () => {
        // There is no one right thing to do with "no value", so the shape that
        // covers almost every site deliberately does not guess.
        const apply = vi.fn();

        commitNumber('', apply, { onBlank: 'unset' });

        expect(apply).not.toHaveBeenCalled();
    });

    it('lets a negative through once it is a number', () => {
        const apply = vi.fn();

        commitNumber('-', apply);
        commitNumber('-2', apply);

        expect(apply).toHaveBeenCalledTimes(1);
        expect(apply).toHaveBeenCalledWith(-2);
    });
});
