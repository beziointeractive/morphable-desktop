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
import { describeProperty, holdToDomain, unsetValue } from './propertyDescriptors';

/** The six the project decided on, and the numbers it decided. */
const DECIDED: [string, number, number][] = [
    ['scale', 0.1, 5],
    ['cornerRadius', 0, 100],
    ['skewX', -90, 90],
    ['skewY', -90, 90],
];

describe('the decided ranges', () => {
    it.each(DECIDED)('offers %s from %d to %d', (property, min, max) => {
        expect(describeProperty(property)?.soft).toEqual({ min, max });
    });

    it('steps stroke width by a half', () => {
        expect(describeProperty('strokeWidth')?.step).toBe(0.5);
    });

    it('shows an unset stroke width as 1 and an unset shadow blur as 5', () => {
        // Three surfaces disagreed: the staging form seeded both from `?? 0`
        // while the card and the Properties tab used 1 and 5, so the first
        // frame of a stroke animation staged on an object with no stroke was a
        // stroke of nothing.
        expect(describeProperty('strokeWidth')?.unset).toBe(1);
        expect(describeProperty('shadowBlur')?.unset).toBe(5);
    });
});

describe('the soft range is not a bound', () => {
    it('leaves a typed value past the slider alone', () => {
        // The decision this table exists to carry: the slider is the
        // comfortable range, not the legal one.
        expect(holdToDomain('scale', 500)).toBe(500);
        expect(holdToDomain('cornerRadius', 150)).toBe(150);
        expect(holdToDomain('skewX', 140)).toBe(140);
    });

    it('leaves a property it has never heard of alone', () => {
        expect(holdToDomain('somethingElse', 9_999)).toBe(9_999);
    });
});

describe('the hard domain is a bound', () => {
    it('holds every alpha to nought and one', () => {
        // Typing 500 into the opacity box stored an alpha of 5, and it was
        // invisible: any alpha at or above 1 renders and reads as fully opaque.
        for (const property of ['opacity', 'colorOpacity', 'shadowOpacity', 'strokeOpacity',
            'svgFillOpacity', 'svgStrokeOpacity', 'gradientColor1Opacity', 'gradientColor2Opacity']) {
            expect(holdToDomain(property, 5)).toBe(1);
            expect(holdToDomain(property, -2)).toBe(0);
            expect(holdToDomain(property, 0.4)).toBe(0.4);
        }
    });

    it('floors every measure that has no meaning below zero', () => {
        // Zero stays legal for all of these — a width of nought is a deliberate
        // resize, a stroke of nought is no stroke. It is the negative side that
        // is not a smaller value of the thing but a different thing.
        for (const property of ['cornerRadius', 'strokeWidth', 'shadowBlur', 'blur',
            'backdropBlur', 'radialRadius', 'width', 'height', 'fontSize', 'lineHeight',
            'mediaDelay', 'mediaStopAt', 'mediaStartOffset']) {
            expect(holdToDomain(property, -5)).toBe(0);
            expect(holdToDomain(property, 0)).toBe(0);
            // And no ceiling: past the slider is still the user's business.
            expect(holdToDomain(property, 9_999)).toBe(9_999);
        }
    });

    it('holds the two proportions to their own scale', () => {
        // Volume is stored nought-to-one; intensity is stored as the percentage
        // it is shown as. Reading either off the other's scale is how a typed
        // 100 becomes silence or a typed 1 becomes none.
        expect(holdToDomain('volume', 1.4)).toBe(1);
        expect(holdToDomain('volume', -0.2)).toBe(0);
        expect(holdToDomain('motionBlurIntensity', 150)).toBe(100);
        expect(holdToDomain('motionBlurIntensity', -1)).toBe(0);
    });

    it('is declared on nothing whose range is only a preference', () => {
        // A scale below zero mirrors the object, and rotation and skew wrap.
        // None of the three has a legal range, only a comfortable one.
        for (const property of ['scale', 'skewX', 'skewY']) {
            expect(describeProperty(property)?.hard).toBeUndefined();
        }
        expect(holdToDomain('scale', -2)).toBe(-2);
    });
});

describe('unsetValue', () => {
    it('answers from the table where there is an entry', () => {
        expect(unsetValue('shadowBlur', 0)).toBe(5);
        expect(unsetValue('scale', 99)).toBe(1);
    });

    it('answers with the caller fallback where there is not', () => {
        expect(unsetValue('somethingElse', 42)).toBe(42);
    });
});

describe('lookups are own-key only', () => {
    it('does not resolve a property named after an inherited member', () => {
        // A bag of properties is a bag of user-facing names, and a plain object
        // literal answers `toString` and `constructor` from the prototype — so
        // every `?? fallback` past such a lookup is skipped.
        expect(describeProperty('toString')).toBeUndefined();
        expect(describeProperty('constructor')).toBeUndefined();
        expect(holdToDomain('valueOf', 500)).toBe(500);
        expect(unsetValue('hasOwnProperty', 7)).toBe(7);
    });
});
