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
    getShapePlacement,
    shapeLocalDeltaToStage,
    shapeLocalToStage,
    shapeStageDeltaToLocal,
    shapeStageToLocal,
} from './shapeTransform';

const closeTo = (actual: { x: number; y: number }, x: number, y: number) => {
    expect(actual.x).toBeCloseTo(x, 6);
    expect(actual.y).toBeCloseTo(y, 6);
};

describe('getShapePlacement', () => {
    it('fills in the defaults an untouched object leaves unset', () => {
        expect(getShapePlacement({})).toEqual({ x: 0, y: 0, scale: 1, rotate: 0, skewX: 0, skewY: 0 });
    });

    it('reads the placement off the object', () => {
        expect(getShapePlacement({ x: 10, y: 20, scale: 2, rotate: 45, skewX: 30 }))
            .toEqual({ x: 10, y: 20, scale: 2, rotate: 45, skewX: 30, skewY: 0 });
    });

    it('treats a zero scale as unscaled, since the inverse mapping needs it', () => {
        // A collapsed shape must not make every handle position NaN.
        expect(getShapePlacement({ scale: 0 }).scale).toBe(1);
        expect(getShapePlacement({ scale: NaN }).scale).toBe(1);
    });
});

describe('shapeLocalToStage', () => {
    it('is a plain offset for an untransformed shape', () => {
        closeTo(shapeLocalToStage({ x: 100, y: 50, scale: 1, rotate: 0 }, { x: 10, y: -5 }), 110, 45);
    });

    it('applies the object scale', () => {
        closeTo(shapeLocalToStage({ x: 0, y: 0, scale: 3, rotate: 0 }, { x: 10, y: 20 }), 30, 60);
    });

    it('applies the object rotation', () => {
        // A quarter turn sends +x to +y, which is what the outline does on
        // screen and what the handles previously failed to follow.
        closeTo(shapeLocalToStage({ x: 0, y: 0, scale: 1, rotate: 90 }, { x: 10, y: 0 }), 0, 10);
    });

    it('rotates about the object origin, not the canvas origin', () => {
        closeTo(shapeLocalToStage({ x: 200, y: 100, scale: 1, rotate: 180 }, { x: 10, y: 0 }), 190, 100);
    });
});

describe('shapeStageToLocal', () => {
    it('inverts shapeLocalToStage for every combination of scale and rotation', () => {
        const placements = [
            { x: 0, y: 0, scale: 1, rotate: 0 },
            { x: 120, y: -40, scale: 1, rotate: 37 },
            { x: -15, y: 900, scale: 2.5, rotate: 0 },
            { x: 300, y: 300, scale: 0.4, rotate: -125 },
        ];
        const point = { x: 17, y: -230 };

        placements.forEach(placement => {
            const roundTripped = shapeStageToLocal(placement, shapeLocalToStage(placement, point));
            closeTo(roundTripped, point.x, point.y);
        });
    });

    it('maps a cursor back into the space path points are stored in', () => {
        closeTo(shapeStageToLocal({ x: 100, y: 100, scale: 2, rotate: 90 }, { x: 100, y: 120 }), 10, 0);
    });
});

describe('shapeLocalDeltaToStage', () => {
    it('ignores the object origin, because a tangent is an offset not a position', () => {
        const placement = { x: 500, y: 500, scale: 1, rotate: 0 };
        closeTo(shapeLocalDeltaToStage(placement, { x: 35, y: 0 }), 35, 0);
    });

    it('still takes the rotation and scale', () => {
        closeTo(shapeLocalDeltaToStage({ x: 500, y: 500, scale: 2, rotate: 90 }, { x: 35, y: 0 }), 0, 70);
    });

    it('round-trips through shapeStageDeltaToLocal', () => {
        const placement = { x: -80, y: 40, scale: 1.75, rotate: 212 };
        const delta = { x: -35, y: 12 };
        closeTo(shapeStageDeltaToLocal(placement, shapeLocalDeltaToStage(placement, delta)), delta.x, delta.y);
    });

    it('keeps a tangent the same length relative to its anchor after rotation', () => {
        const placement = { x: 0, y: 0, scale: 1, rotate: 63 };
        const stage = shapeLocalDeltaToStage(placement, { x: 35, y: 0 });
        expect(Math.hypot(stage.x, stage.y)).toBeCloseTo(35, 6);
    });
});

describe('skew, which the outline is drawn with and the handles were not', () => {
    const TAN_30 = Math.tan((30 * Math.PI) / 180);

    it('shears a point along x by the tangent of the angle', () => {
        // The renderer converts degrees to a tangent before handing the node to
        // Konva; anything mapping onto that outline has to do the same. It did
        // not, so a point 100 units below the origin had its handle drawn 58px
        // from the curve it belonged to.
        const skewed = { x: 0, y: 0, scale: 1, rotate: 0, skewX: 30 };

        closeTo(shapeLocalToStage(skewed, { x: 0, y: 100 }), TAN_30 * 100, 100);
    });

    it('leaves a point on the x axis alone under a skew in x', () => {
        const skewed = { x: 0, y: 0, scale: 1, rotate: 0, skewX: 30 };

        closeTo(shapeLocalToStage(skewed, { x: 100, y: 0 }), 100, 0);
    });

    it('shears along y for a skew in y', () => {
        const skewed = { x: 0, y: 0, scale: 1, rotate: 0, skewY: 30 };

        closeTo(shapeLocalToStage(skewed, { x: 100, y: 0 }), 100, TAN_30 * 100);
    });

    it('inverts itself with skew, rotation and scale all at once', () => {
        const placement = { x: 40, y: -15, scale: 1.75, rotate: 33, skewX: 20, skewY: -12 };
        const local = { x: 26, y: -48 };

        const roundTripped = shapeStageToLocal(placement, shapeLocalToStage(placement, local));

        closeTo(roundTripped, local.x, local.y);
    });

    it('shears a bezier tangent without moving its origin', () => {
        const placement = { x: 500, y: 500, scale: 1, rotate: 0, skewX: 30 };

        closeTo(shapeLocalDeltaToStage(placement, { x: 0, y: 10 }), TAN_30 * 10, 10);
    });

    it('inverts a sheared tangent', () => {
        const placement = { x: 0, y: 0, scale: 2, rotate: 15, skewX: 25 };
        const delta = { x: 12, y: -7 };

        const roundTripped = shapeStageDeltaToLocal(placement, shapeLocalDeltaToStage(placement, delta));

        closeTo(roundTripped, delta.x, delta.y);
    });

    it('falls back to no skew where the two angles collapse the outline', () => {
        // tan(45)*tan(45) is 1, which flattens the map onto a line and makes
        // every inverse NaN — the same hole a zero scale opens, reachable from
        // the panel by typing 45 into both boxes.
        const collapsed = { x: 0, y: 0, scale: 1, rotate: 0, skewX: 45, skewY: 45 };

        const mapped = shapeLocalToStage(collapsed, { x: 10, y: 20 });

        expect(Number.isFinite(mapped.x)).toBe(true);
        closeTo(shapeStageToLocal(collapsed, mapped), 10, 20);
    });
});
