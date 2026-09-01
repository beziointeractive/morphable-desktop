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
import { bezierPoint, bezierTangent, cubicPointCount, moveHeadingAt, toCubic, vectorHeading, waypointPoint, waypointTangent } from './pathInterpolation';
import type { BezierPoints } from '@/engine/Types';

const curve = [
    { x: 0, y: 0 },
    { x: 0, y: 100 },
    { x: 100, y: 100 },
    { x: 100, y: 0 },
] as BezierPoints;

describe('bezierPoint', () => {
    it('starts on the first control point and ends on the last', () => {
        expect(bezierPoint(curve, 0)).toEqual({ x: 0, y: 0 });
        expect(bezierPoint(curve, 1)).toEqual({ x: 100, y: 0 });
    });

    it('sits at the midpoint of a symmetric curve halfway through', () => {
        const mid = bezierPoint(curve, 0.5);
        expect(mid.x).toBeCloseTo(50);
        expect(mid.y).toBeCloseTo(75);
    });

    it('falls back to the origin for a curve missing control points', () => {
        expect(bezierPoint([{ x: 5, y: 5 }] as unknown as BezierPoints, 0.5)).toEqual({ x: 0, y: 0 });
    });
});

describe('waypointPoint', () => {
    const line = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];

    it('walks each leg for an equal share of the progress', () => {
        expect(waypointPoint(line, 0)).toEqual({ x: 0, y: 0 });
        expect(waypointPoint(line, 0.25)).toEqual({ x: 50, y: 0 });
        expect(waypointPoint(line, 0.5)).toEqual({ x: 100, y: 0 });
        expect(waypointPoint(line, 0.75)).toEqual({ x: 100, y: 50 });
    });

    it('lands exactly on the last point at the end', () => {
        expect(waypointPoint(line, 1)).toEqual({ x: 100, y: 100 });
    });

    it('holds still on a path reduced to a single point', () => {
        // Deleting waypoints in the panel can get here; the old segment maths
        // indexed past the end of the array and threw on every playback frame.
        expect(waypointPoint([{ x: 7, y: 9 }], 0.5)).toEqual({ x: 7, y: 9 });
    });

    it('returns the origin for a path with no points at all', () => {
        expect(waypointPoint([], 0.5)).toEqual({ x: 0, y: 0 });
    });

    it('extrapolates past either end, which is what a back easing needs', () => {
        // easeOutBack and friends return values outside 0..1 on purpose; the
        // overshoot has to carry through to the position or the motion clips.
        expect(waypointPoint(line, -0.25)).toEqual({ x: -50, y: 0 });
        expect(waypointPoint(line, 1.25)).toEqual({ x: 100, y: 150 });
    });
});

describe('vectorHeading', () => {
    it('reads a displacement as degrees', () => {
        expect(vectorHeading({ x: 1, y: 0 })).toBeCloseTo(0, 10);
        expect(vectorHeading({ x: 0, y: 1 })).toBeCloseTo(90, 10);
        expect(vectorHeading({ x: -1, y: 0 })).toBeCloseTo(180, 10);
        expect(vectorHeading({ x: 1, y: 1 })).toBeCloseTo(45, 10);
    });

    it('has nothing to report for a displacement of no length', () => {
        // Null rather than zero: an object going nowhere has no heading, and
        // zero would turn it to face east on the first frame.
        expect(vectorHeading({ x: 0, y: 0 })).toBeNull();
    });
});

describe('bezierTangent', () => {
    const elbow: BezierPoints = [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
    ];

    it('leaves along the first handle and arrives along the last', () => {
        expect(vectorHeading(bezierTangent(elbow, 0))).toBeCloseTo(0, 10);
        expect(vectorHeading(bezierTangent(elbow, 1))).toBeCloseTo(90, 10);
    });

    it('falls back to the chord where the derivative vanishes', () => {
        // Both handles sitting on their anchors leaves the derivative at zero
        // on the first frame, and the curve still has a direction.
        const degenerate: BezierPoints = [
            { x: 0, y: 0 },
            { x: 0, y: 0 },
            { x: 50, y: 50 },
            { x: 50, y: 50 },
        ];
        expect(vectorHeading(bezierTangent(degenerate, 0))).toBeCloseTo(45, 10);
    });

    it('has nothing to report for a malformed curve', () => {
        expect(bezierTangent([] as unknown as BezierPoints, 0.5)).toEqual({ x: 0, y: 0 });
    });
});

describe('waypointTangent', () => {
    const legs = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];

    it('reports the leg the walk is on, matching waypointPoint', () => {
        expect(vectorHeading(waypointTangent(legs, 0.25))).toBeCloseTo(0, 10);
        expect(vectorHeading(waypointTangent(legs, 0.75))).toBeCloseTo(90, 10);
    });

    it('stays on the last leg at the end rather than running off it', () => {
        expect(vectorHeading(waypointTangent(legs, 1))).toBeCloseTo(90, 10);
    });

    it('has nothing to report without at least two points', () => {
        expect(waypointTangent([{ x: 1, y: 1 }], 0.5)).toEqual({ x: 0, y: 0 });
        expect(waypointTangent([], 0.5)).toEqual({ x: 0, y: 0 });
    });
});

describe('moveHeadingAt', () => {
    const ends = { from: { x: 0, y: 0 }, to: { x: 100, y: 100 } };

    it('reads a straight move as the line between its ends', () => {
        expect(moveHeadingAt(ends, 0)).toBeCloseTo(45, 10);
        // One heading throughout: a straight line only points one way.
        expect(moveHeadingAt(ends, 1)).toBeCloseTo(45, 10);
    });

    it('prefers a curve over the line across it', () => {
        const bezier: BezierPoints = [
            { x: 0, y: 0 },
            { x: 100, y: 0 },
            { x: 100, y: 0 },
            { x: 100, y: 100 },
        ];
        expect(moveHeadingAt({ ...ends, bezier }, 0)).toBeCloseTo(0, 10);
        expect(moveHeadingAt({ ...ends, bezier }, 1)).toBeCloseTo(90, 10);
    });

    it('prefers a polyline over the line across it', () => {
        const waypoints = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];
        expect(moveHeadingAt({ ...ends, waypoints }, 0.25)).toBeCloseTo(0, 10);
        expect(moveHeadingAt({ ...ends, waypoints }, 0.75)).toBeCloseTo(90, 10);
    });

    it('has nothing to report for a move that goes nowhere', () => {
        expect(moveHeadingAt({ from: { x: 5, y: 5 }, to: { x: 5, y: 5 } }, 0.5)).toBeNull();
    });
});

describe('waypointPoint — a progress value that is not a number', () => {
    const line = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];

    it.each([NaN, Infinity, -Infinity])('holds at the start of the path for %s', bad => {
        // `Math.min`/`Math.max` pass NaN through, so `points[NaN]` was undefined
        // and reading `.x` off it threw out of the middle of the evaluator's
        // per-scene loop — committing some scenes at the new time and leaving
        // the rest at the old one.
        expect(waypointPoint(line, bad)).toEqual({ x: 0, y: 0 });
    });

    it('still extrapolates past the end of the path', () => {
        // Deliberate: the clamp is on the index, so an easing that overshoots
        // runs on along the last leg. A spring or a bezier with control points
        // outside the unit box depends on it.
        expect(waypointPoint(line, 2)).toEqual({ x: 100, y: 300 });
    });

    it('still extrapolates before the start of the path', () => {
        expect(waypointPoint(line, -1)).toEqual({ x: -200, y: 0 });
    });
});

describe('toCubic', () => {
    const start = { x: 0, y: 0 };
    const end = { x: 300, y: 0 };

    it('has nothing to draw with fewer than two points', () => {
        expect(toCubic([])).toBeNull();
        expect(toCubic([start])).toBeNull();
    });

    it('makes two points a straight chord', () => {
        expect(toCubic([start, end])).toEqual([
            start,
            { x: 100, y: 0 },
            { x: 200, y: 0 },
            end,
        ]);
    });

    it('keeps the curve the user pulled out of three points', () => {
        // The middle handle used to be thrown away by both commits while the
        // canvas drew a curve bending toward it: the user dragged out an arc,
        // pressed Add Animation, and the object travelled in a straight line.
        const cubic = toCubic([start, { x: 150, y: 300 }, end]);

        expect(cubic).not.toBeNull();
        expect(bezierPoint(cubic!, 0.5).y).toBeCloseTo(150, 10);
    });

    it('reproduces the quadratic exactly rather than approximating it', () => {
        // Degree elevation, so the cubic passes through the same points the
        // quadratic would at every t.
        const control = { x: 40, y: 260 };
        const cubic = toCubic([start, control, end])!;

        for (const t of [0.1, 0.25, 0.5, 0.75, 0.9]) {
            const inv = 1 - t;
            const quadX = inv * inv * start.x + 2 * inv * t * control.x + t * t * end.x;
            const quadY = inv * inv * start.y + 2 * inv * t * control.y + t * t * end.y;

            expect(bezierPoint(cubic, t).x).toBeCloseTo(quadX, 10);
            expect(bezierPoint(cubic, t).y).toBeCloseTo(quadY, 10);
        }
    });

    it('takes four points as they are', () => {
        const four = [start, { x: 10, y: 90 }, { x: 200, y: 90 }, end];

        expect(toCubic(four)).toEqual(four);
    });

    it('drops what a cubic cannot hold, and says how many it read', () => {
        // Switching a five-point waypoint path to bezier left the fifth handle
        // drawn as the endpoint and inert, aiming the ghost at a place the
        // commit would never reach.
        const five = [start, { x: 10, y: 90 }, { x: 200, y: 90 }, end, { x: 999, y: 999 }];

        expect(toCubic(five)).toHaveLength(4);
        expect(toCubic(five)![3]).toEqual(end);
        expect(cubicPointCount(five)).toBe(4);
    });

    it('reads every point it is given while there are fewer than four', () => {
        expect(cubicPointCount([start, end])).toBe(2);
        expect(cubicPointCount([start, { x: 1, y: 1 }, end])).toBe(3);
    });

    it('always starts and ends where the user put the ends', () => {
        for (const points of [[start, end], [start, { x: 5, y: 5 }, end]]) {
            const cubic = toCubic(points)!;
            expect(cubic[0]).toEqual(start);
            expect(cubic[3]).toEqual(end);
        }
    });
});
