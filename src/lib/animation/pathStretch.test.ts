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
import type { ShapePath } from '@/engine/Types';
import { applyPathStretch, IDENTITY_STRETCH, pathStretch } from './pathStretch';

function square(size: number, at = 0): ShapePath[] {
    return [{
        id: 'p',
        pathPoints: [
            { x: at, y: at },
            { x: at + size, y: at },
            { x: at + size, y: at + size },
            { x: at, y: at + size },
        ],
    }];
}

describe('pathStretch', () => {
    it('recovers the factor of a resize about the origin', () => {
        expect(pathStretch(square(10), square(30)))
            .toMatchObject({ scaleX: 3, scaleY: 3, offsetX: 0, offsetY: 0 });
    });

    it('recovers the offset when the resize held the far edge', () => {
        // Dragging the left handle: the right edge stays at 10, the left goes
        // from 0 to -10.
        const before = square(10);
        const after: ShapePath[] = [{
            id: 'p',
            pathPoints: [
                { x: -10, y: 0 },
                { x: 10, y: 0 },
                { x: 10, y: 10 },
                { x: -10, y: 10 },
            ],
        }];

        const stretch = pathStretch(before, after);
        expect(stretch.scaleX).toBeCloseTo(2, 10);
        expect(stretch.offsetX).toBeCloseTo(-10, 10);
        expect(stretch.scaleY).toBeCloseTo(1, 10);
    });

    it('treats a flat outline as unscaled rather than dividing by nothing', () => {
        // A straight line has no vertical span. Dividing by it would put an
        // Infinity into the document.
        const flat: ShapePath[] = [{ id: 'p', pathPoints: [{ x: 0, y: 5 }, { x: 10, y: 5 }] }];
        const wider: ShapePath[] = [{ id: 'p', pathPoints: [{ x: 0, y: 5 }, { x: 20, y: 5 }] }];

        const stretch = pathStretch(flat, wider);
        expect(stretch.scaleX).toBe(2);
        expect(stretch.scaleY).toBe(1);
        expect(Number.isFinite(stretch.offsetY)).toBe(true);
    });

    it('falls back to the identity when there is nothing to measure', () => {
        expect(pathStretch(undefined, square(10))).toEqual(IDENTITY_STRETCH);
        expect(pathStretch([{ id: 'p', pathPoints: [] }], square(10))).toEqual(IDENTITY_STRETCH);
    });
});

describe('applyPathStretch', () => {
    it('reproduces the resize when applied to the outline it was read from', () => {
        // The property the whole thing rests on: recovering the factor and
        // replaying it has to land on the outline the gesture produced.
        const before = square(10);
        const after = square(25, -5);

        const replayed = applyPathStretch(before, pathStretch(before, after));

        expect(replayed?.[0].pathPoints).toEqual(after[0].pathPoints);
    });

    it('carries a resize onto a different outline than it was read from', () => {
        // Which is the point: the gesture is measured on the animated frame and
        // applied to the authored shape, so the animation does not come with it.
        const stretch = pathStretch(square(10), square(20));

        const authored = applyPathStretch(square(4), stretch);

        expect(authored?.[0].pathPoints).toEqual(square(8)[0].pathPoints);
    });

    it('scales a tangent without translating it', () => {
        const withTangent: ShapePath[] = [{
            id: 'p',
            pathPoints: [
                { x: 0, y: 0, cp2: { x: 3, y: 4 } },
                { x: 10, y: 10 },
            ],
        }];

        const stretched = applyPathStretch(withTangent, {
            scaleX: 2, scaleY: 2, offsetX: 100, offsetY: 100,
        });

        expect(stretched?.[0].pathPoints[0]).toMatchObject({
            x: 100, y: 100, cp2: { x: 6, y: 8 },
        });
    });
});

describe('a gesture that was not a resize', () => {
    it('recovers the identity, so the authored outline commits unchanged', () => {
        // The repro this closes: a shape with a scale animation reaches the
        // sync manager with a node scale, which bakes the factor into a *fresh*
        // points array. Merely rotating the shape then trips the
        // `props.paths !== before.paths` test, and committing the frame wrote
        // the doubled outline in as the authored one — after which the
        // animation doubled it again and the shape rendered at four times.
        const baked = square(20);
        const bakedAgain = square(20);

        const stretch = pathStretch(baked, bakedAgain);
        const authored = square(10);

        expect(applyPathStretch(authored, stretch)?.[0].pathPoints)
            .toEqual(authored[0].pathPoints);
    });
});
