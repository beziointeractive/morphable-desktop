/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { ObjectProps, ObjectType } from '@/engine/Types';
import { measureTextSize } from '../text/textMetrics';
import { getCombinedShapeBounds, getShapePaths } from '../shape/shape';

/** Fallback for objects that carry neither an explicit size nor a measurable one. */
const DEFAULT_OBJECT_SIZE = 100;

/**
 * The first of these dimensions the author actually set, or the fallback.
 *
 * `width || size || 100` read a width of **zero** as absent, and zero is a
 * legal width: `EditorSyncManager` honoured it on the node — the object
 * genuinely disappeared — while six other readers substituted 100. So an object
 * resized to nothing vanished and went on snapping, showing 100x100 transformer
 * handles and pivoting an anchored transform as though it were 100 wide.
 *
 * Absent is `undefined`, and so is anything that is not a real number: NaN
 * reaches here from a damaged document, and `Math.min(x, NaN)` poisons every
 * position derived from it. That was the one thing `||` got right, and it is
 * kept — `anchorPoint` has a test asserting the anchor absorbs a damaged size
 * exactly as the renderer does.
 */
export function authoredDimension(
    ...candidates: [...(number | undefined)[], number]
): number {
    const fallback = candidates[candidates.length - 1] as number;
    for (const candidate of candidates.slice(0, -1)) {
        if (typeof candidate === 'number' && Number.isFinite(candidate)) return candidate;
    }
    return fallback;
}

/**
 * The size a property bag describes.
 *
 * Takes the bag rather than the object on purpose. There used to be a
 * `getObjectSize(obj)` beside this that read `obj.props` — the evaluated frame
 * — and its own comment named its callers as 'animation from/to values, staged
 * targets, the property panel W/H fields', every one of which wants the
 * *authored* size instead. Every caller now passes the bag it means, which is
 * the distinction `props` and `baseProps` exist to make, and there is no
 * longer an overload that quietly picks the wrong one.
 *
 * The engine also evaluates animations against bare bags rather than objects,
 * and needs this to know where an anchored transform pivots.
 */
export function getObjectSizeFromProps(
    type: ObjectType,
    props: Partial<ObjectProps>,
): { width: number; height: number } {
    const { width, height } = getObjectExtentFromProps(type, props);
    return { width, height };
}

/** A size, plus where that box sits relative to the object's own origin. */
export interface ObjectExtent {
    width: number;
    height: number;
    /** Offset of the box's centre from the object origin, in the object's space. */
    offsetX: number;
    offsetY: number;
}

const CENTRED = { offsetX: 0, offsetY: 0 } as const;

/**
 * The box a property bag draws, and where it sits.
 *
 * The offset exists for shapes alone. Every other object is drawn centred on
 * its own position, so its box needs no offset; a shape's path points are
 * relative to a `(0, 0)` origin that `recenterShapeObject` moves to the middle
 * only when it can — it declines whenever a move or morph animation would be
 * disturbed by it, and editing points afterwards moves the centre again.
 *
 * A shape also carries no `width` or `height` until a transform handle writes
 * one: `Runtime.spawn` and the SVG importer both set path points and nothing
 * else. So the `props.width || props.size || 100` rule answered **100×100 for
 * every shape and every imported drawing**, which is not a fallback so much as
 * a different object. The default hexagon is drawn 138×160; a logo imported at
 * 600 wide was offered as 100. Snapping believed it, so the red guide was
 * painted 19 units *inside* the hexagon's outline — two and a half times the
 * whole snap radius, and no amount of careful dragging could make the line meet
 * the artwork. The renderer and the sync manager both measure the path; this is
 * the third copy of that rule and the one that had never been told.
 */
export function getObjectExtentFromProps(
    type: ObjectType,
    props: Partial<ObjectProps>,
): ObjectExtent {
    if (type === 'text') {
        return { ...measureTextSize(props), ...CENTRED };
    }

    if (type === 'shape') {
        const drawn = getCombinedShapeBounds(getShapePaths(props));
        return {
            // An explicit width still wins: a transform handle writes one, and
            // it is what the object was stretched to.
            width: authoredDimension(props.width, drawn.width, DEFAULT_OBJECT_SIZE),
            height: authoredDimension(props.height, drawn.height, DEFAULT_OBJECT_SIZE),
            offsetX: (drawn.minX + drawn.maxX) / 2,
            offsetY: (drawn.minY + drawn.maxY) / 2,
        };
    }

    return {
        width: authoredDimension(props.width, props.size, DEFAULT_OBJECT_SIZE),
        height: authoredDimension(props.height, props.size, DEFAULT_OBJECT_SIZE),
        ...CENTRED,
    };
}
