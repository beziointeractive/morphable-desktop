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
 * Recovering a resize from the outline it produced, so it can be applied
 * somewhere else.
 *
 * A shape resizes by having its points rewritten, which is why the transform
 * commit treats the new outline as the edit rather than as a factor. That works
 * while the outline on screen is the outline in the document. It is not, once a
 * morph animation is driving the shape: both ends of the gesture are then frames
 * of that animation, and committing the second one writes a frame of animation
 * into the document as the shape's authored form.
 *
 * A resize is a scale about a fixed edge, so there *is* a factor — it just has
 * to be read back out of the two outlines rather than taken from the gesture.
 * Applying it to the authored outline gives what the user asked for without the
 * animation's contribution coming with it.
 */
import type { ShapePath, ShapePoint } from '@/engine/Types';

/** A resize, as the scale and offset that carries one outline onto another. */
export interface PathStretch {
    scaleX: number;
    scaleY: number;
    offsetX: number;
    offsetY: number;
}

export const IDENTITY_STRETCH: PathStretch = { scaleX: 1, scaleY: 1, offsetX: 0, offsetY: 0 };

interface Extent {
    min: number;
    max: number;
}

interface Box {
    x: Extent;
    y: Extent;
}

/** The bounding box of every anchor in a set of sub-paths, or null if empty. */
function anchorBounds(paths: readonly ShapePath[]): Box | null {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;

    for (const path of paths) {
        for (const point of path.pathPoints ?? []) {
            if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
            minX = Math.min(minX, point.x);
            maxX = Math.max(maxX, point.x);
            minY = Math.min(minY, point.y);
            maxY = Math.max(maxY, point.y);
        }
    }

    if (minX > maxX || minY > maxY) return null;
    return { x: { min: minX, max: maxX }, y: { min: minY, max: maxY } };
}

/** Scale and offset along one axis, treating a flat outline as unscaled. */
function axisStretch(before: Extent, after: Extent): { scale: number; offset: number } {
    const span = before.max - before.min;
    // A flat outline — every point on one line — has no span to scale, and
    // dividing by it would put an Infinity into the document.
    const scale = span > 0 ? (after.max - after.min) / span : 1;
    return { scale, offset: after.min - before.min * scale };
}

/** The resize that carries `before` onto `after`. */
export function pathStretch(
    before: readonly ShapePath[] | undefined,
    after: readonly ShapePath[] | undefined,
): PathStretch {
    const from = before ? anchorBounds(before) : null;
    const to = after ? anchorBounds(after) : null;
    if (!from || !to) return IDENTITY_STRETCH;

    const x = axisStretch(from.x, to.x);
    const y = axisStretch(from.y, to.y);

    return { scaleX: x.scale, scaleY: y.scale, offsetX: x.offset, offsetY: y.offset };
}

/** One anchor and its tangents under a resize. */
function stretchPoint(point: ShapePoint, stretch: PathStretch): ShapePoint {
    const scaled: ShapePoint = {
        ...point,
        x: point.x * stretch.scaleX + stretch.offsetX,
        y: point.y * stretch.scaleY + stretch.offsetY,
    };

    // Control points are offsets from their anchor rather than positions, so
    // they take the scale and not the translation.
    if (point.cp1) scaled.cp1 = { x: point.cp1.x * stretch.scaleX, y: point.cp1.y * stretch.scaleY };
    if (point.cp2) scaled.cp2 = { x: point.cp2.x * stretch.scaleX, y: point.cp2.y * stretch.scaleY };

    return scaled;
}

/** Applies a recovered resize to an outline. */
export function applyPathStretch(
    paths: readonly ShapePath[] | undefined,
    stretch: PathStretch,
): ShapePath[] | undefined {
    if (!paths) return undefined;
    return paths.map(path => ({
        ...path,
        pathPoints: (path.pathPoints ?? []).map(point => stretchPoint(point, stretch)),
    }));
}
