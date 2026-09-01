/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { Point, SceneObject } from '@/engine/Types';
import { getAncestorIds } from '../scene/objectHierarchy';
import { getGroupContentBounds, getGroupContentPivot } from './groupBounds';
import { getObjectSizeFromProps } from './objectSize';
import { anchorOffset, objectAnchor } from './anchorPoint';
import { hasTilt, tiltOf, type Homography } from './perspective3d';

/**
 * A group's 3D tilt, and where it turns about.
 *
 * A group draws nothing itself, so its tilt reaches the canvas through its
 * children — see `WARP_ATTR` in `perspectiveRender`. What it needs from this
 * side is a matrix and a centre, and the centre is the interesting half.
 */

/**
 * The point a group's tilt turns about, in the group's own child space.
 *
 * The centre of what the group contains, and deliberately **not** the stored
 * `pivotX`/`pivotY`. Those are rewritten from `node.offsetX()` by
 * `syncGroupToRuntime` on every transformer gesture — `renormalisePivot` exists
 * to make that harmless for a rotation, and it is harmless, because moving a
 * rotation's centre and compensating the position leaves the same picture. It is
 * not harmless here: this pivot is the vanishing point, so a resize would
 * silently re-aim the perspective.
 *
 * `getGroupContentPivot` measures members' resting coordinates in the group's
 * own frame, excluding the group's own transform, so this is the same point
 * before and after any gesture on the group itself.
 */
export function groupTiltPivot(
    objects: readonly SceneObject[],
    group: SceneObject,
): Point {
    const centre = getGroupContentPivot(objects, group.id);
    const anchor = objectAnchor(group.props);
    if (!anchor) return centre;

    // `anchorOffset`'s group branch answers `boundsCorner - pivotX/pivotY`, and
    // a group's drawing origin *is* that stored pivot — so adding it back
    // cancels it and leaves the corner of the members' own extent. Which is the
    // point: the stored pivot is rewritten by `syncGroupToRuntime` on every
    // transformer gesture, and the vanishing point must not follow it.
    //
    // Written out rather than routed through `tiltAnchorOffset` because the
    // origin that cancels is the stored pivot, not a Konva node offset, and
    // spelling the cancellation out is what makes it checkable.
    const bounds = getGroupContentBounds(objects, group.id, getObjectSizeFromProps);
    const offset = anchorOffset(
        'group',
        anchor,
        group.props,
        getObjectSizeFromProps,
        bounds,
    );
    // Declined for a group with no stored pivot, where the centre is the honest
    // answer and not a corner measured from nothing.
    if (!offset) return centre;

    return {
        x: (group.props.pivotX ?? 0) + offset.x,
        y: (group.props.pivotY ?? 0) + offset.y,
    };
}

/** The map a group tilts its contents through, or null where it has no tilt. */
export function groupWarp(
    objects: readonly SceneObject[],
    group: SceneObject,
): Homography | null {
    if (group.type !== 'group') return null;
    return tiltOf(group.props, groupTiltPivot(objects, group));
}

/**
 * Whether anything above this object tilts it.
 *
 * Asked by everything that draws *beside* an object rather than as part of it —
 * path handles, the anchor marker, the ghost preview. Those are placed through
 * an affine chain, which cannot reproduce a tilt, so they would sit where the
 * object is not. They stand down instead.
 */
export function hasTiltedAncestor(objects: readonly SceneObject[], id: string): boolean {
    return getAncestorIds(objects, id).some(ancestorId => {
        const ancestor = objects.find(o => o.id === ancestorId);
        return !!ancestor && ancestor.type === 'group' && hasTilt(ancestor.props);
    });
}
