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
import { fitViewBox } from './svgViewBox';

describe('fitViewBox', () => {
    it('letterboxes a square into a wide box by default', () => {
        // B-72: `preserveAspectRatio` was parsed nowhere and the scales were
        // taken independently, so a square viewBox asked to fill a wide box
        // came out stretched. A browser scales uniformly and centres.
        const fit = fitViewBox(100, 100, 400, 200, null);

        expect(fit.scaleX).toBe(2);
        expect(fit.scaleY).toBe(2);
        expect(fit.offsetX).toBe(100);
        expect(fit.offsetY).toBe(0);
    });

    it('pillarboxes a wide viewBox into a square box', () => {
        const fit = fitViewBox(200, 100, 200, 200, null);

        expect(fit.scaleX).toBe(1);
        expect(fit.offsetX).toBe(0);
        expect(fit.offsetY).toBe(50);
    });

    it('distorts only when the file asks for none', () => {
        const fit = fitViewBox(100, 100, 400, 200, 'none');

        expect(fit.scaleX).toBe(4);
        expect(fit.scaleY).toBe(2);
        expect(fit.offsetX).toBe(0);
        expect(fit.offsetY).toBe(0);
    });

    it('honours the alignment keyword', () => {
        expect(fitViewBox(100, 100, 400, 200, 'xMinYMin').offsetX).toBe(0);
        expect(fitViewBox(100, 100, 400, 200, 'xMaxYMax').offsetX).toBe(200);
        expect(fitViewBox(200, 100, 200, 200, 'xMidYMax').offsetY).toBe(100);
    });

    it('covers the box when asked to slice', () => {
        // `slice` takes the larger factor, so the artwork fills the box and
        // overflows on the short axis instead of leaving bars.
        const fit = fitViewBox(100, 100, 400, 200, 'xMidYMid slice');

        expect(fit.scaleX).toBe(4);
        expect(fit.scaleY).toBe(4);
        expect(fit.offsetY).toBe(-100);
    });

    it('ignores a leading defer, which means nothing outside an image', () => {
        expect(fitViewBox(100, 100, 400, 200, 'defer xMinYMin meet').offsetX).toBe(0);
    });

    it('falls back to the default rather than distorting on a keyword it cannot read', () => {
        const fit = fitViewBox(100, 100, 400, 200, 'sideways');

        expect(fit.scaleX).toBe(fit.scaleY);
        expect(fit.offsetX).toBe(100);
    });

    it('leaves a matching aspect exactly alone', () => {
        const fit = fitViewBox(100, 50, 200, 100, null);

        expect(fit).toEqual({ scaleX: 2, scaleY: 2, offsetX: 0, offsetY: 0 });
    });

    it('does not divide by a zero-sized viewBox', () => {
        const fit = fitViewBox(0, 0, 200, 100, null);

        expect(Number.isFinite(fit.scaleX)).toBe(true);
        expect(Number.isFinite(fit.scaleY)).toBe(true);
    });
});
