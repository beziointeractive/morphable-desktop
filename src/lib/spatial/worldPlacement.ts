/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

/**
 * An object's placement in scene space, ancestors folded in.
 *
 * `getShapePlacement` answers in the object's *parent's* frame, which is scene
 * space only while the object is at the top level. Every overlay that took that
 * answer as scene space — the snap boxes, the shape path editor, the motion
 * path's snap extents — drew and hit-tested a grouped object at the position it
 * held before its group was last moved. Invisible until a group is first
 * transformed, because a fresh group composes to exactly the identity.
 *
 * This folds the whole ancestor chain into the same four numbers, so a caller
 * that already understands a `ShapePlacement` becomes correct by reading from
 * here instead.
 */
import type { ObjectProps, SceneObject } from '@/engine/Types';
import { applyMatrix, type Matrix2D } from './groupTransform';
import { parentWorldMatrix } from './objectSpace';
import { getShapePlacement, type ShapePlacement } from '../shape/shapeTransform';

const RADIANS_TO_DEGREES = 180 / Math.PI;

/**
 * The uniform scale and rotation a matrix applies.
 *
 * Exact for a similarity — a rotation with an even scale, which is what a group
 * carries in every ordinary case. A group scaled unevenly is not a similarity
 * and cannot be expressed as one number: the factor that preserves area is used
 * instead, which is the same compromise, for the same reason, that
 * `bakeGroupTransform` documents when it dissolves a group.
 */
export function decomposeSimilarity(m: Matrix2D): { scale: number; rotate: number } {
    const [a, b, c, d] = m;
    const determinant = a * d - b * c;
    const scale = Math.sqrt(Math.abs(determinant));

    return {
        // A group collapsed to nothing has no meaningful factor, and handing a
        // caller zero makes every inverse mapping NaN. Unscaled is the only
        // answer that keeps the overlay usable.
        scale: Number.isFinite(scale) && scale !== 0 ? scale : 1,
        rotate: Math.atan2(b, a) * RADIANS_TO_DEGREES,
    };
}

/** Where an object's own frame sits in scene space, ancestors included. */
export function worldPlacement(
    objects: readonly SceneObject[],
    id: string,
    props: Partial<ObjectProps>,
): ShapePlacement {
    const own = getShapePlacement(props);
    const world = parentWorldMatrix(objects, id);
    const { scale, rotate } = decomposeSimilarity(world);
    const origin = applyMatrix(world, { x: own.x, y: own.y });

    return {
        x: origin.x,
        y: origin.y,
        scale: own.scale * scale,
        rotate: own.rotate + rotate,
    };
}
