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
 * Converting between what an object stores and where it is drawn.
 *
 * A member of a group stores its position in the group's frame, and Konva
 * composes the two on its way down the tree. The overlays are not inside that
 * group node — the motion path, the ghost preview and the anchor marker all
 * live in a layer of their own above the scene — so they have to compose it
 * themselves. Without this they draw a member at its stored coordinates, which
 * is wherever the group's transform put it before the group last moved: the
 * object's position from before it was grouped.
 */
import type { ObjectProps, Point, SceneObject } from '@/engine/Types';
import { getAncestorIds, objectById } from '../scene/objectHierarchy';
import {
    applyMatrix,
    composeWorldMatrix,
    IDENTITY_MATRIX,
    invertMatrix,
    type Matrix2D,
} from './groupTransform';

/** Every group above an object, outermost first, as it was authored. */
export function ancestorGroupProps(
    objects: readonly SceneObject[],
    id: string,
): Partial<ObjectProps>[] {
    return ancestorChain(objects, id)
        // Authored rather than evaluated: an overlay reading the frame a group
        // is animating through would slide about as the playhead moved, which
        // is the drift motion paths were fixed for.
        .map(obj => obj.baseProps ?? obj.props);
}

/**
 * The same chain, as it is currently drawn.
 *
 * The opposite choice from `ancestorGroupProps`, and correct for the opposite
 * reason: a snap target is a thing on screen the user is aiming at. Reading the
 * authored transform would offer a box where the group is *not* while an
 * animation is moving it, which is exactly the complaint against reading stored
 * coordinates in the first place.
 */
export function liveAncestorGroupProps(
    objects: readonly SceneObject[],
    id: string,
): Partial<ObjectProps>[] {
    return ancestorChain(objects, id).map(obj => obj.props);
}

function ancestorChain(objects: readonly SceneObject[], id: string): SceneObject[] {
    // Through the shared index, not `find`: this runs once per object per snap
    // pass, and a scan per ancestor made measuring a scene quadratic twice over.
    return getAncestorIds(objects, id)
        .map(ancestorId => objectById(objects, ancestorId))
        .filter((obj): obj is SceneObject => obj !== undefined);
}

/** The transform the groups above an object apply to it, as authored. */
export function parentWorldMatrix(objects: readonly SceneObject[], id: string): Matrix2D {
    return composeWorldMatrix(ancestorGroupProps(objects, id));
}

/**
 * The transform the groups between `ancestorId` and `id` apply, excluding
 * `ancestorId`'s own transform.
 *
 * `parentWorldMatrix` answers where `id` is drawn on the stage. This answers
 * where `id` sits inside `ancestorId`'s own content — the frame a group's
 * pivot, tilt and animation anchors are all measured in, because each of
 * those is composed with `ancestorId`'s transform afterwards. Folding that
 * transform into the measurement as well would count it twice, and worse,
 * would make the measurement move under an ordinary drag, rotate or resize of
 * `ancestorId` itself — which is exactly the movement a pivot exists to be
 * immune to.
 *
 * Falls back to the full chain when `ancestorId` is not among `id`'s
 * ancestors. That should not happen for a caller that found `id` by walking
 * `ancestorId`'s own descendants, but composing everything is the safer
 * default over composing nothing if that assumption is ever wrong.
 */
export function parentWorldMatrixWithin(
    objects: readonly SceneObject[],
    id: string,
    ancestorId: string,
): Matrix2D {
    const chain = ancestorChain(objects, id);
    const index = chain.findIndex(obj => obj.id === ancestorId);
    const within = index === -1 ? chain : chain.slice(index + 1);
    return composeWorldMatrix(within.map(obj => obj.baseProps ?? obj.props));
}

/** The transform the groups above an object apply to it, as currently drawn. */
export function liveParentWorldMatrix(objects: readonly SceneObject[], id: string): Matrix2D {
    return composeWorldMatrix(liveAncestorGroupProps(objects, id));
}

/** Both directions between an object's own frame and the stage. */
export interface ObjectSpace {
    /** A stored point, where it is drawn. */
    toScene(point: Point): Point;
    /** A point picked on the stage, as the object would store it. */
    toLocal(point: Point): Point;
    /** How far a stored displacement carries on the stage. */
    sceneDelta(delta: Point): Point;
}

/**
 * The authored frame: what the document says, not what the playhead is showing.
 *
 * For an overlay that draws the document — the motion path, the anchor marker —
 * this is the right one, and reading the evaluated frame is the drift those
 * overlays were fixed for.
 *
 * It is the wrong one for a *gesture*. See {@link liveObjectSpace}.
 */
export function objectSpace(objects: readonly SceneObject[], id: string): ObjectSpace {
    return spaceThrough(parentWorldMatrix(objects, id));
}

/**
 * The frame the object is actually drawn in.
 *
 * A node's position is composed by Konva with its parents' **current**
 * transform, so this is the only frame in which a point on the stage and a
 * point on a node mean the same thing. Anything driven by the pointer wants
 * this one: where the cursor is, what it is being matched against, and what
 * gets written back onto the node are all statements about the picture.
 *
 * The drag path used the authored frame at one end and the live frame at the
 * other. They are equal until a group carries an animation — `MoveObjectsCommand`
 * writes `baseProps` and `props` together — so for a static group the two are
 * the same matrix and nothing showed. Park the playhead where a group's Move
 * animation has applied, drill in and drag a member, and the cursor is reported
 * at the group's *authored* position while every box it is matched against sits
 * at the drawn one: the member snaps to guides that appear the animation's whole
 * offset away from it, and refuses the neighbour it is being aimed at.
 */
export function liveObjectSpace(objects: readonly SceneObject[], id: string): ObjectSpace {
    return spaceThrough(liveParentWorldMatrix(objects, id));
}

/**
 * Where a member of a multi-selection lands when the grabbed node is dragged.
 *
 * A Konva node's displacement is quoted in its own parent's frame, and a
 * selection can span frames: drilling into a group and shift-clicking something
 * at the top level puts two objects with different parents in one gesture. Every
 * branch of the drag added the grabbed node's raw delta straight into the other
 * members' local coordinates, so a member of a 2x group moved twice as far as
 * the pointer and flew away from the selection — and under a rotated group it
 * moved along the group's axes instead of the pointer's, i.e. sideways. Drag-end
 * reads the position back off the node, so the drift was committed.
 *
 * The delta is carried into scene space once, on the node that was actually
 * grabbed, and handed to each member in the member's own frame. `sceneShift` is
 * a further scene-space correction — what a snap decided — applied the same way.
 */
export function placeDraggedMember(
    objects: readonly SceneObject[],
    grabbedId: string,
    memberId: string,
    memberStart: Point,
    rawDelta: Point,
    sceneShift: Point = { x: 0, y: 0 },
): Point {
    const carried = liveObjectSpace(objects, grabbedId).sceneDelta(rawDelta);
    const space = liveObjectSpace(objects, memberId);
    const resting = space.toScene(memberStart);

    return space.toLocal({
        x: resting.x + carried.x + sceneShift.x,
        y: resting.y + carried.y + sceneShift.y,
    });
}

function spaceThrough(world: Matrix2D): ObjectSpace {
    // A group scaled to nothing has no inverse, and leaving the point alone is
    // the only answer that does not hand the caller NaN coordinates.
    const inverse = invertMatrix(world) ?? IDENTITY_MATRIX;
    const origin = applyMatrix(world, { x: 0, y: 0 });

    return {
        toScene: point => applyMatrix(world, point),
        toLocal: point => applyMatrix(inverse, point),
        sceneDelta: delta => {
            const moved = applyMatrix(world, delta);
            return { x: moved.x - origin.x, y: moved.y - origin.y };
        },
    };
}
