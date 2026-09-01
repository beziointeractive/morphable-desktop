/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { ObjectProps } from '@/engine/Types';
import {
    applyMatrix,
    composeLinearTransform,
    IDENTITY_MATRIX,
    invertMatrix,
    TRANSFORM_EPSILON,
    type Matrix2D,
} from '../spatial/groupTransform';

/**
 * Mapping between a shape object's path coordinates and the stage.
 *
 * Path points are stored in the object's own space, and the outline is drawn
 * through the object's position, uniform scale, rotation and skew. Anything
 * that places a handle on that outline — an anchor, a bezier tangent, the
 * cursor hit-test that inserts a point — has to go through the same mapping, or
 * it detaches from the curve it is supposed to be editing.
 *
 * The linear part is built by `composeLinearTransform`, which is the same
 * expression the renderer hands to Konva, rather than trigonometry written out
 * a second time here. Written out, it had drifted: it composed rotation and
 * uniform scale and dropped skew entirely, while the Transform panel offers the
 * skew boxes for every object type. A shape skewed 30° put every anchor 58px
 * per 100 units of height away from the curve it belonged to, so grabbing a
 * handle snapped the outline somewhere the user had not aimed, and clicking on
 * the visible curve missed the hit test altogether.
 */
export interface ShapePlacement {
    x: number;
    y: number;
    scale: number;
    /** Rotation in degrees, matching how it is stored on the object. */
    rotate: number;
    /** Skew in degrees, likewise. Absent means none. */
    skewX?: number;
    skewY?: number;
}

export interface Point2D {
    x: number;
    y: number;
}

/**
 * The outline's rotation, scale and skew as one map.
 *
 * Skew brings a degeneracy that uniform scale and rotation alone could not:
 * `tan(skewX) · tan(skewY) === 1` — 45° on both axes, reachable by typing 45
 * into both boxes — flattens the outline onto a line. Dropped back to no skew
 * there, the way a zero scale is already dropped back to unscaled.
 *
 * Measured against a tolerance rather than against zero, and relative to the
 * scale so the test means the same thing at any size. `tan(45°)` is not
 * exactly 1 in floating point, so the exact test passes on a determinant of
 * 2e-16 and hands back an inverse whose terms are of order 1e16 — which is
 * worse than the NaN it was meant to avoid, because it looks like a number.
 */
function linearOf(placement: ShapePlacement): Matrix2D {
    const linear = composeLinearTransform({
        rotate: placement.rotate,
        scale: placement.scale,
        skewX: placement.skewX,
        skewY: placement.skewY,
    }, { uniformScale: true });

    const [a, b, c, d] = linear;
    const area = placement.scale * placement.scale;
    if (Math.abs(a * d - b * c) > TRANSFORM_EPSILON * area) return linear;

    return composeLinearTransform(
        { rotate: placement.rotate, scale: placement.scale },
        { uniformScale: true },
    );
}

/**
 * The placement's linear part, for a caller composing it into a longer chain.
 *
 * Exported so nothing has to rebuild `R * K * S` from the placement's numbers
 * and get the order wrong; the translation is left to the caller because a
 * chain composes it with everything above.
 */
export function shapeLinearMatrix(placement: ShapePlacement): Matrix2D {
    return linearOf(placement);
}

function inverseOf(placement: ShapePlacement): Matrix2D {
    // `linearOf` refuses to return a collapsed map, so the fallback is only
    // there to keep the type honest.
    return invertMatrix(linearOf(placement)) ?? IDENTITY_MATRIX;
}

/** The placement a shape object's outline is rendered with. */
export function getShapePlacement(props: Partial<ObjectProps>): ShapePlacement {
    const scale = props.scale ?? 1;
    return {
        x: props.x || 0,
        y: props.y || 0,
        // A zero scale collapses the shape to a point and makes the inverse
        // mapping undefined, so it is treated as unscaled.
        scale: Number.isFinite(scale) && scale !== 0 ? scale : 1,
        rotate: props.rotate || 0,
        skewX: props.skewX || 0,
        skewY: props.skewY || 0,
    };
}

/** Where a point of the shape's own space lands on the stage. */
export function shapeLocalToStage(placement: ShapePlacement, point: Point2D): Point2D {
    const mapped = applyMatrix(linearOf(placement), point);
    return { x: placement.x + mapped.x, y: placement.y + mapped.y };
}

/** Where a stage point falls in the shape's own space. */
export function shapeStageToLocal(placement: ShapePlacement, point: Point2D): Point2D {
    return applyMatrix(inverseOf(placement), {
        x: point.x - placement.x,
        y: point.y - placement.y,
    });
}

/**
 * Rotates, scales and shears a displacement without translating it.
 *
 * Bezier control points are offsets from their anchor rather than positions, so
 * they take the shape's linear part but not its origin.
 */
export function shapeLocalDeltaToStage(placement: ShapePlacement, delta: Point2D): Point2D {
    return applyMatrix(linearOf(placement), delta);
}

/** Inverse of {@link shapeLocalDeltaToStage}. */
export function shapeStageDeltaToLocal(placement: ShapePlacement, delta: Point2D): Point2D {
    return applyMatrix(inverseOf(placement), delta);
}
