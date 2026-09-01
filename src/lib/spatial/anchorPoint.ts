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
 * Anchor points: where a transform animation pivots.
 *
 * An object renders about a fixed origin — the centre for every type but
 * `shape`, which uses its path's own origin. So a rotation always spun about
 * the middle and a resize always grew both ways at once. An anchor moves that
 * pivot without touching the renderer, by working out the translation that
 * holds the chosen point still and folding it into the object's position.
 *
 * Konva composes a node as `T(x,y) · R · K · S · T(-offset)`, so a point `p` in
 * the node's own drawing space lands at `(x,y) + L·(p - offset)` where
 * `L = R·K·S`. Writing `a` for the anchor's position relative to the offset,
 * the anchor sits at `(x,y) + L·a`. Holding that still across a change is the
 * whole feature:
 *
 *     Δ = L(before)·a(before) - L(after)·a(after)
 *
 * The translation is expressed in the node's parent space, which is where `x`
 * and `y` already live, so no ancestor chain has to be walked: holding the
 * anchor still in the parent's frame holds it still in every frame above.
 */
import type { AnchorPoint, ObjectProps, ObjectType, Point, SizeMeasure } from '@/engine/Types';
import { composeLinearTransform, applyMatrix } from './groupTransform';
import type { Bounds } from './groupBounds';
import { getCombinedShapeBounds, getShapePaths } from '../shape/shape';
import { hasOwnKey } from '../interaction/ownKey';
import { authoredDimension } from './objectSize';
import { applyHomography, readPerspective, tiltHomography } from './perspective3d';

/** No displacement: the node's own origin, which is where an unanchored tilt turns. */
const ORIGIN: Point = { x: 0, y: 0 };

/** The box an object with no declared size is assumed to pivot within. */
const DECLARED_SIZE_FALLBACK = 100;

/** Human-readable names, in the order the picker lists them. */
export const ANCHOR_LABELS: Record<AnchorPoint, string> = {
    'center': 'Center',
    'top-left': 'Top-Left',
    'top': 'Top',
    'top-right': 'Top-Right',
    'right': 'Right',
    'bottom-right': 'Bottom-Right',
    'bottom': 'Bottom',
    'bottom-left': 'Bottom-Left',
    'left': 'Left',
};

/**
 * Each anchor as a fraction of the object's box: (0,0) is the top-left corner,
 * (1,1) the bottom-right.
 */
const ANCHOR_FRACTION: Record<AnchorPoint, Point> = {
    'center': { x: 0.5, y: 0.5 },
    'top-left': { x: 0, y: 0 },
    'top': { x: 0.5, y: 0 },
    'top-right': { x: 1, y: 0 },
    'right': { x: 1, y: 0.5 },
    'bottom-right': { x: 1, y: 1 },
    'bottom': { x: 0.5, y: 1 },
    'bottom-left': { x: 0, y: 1 },
    'left': { x: 0, y: 0.5 },
};

/** The animation types where an anchor changes anything. */
export const ANCHORABLE_ANIM_TYPES: readonly string[] = [
    'scale',
    'rotate',
    'skew',
    'resize',
    /**
     * The 3D turn, and it earns its place on both halves.
     *
     * Its Z is the object's own `rotate`, applied by the node transform, which
     * this correction has always handled. Its X and Y are the drawn tilt, and
     * they reach it through `anchorThroughTilt`: the anchor is carried through
     * the tilt before the shift is measured, so the point that is held still is
     * the one the user can see rather than where it would have been lying flat.
     *
     * Distinct from the object's own anchor, which says where the
     * tilt turns and so where its vanishing point sits. This says which point
     * the animation holds still. The two compose: set them the same and the
     * shift is exactly nought, because the pivot is a fixed point of the map.
     */
    'rotate3d',
    // The compound types, whose target bag can carry any of the above alongside
    // a path.
    'direct',
    'waypoints',
    'bezier',
    /**
     * A movement, which hands the anchor a different job: on the types above
     * the anchor holds a point still while the body transforms, but a move
     * carries no transform to hold anything through. There the anchor names
     * the point that rides the path — the chosen corner lands on the target
     * the user pointed at, where the centre used to go. `anchorRideVector`
     * is its arithmetic, and the compound types share it: pinning the anchor
     * to the path holds it still across the transform too, so a compound
     * animation pivots about the very point it lands.
     */
    'move',
];

/**
 * Whether an anchor changes anything for this animation.
 *
 * A question about the animation alone: every object type has a pivot the
 * anchor can move, including a group, whose members' extent stands in for the
 * geometry it does not have itself.
 */
export function isAnchorable(animType: string | undefined): boolean {
    return !!animType && ANCHORABLE_ANIM_TYPES.includes(animType);
}

/** The object's declared size, with no measurement and so no Konva. */
const declaredSize: SizeMeasure = (_type, props) => ({
    width: authoredDimension(props.width, props.size, DECLARED_SIZE_FALLBACK),
    height: authoredDimension(props.height, props.size, DECLARED_SIZE_FALLBACK),
});

/**
 * The vector from a node's local origin to its anchor point.
 *
 * Null where the type has no anchor semantics, which the caller must treat as
 * "leave this object alone" rather than as a zero offset.
 */
export function anchorOffset(
    type: ObjectType,
    anchor: AnchorPoint,
    props: Partial<ObjectProps>,
    measure: SizeMeasure = declaredSize,
    /** A group's members' extent, in the group's own child coordinates. */
    bounds?: Bounds | null,
): Point | null {
    // Before the read, not on its result: an inherited member is truthy, so a
    // guard on the value let an inapplicable anchor through as a function.
    if (!hasOwnKey(ANCHOR_FRACTION, anchor)) return null;
    const fraction = ANCHOR_FRACTION[anchor];

    if (type === 'group') {
        // A group holds no geometry, so its extent is its members' — which the
        // caller measures and passes in, because reaching them means walking the
        // scene.
        if (!bounds) return null;

        // Its drawing origin is its stored pivot, so the anchor is measured from
        // there. The two compose rather than compete: an anchor sitting on the
        // pivot yields a zero offset and changes nothing, which is exactly the
        // case for a freshly made group, whose pivot is already the centre of
        // what it contains.
        //
        // The pivot must be stored rather than inferred from `x`. Falling back
        // to `x` — as the renderer does for a malformed group — would make the
        // offset depend on the very position this correction is about to move,
        // and the two would chase each other.
        if (props.pivotX === undefined || props.pivotY === undefined) return null;

        return {
            x: bounds.minX + fraction.x * (bounds.maxX - bounds.minX) - props.pivotX,
            y: bounds.minY + fraction.y * (bounds.maxY - bounds.minY) - props.pivotY,
        };
    }

    if (type === 'shape') {
        // A shape draws from a (0,0) origin with its geometry hung off it, so
        // the anchor is a point in that geometry rather than an offset from a
        // centre — and its bounds are not centred on the origin in general.
        const bounds = getCombinedShapeBounds(getShapePaths(props));
        return {
            x: bounds.minX + fraction.x * (bounds.maxX - bounds.minX),
            y: bounds.minY + fraction.y * (bounds.maxY - bounds.minY),
        };
    }

    // Every remaining type is centre-origin: the node's offset is half its
    // extent, so the anchor is measured from the middle outward. A circle
    // arrives at the same numbers by a different route — Konva ellipses are
    // natively centred and carry no offset at all — so it needs no case of its
    // own, and this is why.
    const { width, height } = measure(type, props);
    return {
        x: (fraction.x - 0.5) * width,
        y: (fraction.y - 0.5) * height,
    };
}

/**
 * The anchor an object carries, whatever it is called in the file it came from.
 *
 * The one place the current name and the one it had while it belonged only to
 * the 3D tilt are reconciled, so a document written by either draws the same.
 */
export function objectAnchor(props: Partial<ObjectProps>): AnchorPoint | undefined {
    return props.anchor ?? props.perspectiveAnchor;
}

/**
 * How far the 3D tilt's pivot sits from the node's own drawing origin.
 *
 * `anchorOffset` already answers exactly this question, relative to exactly this
 * origin; all this adds is the "absent means the origin" rule and a nought where
 * that helper declines. The origin itself is deliberately not added here — the
 * renderer has the node and can read its real offset, and a second computation
 * of it in this layer would be a per-type branch that could drift from Konva's.
 *
 * The two cases that matter come out right without a branch:
 *
 *   - A centre anchor on a centre-origin type gives `(0.5 - 0.5) * w`, which is
 *     bit-exactly nought, so the pivot is the node origin and every existing
 *     document draws unchanged.
 *   - For a group the origin *is* `pivotX`/`pivotY` and this returns
 *     `boundsCorner - pivot`, so adding the origin back cancels the stored pivot
 *     and leaves the corner of the members' own extent. Which is what keeps the
 *     vanishing point clear of `syncGroupToRuntime`, which rewrites that stored
 *     pivot on every transformer gesture.
 *
 * Nought rather than null where `anchorOffset` declines — for an anchor it does
 * not know, or a group it cannot measure — because the caller's fallback and
 * this one are the same thing: the pivot the object had before anyone asked.
 */
export function tiltAnchorOffset(
    type: ObjectType,
    props: Partial<ObjectProps>,
    measure: SizeMeasure = declaredSize,
    bounds?: Bounds | null,
): Point {
    const anchor = objectAnchor(props);
    if (!anchor) return ORIGIN;
    return anchorOffset(type, anchor, props, measure, bounds) ?? ORIGIN;
}

/**
 * An anchor carried through the object's own 3D tilt.
 *
 * The header above has a point `p` landing at `(x,y) + L.(p - offset)`. A tilt is
 * drawn inside the scene function, in the node's own space and before Konva's
 * transform, so with one the point lands at `(x,y) + L.(H(p) - offset)` — and in
 * the offset-relative coordinates `anchorOffset` already answers in, that is
 * simply `a` replaced by `H(a)`.
 *
 * Two things fall out, and they are what make this safe to put in front of
 * `anchorShift`:
 *
 *   - **No tilt gives back `a` itself**, so an untilted object is bit-identical
 *     to what it was before this existed.
 *   - **An animation anchored where the tilt turns gives back `a` too**, because
 *     the pivot is a fixed point of the map. So the correction appears only when
 *     the two anchors genuinely disagree, which is exactly when the drawn anchor
 *     was drifting.
 */
export function anchorThroughTilt(
    type: ObjectType,
    props: Partial<ObjectProps>,
    offset: Point,
    measure: SizeMeasure = declaredSize,
    bounds?: Bounds | null,
): Point {
    const tilt = readPerspective(props);
    if (!tilt) return offset;

    const pivot = tiltAnchorOffset(type, props, measure, bounds);
    // Null is a point on the horizon, which no correction can hold still.
    return applyHomography(tiltHomography(tilt, pivot), offset) ?? offset;
}

/**
 * The translation that holds `anchor` still across one step of evaluation.
 *
 * Exactly zero when nothing affecting the transform or the size changed: both
 * sides are computed from identical inputs by identical code, so they are
 * bit-identical floats that subtract to a true zero. That is what makes the
 * correction free to compute unconditionally rather than gated on a
 * hand-maintained list of properties that would rot.
 *
 * Null when the anchor does not apply, or when the arithmetic met a value a
 * malformed project can carry — a NaN written into a position poisons the node
 * and everything Konva derives from it, so it is dropped here instead.
 */
export function anchorShift(
    type: ObjectType,
    anchor: AnchorPoint,
    before: Partial<ObjectProps>,
    after: Partial<ObjectProps>,
    measure: SizeMeasure = declaredSize,
    /**
     * A group's members' extent, in the group's own child coordinates.
     *
     * Taken from the members' resting state and so the same on both sides: a
     * group's pivot should not wander because something inside it is moving.
     */
    bounds?: Bounds | null,
): Point | null {
    const offsetBefore = anchorOffset(type, anchor, before, measure, bounds);
    const offsetAfter = anchorOffset(type, anchor, after, measure, bounds);
    if (!offsetBefore || !offsetAfter) return null;

    const uniformScale = type !== 'group';
    const movedBefore = applyMatrix(
        composeLinearTransform(before, { uniformScale }),
        anchorThroughTilt(type, before, offsetBefore, measure, bounds),
    );
    const movedAfter = applyMatrix(
        composeLinearTransform(after, { uniformScale }),
        anchorThroughTilt(type, after, offsetAfter, measure, bounds),
    );

    const shift = {
        x: movedBefore.x - movedAfter.x,
        y: movedBefore.y - movedAfter.y,
    };

    if (!Number.isFinite(shift.x) || !Number.isFinite(shift.y)) return null;
    return shift;
}

/**
 * How far the anchor point renders from the node's own position.
 *
 * The movement counterpart of `anchorShift`. A transform holds its anchor
 * still, but a movement has nothing to hold: what the anchor names there is
 * the point that travels the path, so the correction it needs is the vector
 * from where the node sits to where its anchor is drawn — `L·a` carried
 * through the tilt, exactly the quantity `anchorShift` works in differences
 * of. Shifting the node by minus this vector plants the anchor where the
 * node was, which for a path animation is the point the user authored.
 *
 * Null where `anchorOffset` declines — an anchor it does not know, a group it
 * cannot measure — or where the arithmetic met a value a malformed project
 * can carry, for the same reason `anchorShift` declines: a non-finite
 * position poisons the node and everything Konva derives from it.
 */
export function anchorRideVector(
    type: ObjectType,
    anchor: AnchorPoint,
    props: Partial<ObjectProps>,
    measure: SizeMeasure = declaredSize,
    /** A group's members' extent, in the group's own child coordinates. */
    bounds?: Bounds | null,
): Point | null {
    const offset = anchorOffset(type, anchor, props, measure, bounds);
    if (!offset) return null;

    const uniformScale = type !== 'group';
    const carried = applyMatrix(
        composeLinearTransform(props, { uniformScale }),
        anchorThroughTilt(type, props, offset, measure, bounds),
    );

    if (!Number.isFinite(carried.x) || !Number.isFinite(carried.y)) return null;
    return carried;
}
