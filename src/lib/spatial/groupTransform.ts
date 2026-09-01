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
 * The affine maths behind group transforms, kept free of Konva.
 *
 * Konva composes a node as `T(x,y) · R · K · S · T(-offset)` and multiplies
 * that down the ancestor chain. The same composition is reproduced here so the
 * rules can be exercised without a canvas, and so the one claim the whole
 * feature rests on — that an untransformed group is *exactly* the identity, not
 * approximately — can be asserted directly.
 */
import type { ObjectProps, ObjectType, Point } from '@/engine/Types';

/**
 * An affine transform as `[a, b, c, d, e, f]`, matching Konva's layout:
 * `x' = a·x + c·y + e`, `y' = b·x + d·y + f`.
 */
export type Matrix2D = readonly [number, number, number, number, number, number];

export const IDENTITY_MATRIX: Matrix2D = [1, 0, 0, 1, 0, 0];

/** Applies `second` after `first`, the same order as reading `first · second`. */
export function multiplyMatrix(first: Matrix2D, second: Matrix2D): Matrix2D {
    const [a1, b1, c1, d1, e1, f1] = first;
    const [a2, b2, c2, d2, e2, f2] = second;
    return [
        a1 * a2 + c1 * b2,
        b1 * a2 + d1 * b2,
        a1 * c2 + c1 * d2,
        b1 * c2 + d1 * d2,
        a1 * e2 + c1 * f2 + e1,
        b1 * e2 + d1 * f2 + f1,
    ];
}

export function applyMatrix(m: Matrix2D, point: Point): Point {
    return {
        x: m[0] * point.x + m[2] * point.y + m[4],
        y: m[1] * point.x + m[3] * point.y + m[5],
    };
}

/** The inverse, or null when the matrix collapses space and cannot be undone. */
export function invertMatrix(m: Matrix2D): Matrix2D | null {
    const [a, b, c, d, e, f] = m;
    const determinant = a * d - b * c;
    if (determinant === 0 || !Number.isFinite(determinant)) return null;

    return [
        d / determinant,
        -b / determinant,
        -c / determinant,
        a / determinant,
        (c * f - d * e) / determinant,
        (b * e - a * f) / determinant,
    ];
}

const DEGREES_TO_RADIANS = Math.PI / 180;

/**
 * How far a value may sit from its ideal and still count as that value.
 *
 * `isIdentityGroupTransform` below is exact, and correctly so: it reads the
 * numbers a group *stores*, and an untransformed group stores exactly zero and
 * exactly one. A composed matrix is a different question. Turning a group a full
 * circle leaves sin(2*pi) at about -2.4e-16, so an exact test on the composed
 * result reported the group as transformed and switched its snapping off
 * permanently, with nothing to say why and no way to get it back.
 */
export const TRANSFORM_EPSILON = 1e-9;

/** Whether a composed matrix leaves everything exactly where it was. */
export function isIdentityMatrix(m: Matrix2D): boolean {
    return m.every((value, index) => Math.abs(value - IDENTITY_MATRIX[index]) <= TRANSFORM_EPSILON);
}

/**
 * Whether an angle is a whole number of turns from upright.
 *
 * Tolerant for the same reason as `isIdentityMatrix`: a handle dragged back to
 * where it started lands on 359.99999999999994, not on 360.
 */
export function isWholeTurn(degrees: number): boolean {
    const wrapped = ((degrees % 360) + 360) % 360;
    return wrapped <= TRANSFORM_EPSILON || 360 - wrapped <= TRANSFORM_EPSILON;
}

/** A group's horizontal scale, falling back to the shared uniform factor. */
export function groupScaleX(props: Partial<ObjectProps>): number {
    return props.scaleX ?? props.scale ?? 1;
}

export function groupScaleY(props: Partial<ObjectProps>): number {
    return props.scaleY ?? props.scale ?? 1;
}

/**
 * The transform a group applies to everything inside it.
 *
 * Built term by term rather than as one expression so the order matches
 * Konva's and stays checkable against it.
 */
export function composeGroupMatrix(props: Partial<ObjectProps>): Matrix2D {
    const x = props.x ?? 0;
    const y = props.y ?? 0;
    const pivotX = props.pivotX ?? x;
    const pivotY = props.pivotY ?? y;
    const radians = (props.rotate ?? 0) * DEGREES_TO_RADIANS;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    const sx = groupScaleX(props);
    const sy = groupScaleY(props);

    const translate: Matrix2D = [1, 0, 0, 1, x, y];
    const rotateScale: Matrix2D = [cos * sx, sin * sx, -sin * sy, cos * sy, 0, 0];
    const toPivot: Matrix2D = [1, 0, 0, 1, -pivotX, -pivotY];

    return multiplyMatrix(multiplyMatrix(translate, rotateScale), toPivot);
}

/**
 * The linear part of any node's transform — `R · K · S`, the whole of Konva's
 * composition bar the translation and the offset.
 *
 * `composeGroupMatrix` above deliberately omits the skew term, because a group
 * never carries one. Anchored animations do: an anchor has to stay put under a
 * skew as much as under a rotation, so the term is filled in here rather than
 * approximated away.
 *
 * The identity is exact, not near: at zero rotation, zero skew and unit scale
 * every factor below is exactly 1 or 0, so an unanimated object's correction
 * subtracts to a true zero rather than to a rounding error that would creep
 * across a long export.
 */
export function composeLinearTransform(
    props: Partial<ObjectProps>,
    options: { uniformScale?: boolean } = {},
): Matrix2D {
    const radians = (props.rotate ?? 0) * DEGREES_TO_RADIANS;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);

    // Props hold skew in degrees; Konva takes the tangent, and the renderer
    // converts exactly this way before handing the node over.
    const kx = props.skewX ? Math.tan(props.skewX * DEGREES_TO_RADIANS) : 0;
    const ky = props.skewY ? Math.tan(props.skewY * DEGREES_TO_RADIANS) : 0;

    // Everything but a group scales uniformly through `scale`; per-axis scale
    // is a group-only property.
    const sx = options.uniformScale === false ? groupScaleX(props) : (props.scale ?? 1);
    const sy = options.uniformScale === false ? groupScaleY(props) : (props.scale ?? 1);

    const rotate: Matrix2D = [cos, sin, -sin, cos, 0, 0];
    const skew: Matrix2D = [1, ky, kx, 1, 0, 0];
    const scale: Matrix2D = [sx, 0, 0, sy, 0, 0];

    return multiplyMatrix(multiplyMatrix(rotate, skew), scale);
}

/**
 * The transform of a whole ancestor chain, outermost first.
 *
 * A member's stored position is expressed in its parent's frame, so this is
 * what converts it to scene coordinates.
 */
export function composeWorldMatrix(chain: readonly Partial<ObjectProps>[]): Matrix2D {
    return chain.reduce<Matrix2D>(
        (world, props) => multiplyMatrix(world, composeGroupMatrix(props)),
        IDENTITY_MATRIX,
    );
}

/**
 * The same transform as the attributes Konva reads it from.
 *
 * Position and pivot stay separate props deliberately — see
 * `createGroupTransform` — so this is the one place that knows a group's
 * stored fields map onto `offsetX`/`offsetY` and `rotation`. Both the node
 * that draws a group and the overlay that has to reproduce its frame read it
 * from here.
 */
export function groupNodeAttrs(props: Partial<ObjectProps>) {
    return {
        x: props.x ?? 0,
        y: props.y ?? 0,
        offsetX: props.pivotX ?? props.x ?? 0,
        offsetY: props.pivotY ?? props.y ?? 0,
        rotation: props.rotate ?? 0,
        scaleX: groupScaleX(props),
        scaleY: groupScaleY(props),
    };
}

/**
 * Whether a group leaves its contents exactly where they were.
 *
 * This is the invariant that lets a group be introduced into an existing scene
 * without moving a pixel, so it is a property worth naming and asserting rather
 * than an accident of the numbers.
 */
export function isIdentityGroupTransform(props: Partial<ObjectProps>): boolean {
    return (props.x ?? 0) === (props.pivotX ?? props.x ?? 0)
        && (props.y ?? 0) === (props.pivotY ?? props.y ?? 0)
        && (props.rotate ?? 0) === 0
        && groupScaleX(props) === 1
        && groupScaleY(props) === 1
        && (props.opacity ?? 1) === 1
        && (props.skewX ?? 0) === 0
        && (props.skewY ?? 0) === 0;
}

/** The props a freshly created group carries, pivoted on its members' centre. */
export function createGroupTransform(pivot: Point): Partial<ObjectProps> {
    // x and y are assigned from the same value the pivot uses, deliberately:
    // computing the centre twice risks the two rounding apart, and the identity
    // above holds only while they are equal.
    return {
        x: pivot.x,
        y: pivot.y,
        pivotX: pivot.x,
        pivotY: pivot.y,
        rotate: 0,
        scale: 1,
        scaleX: 1,
        scaleY: 1,
        opacity: 1,
        skewX: 0,
        skewY: 0,
    };
}

/**
 * Where a group must sit for a moved pivot to render identically.
 *
 * A transformer rotates a node by writing rotation and position, never the
 * pivot, so after a rotation the stored pivot no longer describes the centre a
 * later animation should turn about. Recentring it has to move the position by
 * the same transform, or the group jumps.
 */
export function renormalisePivot(local: Matrix2D, newPivot: Point): Point {
    return applyMatrix(local, newPivot);
}

/**
 * Folds a group's transform into one of its children, for dissolving a group.
 *
 * Exact for any rotation with a uniform scale. A group scaled unevenly cannot
 * be dissolved exactly — a member carries one scale factor and would need a
 * shear to express the difference — so the two axes are reconciled to the
 * factor that preserves area, and the member ends up close rather than equal.
 */
export function bakeGroupTransform(
    groupProps: Partial<ObjectProps>,
    childProps: Partial<ObjectProps>,
): Partial<ObjectProps> {
    const matrix = composeGroupMatrix(groupProps);
    const moved = applyMatrix(matrix, { x: childProps.x ?? 0, y: childProps.y ?? 0 });
    const sx = groupScaleX(groupProps);
    const sy = groupScaleY(groupProps);
    const uniform = sx === sy ? sx : Math.sqrt(Math.abs(sx * sy));

    return {
        x: moved.x,
        y: moved.y,
        rotate: (childProps.rotate ?? 0) + (groupProps.rotate ?? 0),
        scale: (childProps.scale ?? 1) * uniform,
        opacity: (childProps.opacity ?? 1) * (groupProps.opacity ?? 1),
    };
}

/**
 * Whether the group's matrix was ever composed over this child.
 *
 * The question is where the child is *mounted*, not whether it draws. Every
 * member is rendered inside the group's container except an audio track, whose
 * icon the editor mounts in a separate overlay pass so that it cannot be buried
 * by the artwork beside it — which also means the group's transform never
 * reached it.
 *
 * The distinction matters because "draws nothing" and "was never transformed"
 * pick out different sets, and using the first for the second is a bug in both
 * directions: it is right about audio and wrong about a nested group, which
 * draws no pixels of its own and is nonetheless mounted inside its parent with
 * its entire subtree under it.
 */
export function receivesGroupTransform(child: { type: ObjectType }): boolean {
    return child.type !== 'audio';
}

/**
 * Folds a group's transform into a nested group.
 *
 * A group carries its scale per axis — `createGroupTransform` writes `scaleX`
 * and `scaleY` on every group the editor builds, and the transformer stretches
 * a group per axis — so the uniform factor `bakeGroupTransform` produces is not
 * merely lossy here, it is *unread*: `groupScaleX` prefers `scaleX`, finds the
 * 1 written at creation, and the outer group's scale disappears entirely.
 *
 * Composing per axis is exact for a uniform outer scale at any rotation, and
 * exact for an uneven one while the inner group is unrotated. The remaining
 * case — an uneven scale around a rotated child — needs a shear that no group
 * can carry, and is the same approximation `bakeGroupTransform` documents.
 */
export function bakeGroupIntoGroup(
    groupProps: Partial<ObjectProps>,
    childProps: Partial<ObjectProps>,
): Partial<ObjectProps> {
    const moved = applyMatrix(composeGroupMatrix(groupProps), {
        x: childProps.x ?? 0,
        y: childProps.y ?? 0,
    });
    const scaleX = groupScaleX(childProps) * groupScaleX(groupProps);
    const scaleY = groupScaleY(childProps) * groupScaleY(groupProps);

    return {
        x: moved.x,
        y: moved.y,
        rotate: (childProps.rotate ?? 0) + (groupProps.rotate ?? 0),
        scaleX,
        scaleY,
        // Kept in step with the pair above, as `createGroupTransform` keeps
        // them, so nothing reading the uniform field alone sees a stale 1.
        scale: scaleX === scaleY ? scaleX : Math.sqrt(Math.abs(scaleX * scaleY)),
        opacity: (childProps.opacity ?? 1) * (groupProps.opacity ?? 1),
    };
}

/**
 * What a child keeps when the group around it is dissolved.
 *
 * Nothing at all, for a child the group was never transforming. An audio track
 * is a member of the group — the panel shows it there, and deleting the group
 * takes it — but its icon is mounted outside the group's container, so the
 * group's matrix was never composed over it. Baking that matrix in on the way
 * out therefore applied a transform the object had never received: group a
 * shape with a track, drag the group 500px right so the shape moves and the
 * icon does not, then ungroup — and the icon jumps 500px to a place it has
 * never been, in a step named "Ungroup".
 *
 * Group and ungroup are meant to be inverses. Grouping writes only a `groupId`,
 * because a new group's transform is the identity; so for anything the group
 * does not draw, ungrouping has nothing to give back.
 *
 * A nested group takes the other branch: it is inside the container, it does
 * receive the matrix, and it needs the per-axis bake rather than the member one.
 */
export function bakedChildProps(
    groupProps: Partial<ObjectProps>,
    child: { type: ObjectType },
    childProps: Partial<ObjectProps>,
): Partial<ObjectProps> {
    if (!receivesGroupTransform(child)) return {};
    if (child.type === 'group') return bakeGroupIntoGroup(groupProps, childProps);
    return bakeGroupTransform(groupProps, childProps);
}

/** Moves a scene-space point into a group's child frame. */
export function toGroupSpace(world: Matrix2D, point: Point): Point | null {
    const inverse = invertMatrix(world);
    return inverse ? applyMatrix(inverse, point) : null;
}

/**
 * The inverse of {@link bakedChildProps}: what a child must store to keep the
 * place it is in now, once a group's transform starts being applied to it.
 *
 * Restored after the Transformer-geometry work was reverted, because
 * `reparentRebase` is still wired in and needs it: moving between parents is
 * leaving one group and entering another, and the bake only covers the leaving
 * half.
 *
 * Nothing here is lossy where the bake is not — the same four fields, each
 * inverted. A group scaled to nothing has no inverse, and the position is left
 * alone in that case rather than becoming a pair of NaNs.
 */
export function unbakeGroupTransform(
    groupProps: Partial<ObjectProps>,
    childProps: Partial<ObjectProps>,
): Partial<ObjectProps> {
    const inverse = invertMatrix(composeGroupMatrix(groupProps));
    const local = inverse
        ? applyMatrix(inverse, { x: childProps.x ?? 0, y: childProps.y ?? 0 })
        : { x: childProps.x ?? 0, y: childProps.y ?? 0 };
    const sx = groupScaleX(groupProps);
    const sy = groupScaleY(groupProps);
    const uniform = sx === sy ? sx : Math.sqrt(Math.abs(sx * sy));
    const groupOpacity = groupProps.opacity ?? 1;

    return {
        x: local.x,
        y: local.y,
        rotate: (childProps.rotate ?? 0) - (groupProps.rotate ?? 0),
        scale: uniform === 0 ? (childProps.scale ?? 1) : (childProps.scale ?? 1) / uniform,
        opacity: groupOpacity === 0 ? (childProps.opacity ?? 1) : (childProps.opacity ?? 1) / groupOpacity,
    };
}

/** The inverse of {@link bakeGroupIntoGroup}, for a group entering a group. */
export function unbakeGroupFromGroup(
    groupProps: Partial<ObjectProps>,
    childProps: Partial<ObjectProps>,
): Partial<ObjectProps> {
    const inverse = invertMatrix(composeGroupMatrix(groupProps));
    const local = inverse
        ? applyMatrix(inverse, { x: childProps.x ?? 0, y: childProps.y ?? 0 })
        : { x: childProps.x ?? 0, y: childProps.y ?? 0 };
    const parentX = groupScaleX(groupProps);
    const parentY = groupScaleY(groupProps);
    const scaleX = parentX === 0 ? groupScaleX(childProps) : groupScaleX(childProps) / parentX;
    const scaleY = parentY === 0 ? groupScaleY(childProps) : groupScaleY(childProps) / parentY;
    const groupOpacity = groupProps.opacity ?? 1;

    return {
        x: local.x,
        y: local.y,
        rotate: (childProps.rotate ?? 0) - (groupProps.rotate ?? 0),
        scaleX,
        scaleY,
        scale: scaleX === scaleY ? scaleX : Math.sqrt(Math.abs(scaleX * scaleY)),
        opacity: groupOpacity === 0 ? (childProps.opacity ?? 1) : (childProps.opacity ?? 1) / groupOpacity,
    };
}

/** {@link bakedChildProps} in reverse, dispatching on the same three cases. */
export function unbakedChildProps(
    groupProps: Partial<ObjectProps>,
    child: { type: ObjectType },
    childProps: Partial<ObjectProps>,
): Partial<ObjectProps> {
    if (!receivesGroupTransform(child)) return {};
    if (child.type === 'group') return unbakeGroupFromGroup(groupProps, childProps);
    return unbakeGroupTransform(groupProps, childProps);
}
