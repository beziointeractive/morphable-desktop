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
import { interpolatePathPoints, interpolateShapePaths, normalizePointsLength } from './shape';
import type { ShapePath, ShapePoint } from '@/engine/Types';

const RADIUS = 80;
/** The handle length that makes four cubics into a circle, near enough. */
const KAPPA = RADIUS * 0.5522847;

/** A circle drawn the way `createDefaultShape` draws one: four anchors. */
const circle: ShapePoint[] = [
    { x: 0, y: -RADIUS, cp1: { x: KAPPA, y: 0 }, cp2: { x: -KAPPA, y: 0 } },
    { x: -RADIUS, y: 0, cp1: { x: 0, y: -KAPPA }, cp2: { x: 0, y: KAPPA } },
    { x: 0, y: RADIUS, cp1: { x: -KAPPA, y: 0 }, cp2: { x: KAPPA, y: 0 } },
    { x: RADIUS, y: 0, cp1: { x: 0, y: KAPPA }, cp2: { x: 0, y: -KAPPA } },
];

const square: ShapePoint[] = [
    { x: -10, y: -10 }, { x: 10, y: -10 }, { x: 10, y: 10 }, { x: -10, y: 10 },
];

const radiusOf = (point: ShapePoint) => Math.hypot(point.x, point.y);

/** Distance from each anchor to the next, round the ring. */
const ringGaps = (points: readonly ShapePoint[]): number[] =>
    points.map((point, i) => {
        const next = points[(i + 1) % points.length];
        return Math.hypot(next.x - point.x, next.y - point.y);
    });

describe('growing a path to meet another point count', () => {
    it('puts the new anchors on the curve, not on the chord between them', () => {
        // The headline defect. New anchors were placed by lerping between the
        // two they sat between, so a four-anchor circle grown to ten collapsed
        // onto the straight lines joining them — a circle morphing into a star
        // became a lumpy polygon the instant the animation started, and snapped
        // back to a circle the instant it was removed.
        const grown = normalizePointsLength(circle, 10, true);

        expect(grown).toHaveLength(10);
        for (const point of grown) {
            expect(radiusOf(point)).toBeCloseTo(RADIUS, 0);
        }
    });

    it('divides a closed ring evenly all the way round', () => {
        // The walk ran from the first anchor to the last, which is the open-path
        // reading, so the edge joining them back up got nothing: seven short
        // edges and one of full length. Morphed against a shape whose ring was
        // evenly divided, that skews the correspondence by a whole edge and one
        // corner sweeps across the shape while the others barely move.
        const gaps = ringGaps(normalizePointsLength(square, 8, true));

        expect(Math.max(...gaps) / Math.min(...gaps)).toBeLessThan(1.5);
    });

    it('keeps an open path spanning both of its ends', () => {
        const line: ShapePoint[] = [{ x: 0, y: 0 }, { x: 90, y: 0 }];

        const grown = normalizePointsLength(line, 4, false);

        expect(grown[0]).toMatchObject({ x: 0, y: 0 });
        expect(grown[3]).toMatchObject({ x: 90, y: 0 });
        expect(grown[1].x).toBeCloseTo(30, 6);
    });

    it('leaves a corner a corner', () => {
        // A zero handle is how this codebase spells "corner"; giving every new
        // anchor handles would turn a square's straight edges into curves.
        const grown = normalizePointsLength(square, 8, true);

        for (const point of grown) {
            expect(point.cp1).toBeUndefined();
            expect(point.cp2).toBeUndefined();
        }
    });

    it('gives a new anchor the handles of the stretch it lies on', () => {
        // They came from `p1.cp1` and `p2.cp2`, which belong to the two
        // *neighbouring* segments — so a synthesized anchor inherited the
        // curvature of stretches it did not lie on. On a circle every handle
        // must be tangent, which is to say perpendicular to the radius; a
        // handle borrowed from a neighbouring quarter is not.
        const grown = normalizePointsLength(circle, 12, true);

        for (const point of grown) {
            const radial = Math.hypot(point.x, point.y);
            for (const handle of [point.cp1, point.cp2]) {
                expect(handle).toBeDefined();
                // Measured against the handle's own length, so the assertion
                // says "perpendicular" rather than "small": a handle borrowed
                // from a neighbouring quarter is off by nearly its whole length.
                const alongRadius = (handle!.x * point.x + handle!.y * point.y) / radial;
                const length = Math.hypot(handle!.x, handle!.y);
                expect(Math.abs(alongRadius) / length).toBeLessThan(0.01);
            }
            // And they point opposite ways, as a smooth anchor's do.
            expect(point.cp1!.x).toBeCloseTo(-point.cp2!.x, 8);
            expect(point.cp1!.y).toBeCloseTo(-point.cp2!.y, 8);
        }
    });

    it('answers with something for a path too short to walk', () => {
        // One point has no segments. Repeating it keeps the two arrays
        // corresponding, so the morph is a still frame rather than NaN.
        const grown = normalizePointsLength([{ x: 4, y: 5 }], 3, true);

        expect(grown).toHaveLength(3);
        expect(grown.every(point => point.x === 4 && point.y === 5)).toBe(true);
    });
});

describe('the two ends of a morph', () => {
    const star: ShapePoint[] = Array.from({ length: 10 }, (_, i) => {
        const angle = (i / 10) * Math.PI * 2 - Math.PI / 2;
        const r = i % 2 === 0 ? 100 : 40;
        return { x: Math.round(Math.cos(angle) * r), y: Math.round(Math.sin(angle) * r) };
    });

    it('is the circle at the start', () => {
        // What the user sees on frame one. Every anchor has to be on the circle.
        const start = interpolatePathPoints(circle, star, 0);

        for (const point of start) {
            expect(radiusOf(point)).toBeCloseTo(RADIUS, 0);
        }
    });

    it('is the star at the end', () => {
        const end = interpolatePathPoints(circle, star, 1);

        expect(end).toHaveLength(star.length);
        end.forEach((point, i) => {
            expect(point.x).toBeCloseTo(star[i].x, 9);
            expect(point.y).toBeCloseTo(star[i].y, 9);
        });
    });

    it('reads past the ends rather than clamping', () => {
        // A back or elastic easing reaches outside 0..1 by design, and the
        // waypoint interpolator extrapolates for the same reason.
        const beyond = interpolatePathPoints(
            [{ x: 0, y: 0 }], [{ x: 100, y: 0 }], 1.2,
        );

        expect(beyond[0].x).toBeCloseTo(120, 6);
    });

    it('leaves both source shapes exactly as it found them', () => {
        // The resampler hands back the longer array by identity, so anything
        // that edited in place would corrupt the document's own points — and
        // permanently, since that array is the stored one.
        const before = JSON.stringify([circle, star]);

        interpolatePathPoints(circle, star, 0.5);

        expect(JSON.stringify([circle, star])).toBe(before);
    });
});

describe('morphing between shapes with different sub-path counts', () => {
    const path = (id: string, points: ShapePoint[]): ShapePath =>
        ({ id, name: id, closed: true, pathPoints: points });

    it('does not stack copies of the only sub-path there is', () => {
        // The shorter list is padded with its own last entry, so a one-outline
        // shape morphing to a three-outline one starts as three identical
        // outlines drawn on top of each other.
        const one = [path('a', square)];
        const three = [path('x', square), path('y', circle), path('z', square)];

        const start = interpolateShapePaths(one, three, 0);

        const geometry = start.map(sub => JSON.stringify(sub.pathPoints));
        expect(new Set(geometry).size).toBeGreaterThan(1);
    });
});
