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
 * Where a set of objects sits, for deciding a new group's pivot.
 *
 * Deliberately not `getClientRect`: the pivot has to be chosen from the scene's
 * resting state, before any Konva node for the group exists, and it has to be
 * reproducible in a test without a canvas. Rotation is ignored for the same
 * reason a bounding box is the wrong tool for hit testing — the centre of the
 * unrotated extents is what reads as "the middle of these objects".
 */
import type { ObjectProps, Point, SceneObject, SizeMeasure } from '@/engine/Types';
import { getObjectSizeFromProps } from './objectSize';
import { getCombinedShapeBounds, getShapePaths } from '../shape/shape';
import { getDescendantIds, isRenderable } from '../scene/objectHierarchy';
import { applyMatrix, type Matrix2D } from './groupTransform';
import { parentWorldMatrix, parentWorldMatrixWithin } from './objectSpace';

export interface Bounds {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
}

/** A degenerate box at the origin, for a set with nothing measurable in it. */
const EMPTY_BOUNDS: Bounds = { minX: 0, minY: 0, maxX: 0, maxY: 0 };

/**
 * The resting state an object was authored at.
 *
 * `props` is whatever the playhead is currently showing, so measuring it would
 * bake an animated position into a group's pivot permanently. `baseProps` is
 * the value the animation stack chains from, which is the one that means
 * "where this object lives".
 */
function restingProps(obj: SceneObject): ObjectProps {
    return obj.baseProps ?? obj.props;
}

/**
 * The box one object occupies, in its parent coordinate frame.
 *
 * Shapes are the exception the rest of the editor also has to special-case:
 * their path points are relative to a `(0,0)` origin rather than to the
 * object's centre, so their extents come from the path and are then offset.
 */
export function getObjectBounds(obj: SceneObject, measure: SizeMeasure = getObjectSizeFromProps): Bounds {
    const props = restingProps(obj);
    const x = props.x ?? 0;
    const y = props.y ?? 0;

    const scale = props.scale ?? 1;

    if (obj.type === 'shape') {
        // Scaled, like everything else. This branch measured the raw path and
        // the one below it multiplied — so a shape at 2x measured half the size
        // it is drawn, while the renderer, the snapper and `shapeTransform` all
        // agreed on the other answer. This is the extent `anchorShift` is given
        // for a group, so a group holding a scaled shape put its anchor on an
        // outline nobody could see, and the anchor — whose whole specification
        // is that it does not move — drifted.
        const shape = getCombinedShapeBounds(getShapePaths(props));
        return {
            minX: x + shape.minX * scale,
            minY: y + shape.minY * scale,
            maxX: x + shape.maxX * scale,
            maxY: y + shape.maxY * scale,
        };
    }

    const { width, height } = measure(obj.type, props);
    const halfWidth = (width * scale) / 2;
    const halfHeight = (height * scale) / 2;
    return { minX: x - halfWidth, minY: y - halfHeight, maxX: x + halfWidth, maxY: y + halfHeight };
}

/** Transforms an axis-aligned box through a 2D matrix into a new axis-aligned bounding box. */
export function transformBounds(box: Bounds, matrix: Matrix2D): Bounds {
    const p1 = applyMatrix(matrix, { x: box.minX, y: box.minY });
    const p2 = applyMatrix(matrix, { x: box.maxX, y: box.minY });
    const p3 = applyMatrix(matrix, { x: box.minX, y: box.maxY });
    const p4 = applyMatrix(matrix, { x: box.maxX, y: box.maxY });
    return {
        minX: Math.min(p1.x, p2.x, p3.x, p4.x),
        minY: Math.min(p1.y, p2.y, p3.y, p4.y),
        maxX: Math.max(p1.x, p2.x, p3.x, p4.x),
        maxY: Math.max(p1.y, p2.y, p3.y, p4.y),
    };
}

/** The smallest box containing all of them, or a zero box for none. */
export function unionBounds(boxes: readonly Bounds[]): Bounds {
    if (boxes.length === 0) return EMPTY_BOUNDS;

    return boxes.reduce((union, box) => ({
        minX: Math.min(union.minX, box.minX),
        minY: Math.min(union.minY, box.minY),
        maxX: Math.max(union.maxX, box.maxX),
        maxY: Math.max(union.maxY, box.maxY),
    }));
}

/**
 * The box a set of objects occupies, following groups down to what they hold.
 *
 * A group has no geometry of its own, so measuring one means measuring its
 * contents; anything that draws nothing at all contributes nothing.
 */
export function getBoundsOfObjects(
    objects: readonly SceneObject[],
    ids: readonly string[],
    /**
     * How a member's size is measured. Overridable so the engine can ask
     * without reaching for the Konva text layout it has no access to.
     */
    measure: SizeMeasure = getObjectSizeFromProps,
): Bounds {
    const measured = new Set<string>();
    for (const id of ids) {
        measured.add(id);
        for (const descendantId of getDescendantIds(objects, id)) measured.add(descendantId);
    }

    return unionBounds(
        objects
            .filter(obj => measured.has(obj.id) && isRenderable(obj))
            .map(obj => {
                const localBox = getObjectBounds(obj, measure);
                const matrix = parentWorldMatrix(objects, obj.id);
                return transformBounds(localBox, matrix);
            }),
    );
}

/** The centre a new group turns about: the middle of what it will contain. */
export function getGroupPivot(
    objects: readonly SceneObject[],
    memberIds: readonly string[],
): Point {
    const box = getBoundsOfObjects(objects, memberIds);
    return { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };
}

/**
 * The box a group's own contents occupy, in the group's own frame — as if the
 * group itself carried no transform at all.
 *
 * `getBoundsOfObjects` answers "where is this on the canvas", which is what
 * folding an *existing* group into a new one needs: the new group's frame is
 * whatever its members already sit in, so an existing member group's own
 * transform belongs in the answer. This answers a different question — where
 * a group's children sit *before* that group's own transform is applied — for
 * the callers that go on to compose the group's own transform themselves:
 * `groupTiltPivot`'s vanishing point, a group's recentred pivot, and an
 * animation's anchor all combine this with `groupId`'s own props afterwards.
 * Measuring `groupId`'s pose into this box as well would count it twice, and
 * worse, would move the answer under an ordinary drag, rotate or resize of the
 * group — which is exactly the movement each of those exists to be immune to.
 */
export function getGroupContentBounds(
    objects: readonly SceneObject[],
    groupId: string,
    measure: SizeMeasure = getObjectSizeFromProps,
): Bounds {
    const descendantIds = new Set(getDescendantIds(objects, groupId));

    return unionBounds(
        objects
            .filter(obj => descendantIds.has(obj.id) && isRenderable(obj))
            .map(obj => {
                const localBox = getObjectBounds(obj, measure);
                const matrix = parentWorldMatrixWithin(objects, obj.id, groupId);
                return transformBounds(localBox, matrix);
            }),
    );
}

/** The centre of a group's own contents, in the group's own frame. See {@link getGroupContentBounds}. */
export function getGroupContentPivot(
    objects: readonly SceneObject[],
    groupId: string,
    measure: SizeMeasure = getObjectSizeFromProps,
): Point {
    const box = getGroupContentBounds(objects, groupId, measure);
    return { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };
}
