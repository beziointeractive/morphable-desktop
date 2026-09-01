/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { ObjectProps, Point } from '@/engine/Types';
import {
    applyMatrix,
    composeGroupMatrix,
    groupScaleX,
    groupScaleY,
    type Matrix2D,
} from '../spatial/groupTransform';

/**
 * Moving a child out of a group without changing what it does.
 *
 * A member's coordinates are group-local: the group node's transform composes
 * over them, so the object on screen is at the group's frame applied to the
 * child's own numbers. Dissolving the group takes that frame away, so every
 * number the child holds in it has to be rewritten into the frame above.
 *
 * `bakeGroupTransform` already does this for the child's resting position, and
 * that is the whole of what ungroup used to rewrite — so nothing moved at the
 * moment of ungrouping and everything moved afterwards. A box at group-local
 * x=0 with a move to x=400, inside a group dragged 200 to the right, travels
 * 200→600 on screen; ungrouped, its baseline became 200 and its target stayed
 * 400, so the same move now travels 200→400. Half the distance, and the end in
 * the wrong place. A waypoint path or a Bézier curve drawn around a logo ends
 * up running beside it instead of around it, and the document saves that way.
 *
 * What is rewritten, and what deliberately is not:
 *
 *   x, y            travel together, through the group's matrix — a rotated
 *                   group turns a horizontal move into a diagonal one, which
 *                   axis-at-a-time arithmetic cannot express.
 *   rotate          plus the group's rotation.
 *   scale           times the group's, evenly.
 *   scaleX, scaleY  times each axis, for a nested group that has them.
 *   opacity         times the group's, because opacity composes by product.
 *
 *   skewX, skewY    UNCHANGED. A rotation and an even scale commute with the
 *                   child's own shear, so the composed shear is unaltered.
 *   pivotX, pivotY  UNCHANGED. The pivot is a point in the child's own drawing
 *                   space, which the group's frame does not touch.
 *   width, height,  UNCHANGED. These are drawing-space lengths; the size change
 *   size, fontSize, a scaled group imposes is carried by the child's `scale`,
 *   strokeWidth     not by rewriting what it is a drawing of.
 */

/** The group's frame, in the pieces a rebase needs. */
export interface GroupRebase {
    matrix: Matrix2D;
    rotate: number;
    scaleX: number;
    scaleY: number;
    /** One factor for `scale`, which has no axes to keep apart. */
    uniformScale: number;
    opacity: number;
}

/** The frame a dissolved group was imposing on its children. */
export function groupRebase(groupProps: Partial<ObjectProps>): GroupRebase {
    const scaleX = groupScaleX(groupProps);
    const scaleY = groupScaleY(groupProps);

    return {
        matrix: composeGroupMatrix(groupProps),
        rotate: groupProps.rotate ?? 0,
        scaleX,
        scaleY,
        // The even factor a non-uniform group still has to offer `scale`. Its
        // area is preserved, which is the least wrong single number available.
        uniformScale: scaleX === scaleY ? scaleX : Math.sqrt(Math.abs(scaleX * scaleY)),
        opacity: groupProps.opacity ?? 1,
    };
}

/** A point moved out of the group's frame into the one above it. */
export function rebasePoint(rebase: GroupRebase, point: Point): Point {
    return applyMatrix(rebase.matrix, point);
}

/** Every point of a waypoint or Bézier path, moved out of the group's frame. */
export function rebasePoints(rebase: GroupRebase, points: readonly Point[]): Point[] {
    return points.map(point => rebasePoint(rebase, point));
}

/**
 * One animation target — a `to` or an authored `from` — in the frame above.
 *
 * Only the keys the target actually names. A target naming `x` alone must not
 * acquire a `y`: that would pin an axis the animation deliberately left free,
 * which is the rule `Runtime.transformObject` already states for the same
 * reason. But `x` and `y` have to be rewritten *together* when both are there,
 * because a rotated group turns a change in one into a change in both.
 *
 * `resolved` supplies the other axis when a target names only one of them: the
 * value the animation would actually reach, which is the object's own baseline
 * for the axis it does not mention. Without it a rotated group would rebase the
 * named axis against an origin the object was never at.
 */
export function rebaseTarget(
    rebase: GroupRebase,
    target: Partial<ObjectProps>,
    resolved: Partial<ObjectProps> = {},
): Partial<ObjectProps> {
    const out: Partial<ObjectProps> = { ...target };
    const namesX = typeof target.x === 'number';
    const namesY = typeof target.y === 'number';

    if (namesX || namesY) {
        const moved = rebasePoint(rebase, {
            x: (namesX ? target.x : resolved.x) ?? 0,
            y: (namesY ? target.y : resolved.y) ?? 0,
        });
        if (namesX) out.x = moved.x;
        if (namesY) out.y = moved.y;
    }

    if (typeof target.rotate === 'number') out.rotate = target.rotate + rebase.rotate;
    if (typeof target.scale === 'number') out.scale = target.scale * rebase.uniformScale;
    if (typeof target.scaleX === 'number') out.scaleX = target.scaleX * rebase.scaleX;
    if (typeof target.scaleY === 'number') out.scaleY = target.scaleY * rebase.scaleY;
    if (typeof target.opacity === 'number') out.opacity = target.opacity * rebase.opacity;

    return out;
}

/**
 * Whether a group imposes anything on its children at all.
 *
 * An identity group is the common case — one made and never moved — and it
 * costs nothing to say so, which keeps every animation in an untouched
 * document byte-identical through a group and an ungroup.
 */
export function rebaseChangesAnything(rebase: GroupRebase): boolean {
    const [a, b, c, d, e, f] = rebase.matrix;
    const identityMatrix = a === 1 && b === 0 && c === 0 && d === 1 && e === 0 && f === 0;

    return !identityMatrix || rebase.rotate !== 0 || rebase.opacity !== 1
        || rebase.uniformScale !== 1 || rebase.scaleX !== 1 || rebase.scaleY !== 1;
}
