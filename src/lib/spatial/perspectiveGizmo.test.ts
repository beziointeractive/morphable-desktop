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
import {
    GIZMO_AXES,
    axisProperty,
    edgeOnDelta,
    intoRingFrame,
    ringAngleAt,
    ringBasis,
    ringPoints,
    snapAngle,
    unwrapDelta,
    type GizmoAxis,
    type RingBasis,
} from './perspectiveGizmo';

const RADIUS = 40;

/** The point the ring stands at for a given angle — the drawn ellipse, in one line. */
const pointAt = (basis: RingBasis, degrees: number) => {
    const t = (degrees * Math.PI) / 180;
    return {
        x: basis.e1.x * Math.cos(t) + basis.e2.x * Math.sin(t),
        y: basis.e1.y * Math.cos(t) + basis.e2.y * Math.sin(t),
    };
};

describe('ringBasis', () => {
    it('gives every ring an interior at rest, which is what the view tilt is for', () => {
        // Untilted, two of these three rings are exactly edge-on and could not
        // be aimed at. Nothing here may come back degenerate.
        for (const axis of GIZMO_AXES) {
            const basis = ringBasis(axis, 0, RADIUS);
            const area = basis.e1.x * basis.e2.y - basis.e2.x * basis.e1.y;
            expect(Math.abs(area)).toBeGreaterThan(RADIUS * RADIUS * 0.05);
        }
    });

    it('leans the Y ring as rotateX turns, and leaves the others alone', () => {
        const flat = ringBasis('y', 0, RADIUS);
        const leaning = ringBasis('y', 50, RADIUS);
        expect(leaning.e2).not.toEqual(flat.e2);

        // X and Z turn about axes nothing earlier in the chain has moved.
        expect(ringBasis('x', 50, RADIUS)).toEqual(ringBasis('x', 0, RADIUS));
        expect(ringBasis('z', 50, RADIUS)).toEqual(ringBasis('z', 0, RADIUS));
    });

    it('scales with the radius it is given', () => {
        const small = ringBasis('z', 0, 10);
        const large = ringBasis('z', 0, 100);
        expect(large.e1.x).toBeCloseTo(small.e1.x * 10, 9);
        expect(large.e2.y).toBeCloseTo(small.e2.y * 10, 9);
    });
});

describe('ringPoints', () => {
    it('emits a closed ellipse as flat x, y pairs', () => {
        const points = ringPoints(ringBasis('z', 0, RADIUS), 32);
        expect(points).toHaveLength(64);
        // The first point is the ring at angle zero, which is e1 itself.
        const basis = ringBasis('z', 0, RADIUS);
        expect(points[0]).toBeCloseTo(basis.e1.x, 9);
        expect(points[1]).toBeCloseTo(basis.e1.y, 9);
    });

    it('stays within the radius it was built from', () => {
        for (const axis of GIZMO_AXES) {
            const points = ringPoints(ringBasis(axis, 35, RADIUS), 64);
            for (let i = 0; i < points.length; i += 2) {
                expect(Math.hypot(points[i], points[i + 1])).toBeLessThanOrEqual(RADIUS + 1e-9);
            }
        }
    });
});

describe('ringAngleAt', () => {
    it('reads back the angle a ring point was drawn for', () => {
        // The property this inverts: the angle recovered from a point on the
        // ring is the value that point stands for, so a grab needs no
        // calibration against where the object already is.
        for (const axis of GIZMO_AXES) {
            const basis = ringBasis(axis, 20, RADIUS);
            for (const angle of [-170, -90, -33, 0, 45, 120, 179]) {
                const read = ringAngleAt(basis, pointAt(basis, angle));
                expect(read).not.toBeNull();
                expect(unwrapDelta(angle, read!)).toBeCloseTo(0, 6);
            }
        }
    });

    it('reads the same angle anywhere along a ray from the centre', () => {
        // The user grabs near the ring, not exactly on it. Only the direction
        // within the ring's plane may matter.
        const basis = ringBasis('z', 0, RADIUS);
        const on = pointAt(basis, 62);
        const outside = { x: on.x * 1.6, y: on.y * 1.6 };
        const inside = { x: on.x * 0.4, y: on.y * 0.4 };
        expect(unwrapDelta(ringAngleAt(basis, outside)!, ringAngleAt(basis, inside)!)).toBeCloseTo(0, 6);
    });

    it('refuses the centre, where no angle is meant', () => {
        expect(ringAngleAt(ringBasis('z', 0, RADIUS), { x: 0, y: 0 })).toBeNull();
    });

    it('refuses a ring that has collapsed rather than inventing an angle', () => {
        // A basis flattened onto one line: the determinant is nought and the
        // inverse would be built from terms of order 1e16.
        const collapsed: RingBasis = {
            axis: 'x',
            e1: { x: RADIUS, y: 0 },
            e2: { x: RADIUS / 2, y: 0 },
            radius: RADIUS,
        };
        expect(ringAngleAt(collapsed, { x: 10, y: 4 })).toBeNull();
    });
});

describe('edgeOnDelta', () => {
    const collapsed: RingBasis = {
        axis: 'x',
        e1: { x: 0, y: RADIUS },
        e2: { x: 0, y: 0 },
        radius: RADIUS,
    };

    it('turns a drag across the collapsed line into a rotation', () => {
        const delta = edgeOnDelta(collapsed, { x: 0, y: 0 }, { x: RADIUS, y: 0 });
        // One radius across is one radian.
        expect(Math.abs(delta)).toBeCloseTo(180 / Math.PI, 6);
    });

    it('ignores a drag along the line, which says nothing about the angle', () => {
        expect(edgeOnDelta(collapsed, { x: 0, y: 0 }, { x: 0, y: RADIUS })).toBeCloseTo(0, 9);
    });

    it('reverses with the direction of the drag', () => {
        const forward = edgeOnDelta(collapsed, { x: 0, y: 0 }, { x: 12, y: 0 });
        const back = edgeOnDelta(collapsed, { x: 0, y: 0 }, { x: -12, y: 0 });
        expect(forward).toBeCloseTo(-back, 9);
    });

    it('answers zero rather than infinity for a ring with no extent at all', () => {
        const nothing: RingBasis = { axis: 'x', e1: { x: 0, y: 0 }, e2: { x: 0, y: 0 }, radius: RADIUS };
        expect(edgeOnDelta(nothing, { x: 0, y: 0 }, { x: 10, y: 10 })).toBe(0);
    });
});

describe('unwrapDelta', () => {
    it('takes the short way round', () => {
        expect(unwrapDelta(10, 40)).toBeCloseTo(30, 9);
        expect(unwrapDelta(40, 10)).toBeCloseTo(-30, 9);
    });

    it('carries a drag across the seam without spinning the long way', () => {
        // 179 to -179 is two degrees on, not 358 back.
        expect(unwrapDelta(179, -179)).toBeCloseTo(2, 9);
        expect(unwrapDelta(-179, 179)).toBeCloseTo(-2, 9);
    });

    it('folds a whole extra turn away', () => {
        expect(unwrapDelta(0, 720)).toBeCloseTo(0, 9);
        expect(unwrapDelta(0, 450)).toBeCloseTo(90, 9);
    });

    it('resolves the exact half turn to one side rather than flickering', () => {
        expect(unwrapDelta(0, 180)).toBeCloseTo(180, 9);
        expect(unwrapDelta(0, -180)).toBeCloseTo(180, 9);
    });
});

describe('snapAngle', () => {
    it('holds an angle to the nearest step', () => {
        expect(snapAngle(7)).toBe(0);
        expect(snapAngle(8)).toBe(15);
        expect(snapAngle(-38)).toBe(-45);
        expect(snapAngle(91)).toBe(90);
    });

    it('leaves the angle alone rather than dividing by a step of nought', () => {
        expect(snapAngle(37, 0)).toBe(37);
        expect(snapAngle(37, -5)).toBe(37);
    });
});

describe('axisProperty', () => {
    it('sends Z to the rotation the object already had', () => {
        // The whole reason there is no `rotateZ`: one Z rotation, written by the
        // box, the ring and the transformer's own handle alike.
        expect(axisProperty('z')).toBe('rotate');
    });

    it('names one property per axis, and no two the same', () => {
        const named = GIZMO_AXES.map(axisProperty);
        expect(new Set(named).size).toBe(GIZMO_AXES.length);
        expect(named).toEqual(['rotateX', 'rotateY', 'rotate']);
    });

    it('covers every axis the gizmo draws', () => {
        for (const axis of GIZMO_AXES) {
            expect(typeof axisProperty(axis as GizmoAxis)).toBe('string');
        }
    });
});

describe('intoRingFrame', () => {
    it('leaves a point alone when the gizmo is not turned', () => {
        const p = intoRingFrame({ x: 3, y: -7 }, 0);
        expect(p.x).toBeCloseTo(3, 9);
        expect(p.y).toBeCloseTo(-7, 9);
    });

    it('undoes the turn the gizmo is drawn with', () => {
        // A point on the +x axis of the drawn frame, with the gizmo turned a
        // quarter turn, came from the +y axis of the ring frame.
        const p = intoRingFrame({ x: 10, y: 0 }, 90);
        expect(p.x).toBeCloseTo(0, 9);
        expect(p.y).toBeCloseTo(-10, 9);
    });

    it('is the exact inverse of the turn, so a ring reads back where it was drawn', () => {
        const basis = ringBasis('z', 0, RADIUS);
        const drawn = pointAt(basis, 63);
        const turn = 37;
        // What the pointer would read in the turned frame.
        const r = (turn * Math.PI) / 180;
        const turned = {
            x: drawn.x * Math.cos(r) - drawn.y * Math.sin(r),
            y: drawn.x * Math.sin(r) + drawn.y * Math.cos(r),
        };
        const back = intoRingFrame(turned, turn);
        expect(unwrapDelta(63, ringAngleAt(basis, back)!)).toBeCloseTo(0, 6);
    });

    it('preserves distance, so a grab does not slide towards or away from the centre', () => {
        const p = intoRingFrame({ x: 8, y: 15 }, 123);
        expect(Math.hypot(p.x, p.y)).toBeCloseTo(17, 9);
    });
});
