/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { describe, it, expect } from 'vitest';
import {
    anchorOffset,
    anchorRideVector,
    anchorShift,
    anchorThroughTilt,
    isAnchorable,
    objectAnchor,
    tiltAnchorOffset,
} from './anchorPoint';
import { composeLinearTransform, applyMatrix } from './groupTransform';
import type { ObjectProps, AnchorPoint } from '@/engine/Types';

/**
 * The anchor maths.
 *
 * The specification throughout is a single sentence: **the anchor point does
 * not move**. Every case below states it as an equality between where the
 * anchor was and where it ends up, rather than checking that some intermediate
 * number matches a formula — a formula can be self-consistently wrong, and the
 * anchor's position is the thing a user actually sees.
 *
 * Box objects only. Text resolves its size by constructing a Konva node, which
 * needs a DOM these tests do not have; the engine takes that measurement by
 * injection for the same reason.
 */

const box = (props: Partial<ObjectProps>): ObjectProps => ({
    x: 0, y: 0, width: 100, height: 100, ...props,
} as ObjectProps);

/** Where the anchor point actually renders, given a props bag. */
function anchorWorldPosition(props: Partial<ObjectProps>, anchor: AnchorPoint): { x: number; y: number } {
    const offset = anchorOffset('box', anchor, props)!;
    const moved = applyMatrix(composeLinearTransform(props), offset);
    return { x: (props.x ?? 0) + moved.x, y: (props.y ?? 0) + moved.y };
}

/** Applies a shift the way the engine does, so the assertions read as the user sees it. */
function shifted(before: ObjectProps, after: ObjectProps, anchor: AnchorPoint): ObjectProps {
    const delta = anchorShift('box', anchor, before, after)!;
    return { ...after, x: (after.x ?? 0) + delta.x, y: (after.y ?? 0) + delta.y };
}

describe('composeLinearTransform', () => {
    it('is exactly the identity for an untransformed object', () => {
        // Exact, not near: an approximate identity would drift a long export.
        expect(composeLinearTransform({})).toEqual([1, 0, 0, 1, 0, 0]);
        expect(composeLinearTransform({ rotate: 0, skewX: 0, skewY: 0, scale: 1 })).toEqual([1, 0, 0, 1, 0, 0]);
    });

    it('rotates a quarter turn', () => {
        const [a, b, c, d] = composeLinearTransform({ rotate: 90 });
        expect(a).toBeCloseTo(0, 12);
        expect(b).toBeCloseTo(1, 12);
        expect(c).toBeCloseTo(-1, 12);
        expect(d).toBeCloseTo(0, 12);
    });

    it('scales both axes uniformly from the single scale property', () => {
        expect(composeLinearTransform({ scale: 2 })).toEqual([2, 0, 0, 2, 0, 0]);
    });

    it('takes the tangent of a skew, as the renderer does', () => {
        const [, , c] = composeLinearTransform({ skewX: 45 });
        expect(c).toBeCloseTo(1, 12);
    });

    it('reads a group scale per axis when asked to', () => {
        // The branch that tells a group apart from everything else, and it had
        // no test at all — every call in this file passed no options. It is
        // also a defect that has already happened once: every group the editor
        // builds carries an explicit `scaleX`/`scaleY`, so reading `scale` on
        // one returns 1 however far it has been stretched, and the transform
        // comes back as the identity.
        expect(composeLinearTransform({ scaleX: 3, scaleY: 1 }, { uniformScale: false }))
            .toEqual([3, 0, 0, 1, 0, 0]);
    });

    it('does not reconcile an uneven group scale to one factor', () => {
        // `bakeGroupTransform` averages the two axes to preserve area, which is
        // right for dissolving a group and wrong here: this is the group as it
        // is drawn, not an approximation of it for a member to carry.
        const [a, , , d] = composeLinearTransform({ scaleX: 4, scaleY: 1 }, { uniformScale: false });

        expect(a).toBe(4);
        expect(d).toBe(1);
    });

    it('scales after rotating, which uneven scale is the only way to see', () => {
        // Under a uniform scale the two orders give the same matrix, so the
        // whole of the rest of this suite passes either way.
        const [a, b, c, d] = composeLinearTransform(
            { rotate: 90, scaleX: 3, scaleY: 1 },
            { uniformScale: false },
        );

        expect(a).toBeCloseTo(0, 12);
        expect(b).toBeCloseTo(3, 12);
        expect(c).toBeCloseTo(-1, 12);
        expect(d).toBeCloseTo(0, 12);
    });

    it('composes rotation before skew, matching Konva', () => {
        // The assertion that catches a transposed order: K·R and R·K both look
        // plausible, and only one of them is what Konva draws.
        const [a, b, c, d] = composeLinearTransform({ rotate: 90, skewX: 45 });
        expect(a).toBeCloseTo(0, 12);
        expect(b).toBeCloseTo(1, 12);
        expect(c).toBeCloseTo(-1, 12);
        expect(d).toBeCloseTo(1, 12);
    });
});

describe('anchorOffset', () => {
    it('places every anchor on the box it names', () => {
        const props = box({ width: 100, height: 60 });
        expect(anchorOffset('box', 'center', props)).toEqual({ x: 0, y: 0 });
        expect(anchorOffset('box', 'top-left', props)).toEqual({ x: -50, y: -30 });
        expect(anchorOffset('box', 'top', props)).toEqual({ x: 0, y: -30 });
        expect(anchorOffset('box', 'top-right', props)).toEqual({ x: 50, y: -30 });
        expect(anchorOffset('box', 'right', props)).toEqual({ x: 50, y: 0 });
        expect(anchorOffset('box', 'bottom-right', props)).toEqual({ x: 50, y: 30 });
        expect(anchorOffset('box', 'bottom', props)).toEqual({ x: 0, y: 30 });
        expect(anchorOffset('box', 'bottom-left', props)).toEqual({ x: -50, y: 30 });
        expect(anchorOffset('box', 'left', props)).toEqual({ x: -50, y: 0 });
    });

    it('falls back to the legacy size property when width is absent', () => {
        // A circle carries `size` alone; the renderer resolves its radii the
        // same way, so the anchor has to agree with it.
        expect(anchorOffset('circle', 'right', { x: 0, y: 0, size: 80 })).toEqual({ x: 40, y: 0 });
    });

    it('anchors a shape on its path bounds, not on its drawing origin', () => {
        const paths = [{ id: 'p', pathPoints: [{ x: 10, y: 20 }, { x: 110, y: 80 }] }];
        expect(anchorOffset('shape', 'top-left', { x: 0, y: 0, paths })).toEqual({ x: 10, y: 20 });
        expect(anchorOffset('shape', 'bottom-right', { x: 0, y: 0, paths })).toEqual({ x: 110, y: 80 });
    });

    it('measures a group from its members, relative to its stored pivot', () => {
        const bounds = { minX: 0, minY: 0, maxX: 200, maxY: 100 };
        const props = { x: 100, y: 50, pivotX: 100, pivotY: 50 };

        // A pivot already at the members' centre is the identity case every
        // freshly made group starts in.
        expect(anchorOffset('group', 'center', props, undefined, bounds)).toEqual({ x: 0, y: 0 });
        expect(anchorOffset('group', 'top-left', props, undefined, bounds)).toEqual({ x: -100, y: -50 });
        expect(anchorOffset('group', 'bottom-right', props, undefined, bounds)).toEqual({ x: 100, y: 50 });
    });

    it('declines a group whose extent was never measured', () => {
        expect(anchorOffset('group', 'top-left', { x: 0, y: 0, pivotX: 0, pivotY: 0 })).toBeNull();
    });

    it('declines a group with no stored pivot', () => {
        // Inferring one from `x` would make the offset depend on the position
        // this correction is about to move, and the two would chase each other.
        const bounds = { minX: 0, minY: 0, maxX: 200, maxY: 100 };
        expect(anchorOffset('group', 'top-left', { x: 100, y: 50 }, undefined, bounds)).toBeNull();
    });
});

describe('anchorShift — the anchor does not move', () => {
    it('holds a corner still through a quarter turn', () => {
        const before = box({});
        const after = shifted(before, box({ rotate: 90 }), 'top-left');

        const start = anchorWorldPosition(before, 'top-left');
        const end = anchorWorldPosition(after, 'top-left');
        expect(end.x).toBeCloseTo(start.x, 9);
        expect(end.y).toBeCloseTo(start.y, 9);
    });

    it('grows away from the anchored edge when scaling', () => {
        const before = box({});
        const after = shifted(before, box({ scale: 2 }), 'left');

        // The concrete number as well as the invariant: a formula can hold its
        // own invariant and still be wrong about which way the object grows.
        expect(after.x).toBeCloseTo(50, 9);
        expect(anchorWorldPosition(after, 'left').x).toBeCloseTo(anchorWorldPosition(before, 'left').x, 9);
    });

    it('grows right and down when resizing from the top-left', () => {
        const before = box({});
        const after = shifted(before, box({ width: 200, height: 200 }), 'top-left');

        expect(after.x).toBeCloseTo(50, 9);
        expect(after.y).toBeCloseTo(50, 9);
    });

    it('holds the bottom edge still through a skew', () => {
        // Skew specifically: the group matrix this borrows from omits the term,
        // so a copy-paste from it would pass every other case here.
        const before = box({});
        const after = shifted(before, box({ skewX: 30 }), 'bottom');

        const start = anchorWorldPosition(before, 'bottom');
        const end = anchorWorldPosition(after, 'bottom');
        expect(end.x).toBeCloseTo(start.x, 9);
        expect(end.y).toBeCloseTo(start.y, 9);
    });

    it('holds the anchor still under rotation, scale and resize at once', () => {
        const before = box({});
        const after = shifted(before, box({ rotate: 37, scale: 1.8, width: 250, height: 40, skewY: 12 }), 'bottom-right');

        const start = anchorWorldPosition(before, 'bottom-right');
        const end = anchorWorldPosition(after, 'bottom-right');
        expect(end.x).toBeCloseTo(start.x, 9);
        expect(end.y).toBeCloseTo(start.y, 9);
    });

    it('collapses onto the anchor at zero scale, rather than to a non-finite value', () => {
        // Nothing inverts the matrix, which is what keeps this case finite.
        const after = shifted(box({}), box({ scale: 0 }), 'top-left');
        expect(after.x).toBeCloseTo(-50, 9);
        expect(after.y).toBeCloseTo(-50, 9);
    });

    it('survives a flip through negative scale', () => {
        const before = box({});
        const after = shifted(before, box({ scale: -1 }), 'left');
        const start = anchorWorldPosition(before, 'left');
        const end = anchorWorldPosition(after, 'left');
        expect(end.x).toBeCloseTo(start.x, 9);
    });
});

describe('anchorShift — what must never move', () => {
    it('is exactly zero when nothing relevant changed', () => {
        const props = box({ rotate: 30, scale: 2 });
        const shift = anchorShift('box', 'top-left', props, { ...props })!;
        // Strict zero, so a sign or rounding regression cannot hide here.
        expect(shift.x).toBe(0);
        expect(shift.y).toBe(0);
    });

    it('is exactly zero for a centre anchor, whatever the transform', () => {
        // The regression guard: centre is today's behaviour, and every existing
        // project must keep rendering exactly as it does.
        const cases: Partial<ObjectProps>[] = [
            { rotate: 90 },
            { scale: 3 },
            { skewX: 20, skewY: -35 },
            { width: 400, height: 17 },
            { rotate: 12.5, scale: 0.4, skewX: 8, width: 33, height: 210 },
        ];
        for (const change of cases) {
            const shift = anchorShift('box', 'center', box({}), box(change))!;
            expect(shift.x).toBe(0);
            expect(shift.y).toBe(0);
        }
    });

    it('is zero for a pure move, whatever the anchor', () => {
        // Translation cannot change where the anchor sits relative to the body.
        const shift = anchorShift('box', 'top-right', box({}), box({ x: 300, y: 200 }))!;
        expect(shift.x).toBe(0);
        expect(shift.y).toBe(0);
    });

    it('declines rather than producing a non-finite position', () => {
        // A position is the one value that must never go non-finite: Konva
        // derives everything from it, and a NaN there never recovers.
        expect(anchorShift('box', 'top-left', box({}), box({ rotate: NaN }))).toBeNull();
        expect(anchorShift('box', 'top-left', box({}), box({ scale: Infinity }))).toBeNull();
    });

    it('absorbs a damaged size or skew exactly as the renderer does', () => {
        // Both `width || size || 100` and `skewX ? tan(skewX) : 0` treat NaN as
        // absent, and both are the guards the renderer itself applies. So a
        // damaged value yields the same valid box on both sides here as it does
        // on screen, and the anchor agrees with what is drawn.
        for (const damaged of [{ width: NaN }, { skewX: NaN }, { size: NaN }]) {
            const shift = anchorShift('box', 'top-left', box(damaged), box(damaged));
            expect(shift).not.toBeNull();
            expect(shift!.x).toBe(0);
            expect(shift!.y).toBe(0);
        }
    });
});

describe('isAnchorable', () => {
    it('offers an anchor only where it changes something', () => {
        for (const type of ['move', 'scale', 'rotate', 'skew', 'resize', 'rotate3d', 'direct', 'waypoints', 'bezier']) {
            expect(isAnchorable(type)).toBe(true);
        }
        // The rest carry neither a transform to pivot nor a path to ride.
        for (const type of ['opacity', 'color', 'volume', 'text', 'morph', 'videoFreeze']) {
            expect(isAnchorable(type)).toBe(false);
        }
    });

    it('offers one for a group, which pivots about its members', () => {
        expect(isAnchorable('rotate')).toBe(true);
    });
});

describe('anchorRideVector — the point that rides the path', () => {
    /**
     * The movement counterpart of the anchor-shift specification: the anchor
     * names the point that lands where the centre used to go. Stated as the
     * equality a user would check — plant the object minus the vector and the
     * anchor sits exactly on the node's old position.
     */
    const planted = (props: ObjectProps, anchor: AnchorPoint): { x: number; y: number } => {
        const vector = anchorRideVector('box', anchor, props)!;
        return anchorWorldPosition({ ...props, x: (props.x ?? 0) - vector.x, y: (props.y ?? 0) - vector.y }, anchor);
    };

    it('lands a corner on the node position, whatever the transform', () => {
        for (const anchor of ['top-left', 'bottom-right', 'top', 'left'] as AnchorPoint[]) {
            for (const props of [
                box({ x: 40, y: -30 }),
                box({ x: 40, y: -30, rotate: 60 }),
                box({ x: 40, y: -30, scale: 1.5, skewX: 20 }),
            ]) {
                const there = planted(props, anchor);
                expect(there.x).toBeCloseTo(props.x ?? 0, 9);
                expect(there.y).toBeCloseTo(props.y ?? 0, 9);
            }
        }
    });

    it('is exactly zero for the centre anchor', () => {
        // `(0.5 - 0.5) * w` is nought, not nearly nought — the centre anchor
        // must be bit-for-bit the unanchored move it always was.
        const vector = anchorRideVector('box', 'center', box({ x: 40, rotate: 30 }))!;
        expect(vector.x).toBe(0);
        expect(vector.y).toBe(0);
    });

    it('scales with the object, so a compound move that resizes rides its own end state', () => {
        const small = anchorRideVector('box', 'top-left', box({ width: 100, height: 100 }))!;
        const large = anchorRideVector('box', 'top-left', box({ width: 200, height: 60 }))!;
        expect(large.x).toBeCloseTo(-100, 9);
        expect(large.y).toBeCloseTo(-30, 9);
        expect(small.x).toBeCloseTo(-50, 9);
        expect(small.y).toBeCloseTo(-50, 9);
    });

    it('declines rather than producing a non-finite position', () => {
        expect(anchorRideVector('box', 'top-left', box({ rotate: NaN }))).toBeNull();
        expect(anchorRideVector('box', 'top-left', box({ scale: Infinity }))).toBeNull();
    });
});


describe('tiltAnchorOffset', () => {
    const tilted = (over: Partial<ObjectProps> = {}) =>
        box({ perspectiveEnabled: true, rotateX: 40, ...over });

    it('is the origin when no anchor was chosen', () => {
        // Absent means the object's own origin — the pivot every document that
        // predates this had, so nothing that never asked can move.
        expect(tiltAnchorOffset('box', tilted())).toEqual({ x: 0, y: 0 });
    });

    it('is bit-exactly the origin for a centre anchor on a centre-origin type', () => {
        // `(0.5 - 0.5) * w` is nought, not nearly nought. This is the claim that
        // lets the anchor be resolved unconditionally on every draw.
        const offset = tiltAnchorOffset('box', tilted({ anchor: 'center' }));
        expect(offset.x).toBe(0);
        expect(offset.y).toBe(0);
    });

    it('reaches the edges and corners of the object', () => {
        const at = (anchor: AnchorPoint) =>
            tiltAnchorOffset('box', tilted({ anchor: anchor, width: 200, height: 80 }));
        expect(at('top-left')).toEqual({ x: -100, y: -40 });
        expect(at('bottom-right')).toEqual({ x: 100, y: 40 });
        expect(at('bottom')).toEqual({ x: 0, y: 40 });
        expect(at('left')).toEqual({ x: -100, y: 0 });
    });

    it('falls back to the origin rather than to nought-as-an-answer', () => {
        // A group with no bounds is one `anchorOffset` declines, and the honest
        // answer there is the pivot the object had, not a corner of nothing.
        const group = { x: 0, y: 0, anchor: 'top-left' } as ObjectProps;
        expect(tiltAnchorOffset('group', group)).toEqual({ x: 0, y: 0 });
    });
});

describe('anchorThroughTilt', () => {
    const at = (over: Partial<ObjectProps>) => box({ width: 200, height: 100, ...over });

    it('hands the anchor back untouched when the object is not tilted', () => {
        // The property that makes this safe in front of `anchorShift`: an
        // untilted object is bit-identical to what it was before this existed.
        const offset = { x: 37, y: -12 };
        expect(anchorThroughTilt('box', at({}), offset)).toBe(offset);
        // Angles set but the switch off is still not a tilt.
        expect(anchorThroughTilt('box', at({ rotateX: 50 }), offset)).toBe(offset);
    });

    it('hands it back untouched when the animation pivots where the tilt does', () => {
        // The pivot is a fixed point of the map, so the two agreeing means there
        // is nothing to correct. The correction exists only for a disagreement.
        const props = at({ perspectiveEnabled: true, rotateX: 45, anchor: 'bottom' });
        const anchor = anchorOffset('box', 'bottom', props)!;
        const carried = anchorThroughTilt('box', props, anchor);
        expect(carried.x).toBeCloseTo(anchor.x, 9);
        expect(carried.y).toBeCloseTo(anchor.y, 9);
    });

    it('moves an anchor the tilt does not turn about', () => {
        // Tilted about the bottom edge, the top-left corner is somewhere else
        // than the flat composition would put it — which is the drift this fixes.
        const props = at({ perspectiveEnabled: true, rotateX: 45, anchor: 'bottom' });
        const anchor = anchorOffset('box', 'top-left', props)!;
        const carried = anchorThroughTilt('box', props, anchor);
        expect(Math.hypot(carried.x - anchor.x, carried.y - anchor.y)).toBeGreaterThan(1);
    });
});

describe('anchorShift through a 3D tilt', () => {
    const tilted = (over: Partial<ObjectProps> = {}) => box({
        width: 200, height: 100,
        perspectiveEnabled: true, rotateX: 50, anchor: 'bottom',
        ...over,
    });

    it('still returns a true zero when nothing changed', () => {
        // `Runtime.evaluate` skips on `=== 0`, so this must be exact and not
        // merely small, tilt or no tilt.
        const props = tilted();
        const delta = anchorShift('box', 'top-left', props, props)!;
        expect(delta.x).toBe(0);
        expect(delta.y).toBe(0);
    });

    it('holds the drawn anchor still, which the flat composition did not', () => {
        // The whole point: scale a tilted object about its top-left corner and
        // that corner — as drawn, through the tilt — must not move.
        const before = tilted();
        const after = tilted({ scale: 1.6 });
        const throughTilt = (props: ObjectProps) => {
            const anchor = anchorOffset('box', 'top-left', props)!;
            const carried = anchorThroughTilt('box', props, anchor);
            const moved = applyMatrix(composeLinearTransform(props), carried);
            return { x: (props.x ?? 0) + moved.x, y: (props.y ?? 0) + moved.y };
        };
        const delta = anchorShift('box', 'top-left', before, after)!;
        const corrected = { ...after, x: (after.x ?? 0) + delta.x, y: (after.y ?? 0) + delta.y };

        const was = throughTilt(before);
        const is = throughTilt(corrected);
        expect(is.x).toBeCloseTo(was.x, 6);
        expect(is.y).toBeCloseTo(was.y, 6);
    });

    it('is unchanged from the flat answer when the two anchors agree', () => {
        // Anchoring the animation where the tilt already turns is the one case
        // that must cost nothing, because the tilt cannot move its own pivot.
        const before = tilted();
        const after = tilted({ scale: 1.6 });
        const flatBefore = { ...before, perspectiveEnabled: false };
        const flatAfter = { ...after, perspectiveEnabled: false };

        const withTilt = anchorShift('box', 'bottom', before, after)!;
        const withoutTilt = anchorShift('box', 'bottom', flatBefore, flatAfter)!;
        expect(withTilt.x).toBeCloseTo(withoutTilt.x, 9);
        expect(withTilt.y).toBeCloseTo(withoutTilt.y, 9);
    });

    it('leaves an untilted object bit-identical to what it always was', () => {
        const before = box({ width: 200, height: 100 });
        const after = box({ width: 200, height: 100, rotate: 30, scale: 2 });
        const anchor = anchorOffset('box', 'top-left', before)!;
        const movedBefore = applyMatrix(composeLinearTransform(before), anchor);
        const movedAfter = applyMatrix(
            composeLinearTransform(after),
            anchorOffset('box', 'top-left', after)!,
        );
        const delta = anchorShift('box', 'top-left', before, after)!;
        expect(delta.x).toBe(movedBefore.x - movedAfter.x);
        expect(delta.y).toBe(movedBefore.y - movedAfter.y);
    });
});

describe('objectAnchor', () => {
    it('reads the anchor an object carries', () => {
        expect(objectAnchor({ anchor: 'bottom-left' })).toBe('bottom-left');
    });

    it('is undefined when none was placed, which means the object own origin', () => {
        expect(objectAnchor({})).toBeUndefined();
    });

    it('still reads the name this carried while it was only the tilt pivot', () => {
        // A project saved before the anchor became an object-wide idea keeps the
        // point it was given, rather than quietly reverting to the centre.
        expect(objectAnchor({ perspectiveAnchor: 'top-right' })).toBe('top-right');
    });

    it('prefers the current name where a document carries both', () => {
        expect(objectAnchor({ anchor: 'left', perspectiveAnchor: 'top-right' })).toBe('left');
    });

    it('reaches the tilt pivot under either name', () => {
        const tilted = (over: Partial<ObjectProps>) => box({
            width: 200, height: 80, perspectiveEnabled: true, rotateX: 40, ...over,
        });
        expect(tiltAnchorOffset('box', tilted({ anchor: 'bottom' })))
            .toEqual(tiltAnchorOffset('box', tilted({ perspectiveAnchor: 'bottom' })));
    });
});
