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
import { formatHex, hexDigits, mixColors, parseColor, sameAlphaByte, withAlpha } from './colorFormat';

describe('parseColor', () => {
    it('reads the three and six digit hex forms', () => {
        expect(parseColor('#f80')).toEqual({ rgb: { r: 255, g: 136, b: 0 }, alpha: 1, hasAlpha: false });
        expect(parseColor('#ff8800')).toEqual({ rgb: { r: 255, g: 136, b: 0 }, alpha: 1, hasAlpha: false });
    });

    it('takes the alpha off the end of a four or eight digit hex', () => {
        expect(parseColor('#00000080')?.alpha).toBeCloseTo(128 / 255, 5);
        expect(parseColor('#0000')?.alpha).toBe(0);
        expect(parseColor('#000f')?.alpha).toBe(1);
    });

    it('does not need the hash', () => {
        expect(parseColor('ff8800')).toEqual(parseColor('#ff8800'));
    });

    it('reads rgb() and rgba(), including a percentage alpha', () => {
        expect(parseColor('rgb(1, 2, 3)')).toEqual({ rgb: { r: 1, g: 2, b: 3 }, alpha: 1, hasAlpha: false });
        expect(parseColor('rgba(1, 2, 3, 0.25)')).toEqual({ rgb: { r: 1, g: 2, b: 3 }, alpha: 0.25, hasAlpha: true });
        expect(parseColor('rgb(1 2 3 / 50%)')?.alpha).toBe(0.5);
    });

    it('refuses what it cannot read rather than guessing a colour', () => {
        expect(parseColor('')).toBeNull();
        expect(parseColor('   ')).toBeNull();
        expect(parseColor(undefined)).toBeNull();
        expect(parseColor('#ff')).toBeNull();
        expect(parseColor('#gggggg')).toBeNull();
        expect(parseColor('not a colour')).toBeNull();
    });

    it('is what a half-typed hex looks like, so the box can wait', () => {
        // The field writes through only once this stops being null.
        expect(parseColor('#')).toBeNull();
        expect(parseColor('#f')).toBeNull();
        expect(parseColor('#ff8')).not.toBeNull();
    });
});

describe('formatHex', () => {
    it('writes six digits when the colour is opaque', () => {
        expect(formatHex({ r: 255, g: 136, b: 0 })).toBe('#ff8800');
        expect(formatHex({ r: 255, g: 136, b: 0 }, 1)).toBe('#ff8800');
    });

    it('appends the alpha only when there is something to say', () => {
        expect(formatHex({ r: 0, g: 0, b: 0 }, 0.5)).toBe('#00000080');
        expect(formatHex({ r: 0, g: 0, b: 0 }, 0)).toBe('#00000000');
    });

    it('rounds and pads each channel', () => {
        expect(formatHex({ r: 0.4, g: 15.6, b: 255.7 })).toBe('#0010ff');
    });
});

describe('formatHex', () => {
    it('writes an opaque colour for an alpha that is not a number', () => {
        // An opacity read off a property that is absent divides to NaN, and the
        // digits "NaN" in the middle of a hex colour parse back as nothing.
        expect(formatHex({ r: 255, g: 0, b: 0 }, Number.NaN)).toBe('#ff0000');
        expect(formatHex({ r: 255, g: 0, b: 0 })).toBe('#ff0000');
    });
});

describe('withAlpha', () => {
    it('replaces whatever alpha a colour was written with', () => {
        expect(withAlpha('#ff880080', 1)).toBe('#ff8800');
        expect(parseColor(withAlpha('#ff8800', 0.5))?.alpha).toBeCloseTo(0.5, 2);
    });

    it('hands back an unreadable colour untouched', () => {
        expect(withAlpha('not a colour', 0.5)).toBe('not a colour');
    });
});

describe('mixColors', () => {
    it('returns each end exactly at that end', () => {
        // A finished text animation has to compose as the identity: a settled
        // unit is painted the object's own colour, not a rounding of it.
        expect(mixColors('#ff0000', '#0000ff', 0)).toBe('#ff0000');
        expect(mixColors('#ff0000', '#0000ff', 1)).toBe('#0000ff');
    });

    it('walks the channels evenly between the two', () => {
        expect(mixColors('#000000', '#ffffff', 0.5)).toBe('#808080');
    });

    it('mixes the alpha channel along with the colour', () => {
        const half = mixColors('#00000000', '#000000', 0.5);
        expect(parseColor(half)?.alpha).toBeCloseTo(0.5, 2);
    });

    it('holds still rather than inventing a colour when one end is unreadable', () => {
        expect(mixColors('#ff0000', 'not a colour', 0.5)).toBe('#ff0000');
        expect(mixColors('not a colour', '#0000ff', 0.5)).toBe('#0000ff');
    });

    it('clamps a fraction that runs past either end', () => {
        // An elasticity overshoot carries the mix past 1, and extrapolating a
        // colour only clips the channels that were already at an extreme.
        expect(mixColors('#ff0000', '#0000ff', 2)).toBe('#0000ff');
        expect(mixColors('#ff0000', '#0000ff', -1)).toBe('#ff0000');
    });
});

describe('parseColor — whether an alpha was written at all', () => {
    it('separates "no alpha given" from "alpha given as opaque"', () => {
        // B-65: both parse to alpha 1, and the colour field used the *value* to
        // decide whether to write opacity through. So on a 30% fill, typing a
        // fully-opaque eight-digit hex changed the colour and left the object
        // at 30% — the one thing that form unambiguously asks for.
        expect(parseColor('#ff8800')?.hasAlpha).toBe(false);
        expect(parseColor('#ff8800ff')?.hasAlpha).toBe(true);
        expect(parseColor('#f80')?.hasAlpha).toBe(false);
        expect(parseColor('#f80f')?.hasAlpha).toBe(true);
    });

    it('says so for a translucent value too, which always worked', () => {
        expect(parseColor('#ff880080')?.hasAlpha).toBe(true);
        expect(parseColor('rgba(1, 2, 3, 0.25)')?.hasAlpha).toBe(true);
        expect(parseColor('rgb(1 2 3 / 50%)')?.hasAlpha).toBe(true);
    });

    // A named colour resolves through a canvas, which this environment has not
    // got, so `parseNamedColor` cannot be exercised here. It needs no change
    // either way: it hands the canvas-normalised string back to `parseLiteral`,
    // which answers for it — `red` becomes `#ff0000` and a translucent named
    // form becomes `rgba(...)`.
});

describe('hexDigits', () => {
    it('names a colour by its six digits, without the hash', () => {
        expect(hexDigits('#ff0000')).toBe('ff0000');
        expect(hexDigits('rgb(255, 0, 0)')).toBe('ff0000');
        expect(hexDigits('#f00')).toBe('ff0000');
    });

    it('drops an alpha the label has no room for', () => {
        // The swatch beside it shows the transparency; the label is the colour.
        expect(hexDigits('#ff000080')).toBe('ff0000');
    });

    it('names nothing when there is no colour to name', () => {
        // The parser this replaced reached for a canvas, and a rejected
        // assignment leaves a fresh context at black — so it labelled an
        // unparseable colour 000000, confidently and wrongly.
        expect(hexDigits('not a colour')).toBe('');
        expect(hexDigits('')).toBe('');
        expect(hexDigits(undefined)).toBe('');
        expect(hexDigits(null)).toBe('');
    });
});

describe('sameAlphaByte', () => {
    it('calls a stored alpha and its own hex round trip the same alpha', () => {
        // A hex carries the alpha in one byte: 0.5 is written 80 (128) and read
        // back as 128/255, which is 0.50196. Comparing the two directly saw a
        // change that was only the round trip, so editing a colour and leaving
        // the transparency alone still wrote a new opacity and a new undo entry.
        expect(sameAlphaByte(0.5, 128 / 255)).toBe(true);
    });

    it('still sees a real change', () => {
        // The behaviour the commit path deliberately has: typing a fully opaque
        // eight-digit hex on a 30% fill does set the opacity to 1.
        expect(sameAlphaByte(0.3, 1)).toBe(false);
        expect(sameAlphaByte(0, 1)).toBe(false);
    });

    it('sees no change one step below the resolution a hex has', () => {
        // Two alphas that write the same byte are the same alpha here, because
        // the byte is what the value was written at.
        expect(sameAlphaByte(0.5, 0.501)).toBe(true);
        expect(sameAlphaByte(0.5, 0.51)).toBe(false);
    });

    it('treats an absent alpha as opaque, the way formatHex does', () => {
        expect(sameAlphaByte(undefined, 1)).toBe(true);
        expect(sameAlphaByte(undefined, 0.5)).toBe(false);
    });
});
