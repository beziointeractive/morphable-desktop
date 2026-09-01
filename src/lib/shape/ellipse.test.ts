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
import { getEllipseRadii, traceEllipse } from './ellipse';

describe('getEllipseRadii', () => {
    it('reads a plain circle from its legacy single size', () => {
        // Projects saved before circles became ellipses carry only `size`.
        expect(getEllipseRadii({ size: 80 })).toEqual({ radiusX: 40, radiusY: 40 });
    });

    it('prefers explicit width and height, which is what a resize writes', () => {
        expect(getEllipseRadii({ size: 80, width: 200, height: 60 }))
            .toEqual({ radiusX: 100, radiusY: 30 });
    });

    it('falls back per axis when only one dimension was written', () => {
        expect(getEllipseRadii({ size: 80, width: 200 })).toEqual({ radiusX: 100, radiusY: 40 });
        expect(getEllipseRadii({ size: 80, height: 20 })).toEqual({ radiusX: 40, radiusY: 10 });
    });

    it('has a usable default for an object carrying no size at all', () => {
        expect(getEllipseRadii({})).toEqual({ radiusX: 50, radiusY: 50 });
    });
});

describe('traceEllipse', () => {
    it('draws centred on the current origin, so the object transform positions it', () => {
        const ellipse = vi.fn();
        traceEllipse({ ellipse } as unknown as CanvasRenderingContext2D, { radiusX: 30, radiusY: 10 });

        expect(ellipse).toHaveBeenCalledWith(0, 0, 30, 10, 0, 0, Math.PI * 2);
    });

    it('takes the magnitude of a mirrored radius, which the path cannot express', () => {
        const ellipse = vi.fn();
        traceEllipse({ ellipse } as unknown as CanvasRenderingContext2D, { radiusX: -30, radiusY: -10 });

        expect(ellipse).toHaveBeenCalledWith(0, 0, 30, 10, 0, 0, Math.PI * 2);
    });
});
