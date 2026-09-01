/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { Point } from '@/engine/Types';

/**
 * The three rings of the 3D rotate gizmo, and what dragging one means.
 *
 * A ring is the path the object's own frame traces as one angle is turned and
 * the other two are held. That definition is what makes the control honest: the
 * angle recovered from a point on the ring *is* the property, so grabbing the
 * ring and moving to another point sets it to the value that point stands for,
 * with no calibration in between.
 *
 * It also means the three rings do not share a frame, and cannot. The stored
 * rotation is the chain `Rz . project . Rx(a) . Ry(b)`, so:
 *
 *   - `rotateX` turns about an axis fixed in the picture plane;
 *   - `rotateY` turns about the object's own vertical, which the X turn has
 *     already moved, so its ring leans as `rotateX` changes;
 *   - `rotate` turns about the viewing direction, outside the other two.
 *
 * Pretending otherwise — drawing three rings rigidly attached to the object —
 * would put handles on axes the properties underneath them do not turn about,
 * and the object would come away from the cursor as soon as two angles were
 * combined.
 *
 * No perspective divide: the rings are drawn in orthographic projection, so the
 * ellipse on screen is exactly the ellipse the solve inverts. A control the user
 * grabs somewhere other than where it is drawn is worse than a slightly flat
 * one, and at the size of a gizmo the divide is not visible anyway.
 */

export type GizmoAxis = 'x' | 'y' | 'z';

export const GIZMO_AXES: readonly GizmoAxis[] = ['x', 'y', 'z'];

/**
 * The gizmo's own viewing tilt, in degrees.
 *
 * Presentation only, and applied to all three rings alike, so it cannot change
 * the angle the solve recovers: a rigid map carries a ring's parameterisation
 * with it. Without one the gizmo is unusable at rest — a ring seen exactly
 * edge-on is a line, and two of the three are, so an untouched object would
 * offer one circle and two strokes nobody could aim at. Off-axis by this much,
 * all three read as ellipses and none of them is degenerate.
 */
const VIEW_X = -28;
const VIEW_Y = 34;

/** Snap increment while Shift is held, in degrees. */
const SNAP_STEP = 15;

const DEGREES_TO_RADIANS = Math.PI / 180;
const RADIANS_TO_DEGREES = 180 / Math.PI;

const HALF_TURN = 180;
const FULL_TURN = 360;

/**
 * How flat a ring may lie before its angle can no longer be read from it.
 *
 * The determinant of the projected basis is an area, so the test is against the
 * radius squared — the same shape of tolerance `shapeTransform.linearOf` uses,
 * and for the same reason. Measured against zero instead, the solve passes on a
 * determinant of 1e-16 and returns an angle built from terms of order 1e16,
 * which is worse than refusing, because it looks like an angle.
 */
const DEGENERATE_AREA = 1e-3;

interface Vec3 {
    x: number;
    y: number;
    z: number;
}

function rotateX3(v: Vec3, degrees: number): Vec3 {
    const r = degrees * DEGREES_TO_RADIANS;
    const c = Math.cos(r);
    const s = Math.sin(r);
    return { x: v.x, y: v.y * c - v.z * s, z: v.y * s + v.z * c };
}

function rotateY3(v: Vec3, degrees: number): Vec3 {
    const r = degrees * DEGREES_TO_RADIANS;
    const c = Math.cos(r);
    const s = Math.sin(r);
    return { x: v.x * c + v.z * s, y: v.y, z: -v.x * s + v.z * c };
}

/** The fixed viewing tilt, then flattened to the screen. */
function present(v: Vec3, radius: number): Point {
    const viewed = rotateX3(rotateY3(v, VIEW_Y), VIEW_X);
    return { x: viewed.x * radius, y: viewed.y * radius };
}

/**
 * A ring as an ellipse: the point at angle `t` is `e1 . cos t + e2 . sin t`.
 *
 * Both vectors are already in the gizmo's own 2D space and already scaled by the
 * radius, so drawing and solving share one representation and cannot drift.
 */
export interface RingBasis {
    readonly axis: GizmoAxis;
    readonly e1: Point;
    readonly e2: Point;
    readonly radius: number;
}

/**
 * The ring for one axis, given where the object currently stands.
 *
 * Only the Y ring reads `rotateX`, and that is the leaning described above: the
 * object's own vertical has been tipped by the X turn, so the circle its
 * horizontal traces has been tipped with it. The X and Z rings turn about axes
 * nothing else in the chain has moved, so they are the same ellipse whatever the
 * object is doing.
 */
export function ringBasis(axis: GizmoAxis, rotateX: number, radius: number): RingBasis {
    let e1: Vec3;
    let e2: Vec3;

    if (axis === 'x') {
        // Rx(t) . (0, 1, 0)
        e1 = { x: 0, y: 1, z: 0 };
        e2 = { x: 0, y: 0, z: 1 };
    } else if (axis === 'y') {
        // Rx(a) . Ry(t) . (1, 0, 0), with the X turn folded into the basis.
        const a = rotateX * DEGREES_TO_RADIANS;
        e1 = { x: 1, y: 0, z: 0 };
        e2 = { x: 0, y: Math.sin(a), z: -Math.cos(a) };
    } else {
        // Rz(t) . (1, 0, 0)
        e1 = { x: 1, y: 0, z: 0 };
        e2 = { x: 0, y: 1, z: 0 };
    }

    return { axis, e1: present(e1, radius), e2: present(e2, radius), radius };
}

/** The ring as a flat Konva points array, ready for a closed `Line`. */
export function ringPoints(basis: RingBasis, segments: number): number[] {
    const points: number[] = [];
    for (let i = 0; i < segments; i += 1) {
        const t = (i / segments) * Math.PI * 2;
        const c = Math.cos(t);
        const s = Math.sin(t);
        points.push(basis.e1.x * c + basis.e2.x * s, basis.e1.y * c + basis.e2.y * s);
    }
    return points;
}

/**
 * The angle a point of the gizmo's space stands for on this ring, in degrees.
 *
 * Null where the ring is too near edge-on to answer — see `DEGENERATE_AREA`.
 * The caller falls back to `edgeOnDelta`, which does not need the ring to have
 * an interior.
 */
export function ringAngleAt(basis: RingBasis, local: Point): number | null {
    const { e1, e2, radius } = basis;
    const det = e1.x * e2.y - e2.x * e1.y;
    if (Math.abs(det) < DEGENERATE_AREA * radius * radius) return null;

    const alpha = (local.x * e2.y - e2.x * local.y) / det;
    const beta = (e1.x * local.y - local.x * e1.y) / det;
    if (alpha === 0 && beta === 0) return null;

    return Math.atan2(beta, alpha) * RADIANS_TO_DEGREES;
}

/**
 * What a drag means on a ring seen edge-on, where there is no angle to read.
 *
 * A collapsed ring is a line, and moving along that line is genuinely ambiguous
 * — the same screen point stands for two angles, one on each side. Moving
 * *across* it is not: that is the gesture for tipping a ring out of the plane it
 * has flattened into, and it is what this measures. Arc length over radius,
 * which is the same conversion the ring itself would apply if it had an
 * interior, so the fallback runs at the same speed as the real thing.
 */
export function edgeOnDelta(basis: RingBasis, from: Point, to: Point): number {
    // The ring has collapsed onto whichever basis vector survived. The other is
    // near zero, so the longer one is the line.
    const along = Math.hypot(basis.e1.x, basis.e1.y) >= Math.hypot(basis.e2.x, basis.e2.y)
        ? basis.e1
        : basis.e2;
    const length = Math.hypot(along.x, along.y);
    if (length < basis.radius * DEGENERATE_AREA) return 0;

    // Unit normal to the line.
    const nx = -along.y / length;
    const ny = along.x / length;
    const across = (to.x - from.x) * nx + (to.y - from.y) * ny;
    return (across / Math.max(basis.radius, 1)) * RADIANS_TO_DEGREES;
}

/**
 * The turn from one angle to another, taken the short way.
 *
 * A drag that carries a ring past its own seam reads as a jump of nearly a full
 * turn otherwise, and the object spins the wrong way round to catch up.
 */
export function unwrapDelta(from: number, to: number): number {
    let delta = (to - from) % FULL_TURN;
    if (delta > HALF_TURN) delta -= FULL_TURN;
    if (delta <= -HALF_TURN) delta += FULL_TURN;
    return delta;
}

/** An angle held to the nearest step, for a drag with Shift down. */
export function snapAngle(degrees: number, step: number = SNAP_STEP): number {
    if (!(step > 0)) return degrees;
    return Math.round(degrees / step) * step;
}

/** The property one ring writes. */
export function axisProperty(axis: GizmoAxis): 'rotateX' | 'rotateY' | 'rotate' {
    if (axis === 'x') return 'rotateX';
    if (axis === 'y') return 'rotateY';
    // Z is the rotation the object already had. Reusing it is what keeps the
    // transformer's rotate handle and the Z box saying the same thing.
    return 'rotate';
}

/**
 * A point of the gizmo's frame, taken back into the frame the rings are drawn in.
 *
 * The gizmo is drawn turned by the object's own `rotate`, so its rings line up
 * with the axes the user can see. The Z ring cannot then be solved in that
 * turned frame: turning it *is* what `rotate` does, so the ring would come round
 * exactly as fast as the pointer and never register a change at all. Freezing
 * the turn at the grab and undoing it here leaves every ring solvable in the one
 * frame `ringBasis` describes, and makes the drag a delta from where it started
 * rather than an absolute reading — which is what a Z drag has to be.
 */
export function intoRingFrame(local: Point, degrees: number): Point {
    const r = -degrees * DEGREES_TO_RADIANS;
    const c = Math.cos(r);
    const s = Math.sin(r);
    return { x: local.x * c - local.y * s, y: local.x * s + local.y * c };
}
