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
import { TRANSFORM_EPSILON, type Matrix2D } from './groupTransform';

/**
 * Where a tilted object's plane lands on the flat canvas.
 *
 * Everything else in this editor composes down to `Matrix2D` — a 2x3 affine —
 * and that is exactly what cannot express the thing this file exists for. An
 * affine map carries a rectangle to a parallelogram and to nothing else, so a
 * rotation about X drawn through one can only ever squash the object: both
 * edges stay the same length and stay parallel. What reads as depth is the far
 * edge being genuinely shorter than the near one, which is a projective map and
 * needs the divide below.
 *
 * Canvas 2D has no such divide — `setTransform` takes six numbers, which is an
 * affine and no more — so the projection is not handed to the transform at all.
 * It is worked out here and drawn a small piece at a time by
 * `perspectiveRender`. This module is that arithmetic and nothing else: no
 * Konva, no canvas, no DOM, so it can be tested against numbers the way
 * `groupTransform` and `shapeTransform` are.
 *
 * The sign convention matches CSS, so a `rotateX` of 20 tips the top edge away
 * from the viewer exactly as it does in a browser. That is not decoration:
 * every reference anyone has for what these angles should look like is a CSS
 * one, and disagreeing with it by a sign would make the boxes feel broken.
 */

/** The angles and focal distance one draw is carried through. */
export interface Perspective3D {
    /** Degrees. Positive tips the top edge away. */
    readonly rotateX: number;
    /** Degrees. Positive turns the right edge away. */
    readonly rotateY: number;
    /** Eye-to-plane distance in the object's own units. Always finite and above zero. */
    readonly perspective: number;
}

export interface Rect {
    x: number;
    y: number;
    width: number;
    height: number;
}

/**
 * What an object with no `perspective` of its own is drawn through.
 *
 * Roughly a portrait lens over a 1920-wide canvas: a tilt reads as a tilt
 * without the object appearing to lunge at the viewer. The same number CSS uses
 * in most of its own examples, for the same reason.
 */
export const DEFAULT_PERSPECTIVE = 800;

/**
 * The angle below which there is no tilt to draw.
 *
 * Not zero: an angle reaches here from a slider, an animation fold and a drag,
 * and any of the three can leave 1e-15 behind where the user means none. The
 * mesh path costs a full offscreen rasterise, so the difference between this
 * test passing and failing is the difference between an ordinary object being
 * free and being drawn twice.
 */
const ANGLE_EPSILON = 1e-4;

/**
 * How much of the focal distance must stay in front of the nearest corner.
 *
 * A large object at a steep angle puts its near corner past the eye, where the
 * divisor reaches zero and then changes sign: the object first grows without
 * bound and then turns inside out. Refusing to draw it would be worse than
 * either — the user is dragging a ring and would watch the object vanish.
 *
 * So the focal distance is raised, for that draw alone, until the nearest
 * corner clears it by this fraction. The tilt keeps turning and simply stops
 * foreshortening any harder, which the eye reads as the object having reached
 * its limit rather than as a fault. The reciprocal is the cap on magnification:
 * at 0.15 no part of an object is drawn more than about 6.7 times its own size,
 * which is already far past anything legible.
 */
const MIN_DEPTH_CLEARANCE = 0.15;

/** Beyond this the cells are smaller than the error they exist to remove. */
const MAX_SUBDIVISIONS = 32;

/** No point in a mesh cell finer than this on screen, however strong the tilt. */
const MIN_CELL_DEVICE_PX = 4;

/**
 * Cells per unit of projective spread and on-screen size.
 *
 * Small because it multiplies a square root of pixels, not a bare ratio. Tuned
 * so a moderately tilted object about four hundred device pixels across is cut
 * about fourteen ways, which is where the previous fixed count sat and where a
 * seam has never been visible.
 */
const SUBDIVISION_GAIN = 0.7;

const DEGREES_TO_RADIANS = Math.PI / 180;

/**
 * A projective map of the plane: three rows of three, applied in homogeneous
 * coordinates and divided through by the third.
 *
 * The renderer works on one of these rather than on the angles above, because a
 * tilt is not the only thing it has to draw. A group's tilt reaches its children
 * as `A^-1 . H . A` — the group's map carried into each child's own frame — and
 * that composition is a homography without being any set of angles at all. The
 * angles stay the authoring form; this is the drawing form.
 *
 * Nothing is lost in the move: a tilt is *exactly* one of these, which
 * `tiltHomography` writes out and a test holds to nine decimals.
 */
export type Homography = readonly [
    number, number, number,
    number, number, number,
    number, number, number,
];

export const IDENTITY_HOMOGRAPHY: Homography = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** `first` applied after `second`, the way transforms read outwards. */
export function multiplyHomography(first: Homography, second: Homography): Homography {
    const out = new Array<number>(9).fill(0);
    for (let row = 0; row < 3; row += 1) {
        for (let col = 0; col < 3; col += 1) {
            let total = 0;
            for (let k = 0; k < 3; k += 1) total += first[row * 3 + k] * second[k * 3 + col];
            out[row * 3 + col] = total;
        }
    }
    return out as unknown as Homography;
}

/**
 * Where a point lands, or null where it does not land anywhere.
 *
 * Null when the divisor has collapsed — a point on the horizon, which has no
 * image on the plane at all. `temperHomography` keeps a draw from ever reaching
 * one, but a caller handed a raw map has to be told rather than handed an
 * infinity that looks like a coordinate.
 */
export function applyHomography(h: Homography, point: Point): Point | null {
    const w = h[6] * point.x + h[7] * point.y + h[8];
    if (!Number.isFinite(w) || Math.abs(w) < TRANSFORM_EPSILON) return null;
    const x = (h[0] * point.x + h[1] * point.y + h[2]) / w;
    const y = (h[3] * point.x + h[4] * point.y + h[5]) / w;
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

export function invertHomography(h: Homography): Homography | null {
    const [a, b, c, d, e, f, g, i, j] = h;
    const A = e * j - f * i;
    const B = f * g - d * j;
    const C = d * i - e * g;
    const det = a * A + b * B + c * C;
    if (!Number.isFinite(det) || Math.abs(det) < TRANSFORM_EPSILON) return null;

    return [
        A / det, (c * i - b * j) / det, (b * f - c * e) / det,
        B / det, (a * j - c * g) / det, (c * d - a * f) / det,
        C / det, (b * g - a * i) / det, (a * e - b * d) / det,
    ];
}

/** A 2x3 affine widened into the 3x3 the renderer composes in. */
export function homographyFromAffine(m: Matrix2D): Homography {
    // Matrix2D is Konva's column-major [a, b, c, d, e, f]: x' = a.x + c.y + e.
    return [m[0], m[2], m[4], m[1], m[3], m[5], 0, 0, 1];
}

/**
 * Whether this map moves anything.
 *
 * Scale-invariant, because a homography and any multiple of it are the same map:
 * the test is against the matrix divided through by its own corner, not against
 * the numbers as they happen to be written.
 */
export function isIdentityHomography(h: Homography): boolean {
    if (!Number.isFinite(h[8]) || Math.abs(h[8]) < TRANSFORM_EPSILON) return false;
    for (let k = 0; k < 9; k += 1) {
        if (Math.abs(h[k] / h[8] - IDENTITY_HOMOGRAPHY[k]) > TRANSFORM_EPSILON) return false;
    }
    return true;
}

/**
 * A map expressed in one frame, re-expressed in the frame `affine` reaches from.
 *
 * `A^-1 . H . A`, and the whole of how a group's tilt reaches its children.
 * Konva has already put the child's own transform `A` on the context, so a child
 * drawing at `A^-1 H A (p)` is drawn by Konva at `H(A(p))` — the group's map
 * applied in the group's own space, exactly as if the group had been warped as
 * one piece. Verified against a direct group-space projection to fourteen
 * decimals, with the child carrying rotation, scale and skew.
 */
export function conjugateHomography(affine: Matrix2D, h: Homography): Homography {
    const forward = homographyFromAffine(affine);
    const back = invertHomography(forward);
    if (!back) return h;
    return multiplyHomography(back, multiplyHomography(h, forward));
}

/** A finite number, or the fallback where the value is not one. */
function finite(value: number | undefined, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/**
 * The tilt an object is drawn through, or null where there is none.
 *
 * Null rather than an identity triple, so a caller's fast path is one null test
 * rather than three float comparisons repeated at every draw site.
 */
export function makePerspective(
    rotateX: number | undefined,
    rotateY: number | undefined,
    perspective: number | undefined,
): Perspective3D | null {
    const x = finite(rotateX, 0);
    const y = finite(rotateY, 0);
    if (Math.abs(x) < ANGLE_EPSILON && Math.abs(y) < ANGLE_EPSILON) return null;

    // A focal distance at or below zero puts the eye on the plane it is looking
    // at, where the projection has no answer at all. `propertyDescriptors` holds
    // the control to a floor of 1; this is the same claim, made where a value
    // from a file rather than from a box can reach.
    const raw = finite(perspective, DEFAULT_PERSPECTIVE);
    return { rotateX: x, rotateY: y, perspective: raw > 0 ? raw : DEFAULT_PERSPECTIVE };
}

/** The tilt these props ask for, or null where 3D is off or the object is flat. */
export function readPerspective(props: Partial<ObjectProps>): Perspective3D | null {
    if (!props.perspectiveEnabled) return null;
    return makePerspective(props.rotateX, props.rotateY, props.perspective);
}

/**
 * The tilt, as the matrix the renderer draws through.
 *
 * `Rx(a)` then `Ry(b)` on the `z = 0` plane, then the divide by `d - z`, about
 * `pivot`. Numerator and denominator both come out linear in the point, which is
 * what makes the map projective rather than merely non-affine — so it fits in
 * nine numbers and composes with everything else by multiplication.
 *
 * Reading the rows: the first two are `Rx . Ry` scaled by `d`, and the third is
 * `d - z` written out. `T(pivot)` on either side turns it about the pivot rather
 * than about the origin.
 */
export function tiltHomography(p: Perspective3D, pivot: Point): Homography {
    const a = p.rotateX * DEGREES_TO_RADIANS;
    const b = p.rotateY * DEGREES_TO_RADIANS;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const cb = Math.cos(b);
    const sb = Math.sin(b);
    const d = p.perspective;

    const centred: Homography = [
        d * cb, 0, 0,
        d * sb * sa, d * ca, 0,
        sb * ca, -sa, d,
    ];
    const there: Homography = [1, 0, pivot.x, 0, 1, pivot.y, 0, 0, 1];
    const back: Homography = [1, 0, -pivot.x, 0, 1, -pivot.y, 0, 0, 1];
    return multiplyHomography(there, multiplyHomography(centred, back));
}

/** The tilt these props ask for, as a matrix, or null where there is none. */
export function tiltOf(props: Partial<ObjectProps>, pivot: Point): Homography | null {
    const tilt = readPerspective(props);
    return tilt ? tiltHomography(tilt, pivot) : null;
}

/** Whether this object carries a tilt at all — the question ungroup has to ask. */
export function hasTilt(props: Partial<ObjectProps>): boolean {
    return readPerspective(props) !== null;
}

/** Everything one draw needs from the projection, worked out once. */
export interface ProjectionPlan {
    /** The map the draw uses, which the near guard below may have eased back. */
    readonly homography: Homography;
    /** The source rect's corners projected: top-left, top-right, bottom-right, bottom-left. */
    readonly quad: readonly [Point, Point, Point, Point];
    /** Largest divisor over smallest across the quad — how projective this draw is. */
    readonly spread: number;
    /**
     * The largest the projection makes anything, as a multiple of its own size.
     *
     * What the renderer sizes the flat buffer from: text and path shapes are
     * rasterised into it once, so a buffer cut to the object's own size hands a
     * magnified edge a fraction of the pixels it is drawn with.
     */
    readonly magnify: number;
}

/** The four corners of a rect, clockwise from top-left. */
function cornersOf(rect: Rect): [Point, Point, Point, Point] {
    const right = rect.x + rect.width;
    const bottom = rect.y + rect.height;
    return [
        { x: rect.x, y: rect.y },
        { x: right, y: rect.y },
        { x: right, y: bottom },
        { x: rect.x, y: bottom },
    ];
}

/** The divisor at a point — the thing the near guard watches. */
function divisorAt(h: Homography, p: Point): number {
    return h[6] * p.x + h[7] * p.y + h[8];
}

/**
 * The same map with a positive corner, so the guard has a sign to reason about.
 * A homography and any multiple of it are the same map, so this costs nothing.
 */
function orient(h: Homography): Homography {
    return h[8] < 0 ? (h.map(v => -v) as unknown as Homography) : h;
}

/**
 * The map eased back until every corner stays in front of the eye.
 *
 * A large object at a steep angle puts its near corner past the eye, where the
 * divisor reaches zero and then changes sign: the object first grows without
 * bound and then turns inside out. Refusing to draw it would be worse than
 * either — the user is dragging a ring and would watch the object vanish.
 *
 * So the projective row is scaled back, for that draw alone, by the most it can
 * be while leaving every corner's divisor at `MIN_DEPTH_CLEARANCE` of the map's
 * own. At a scale of one nothing changes, which is every ordinary object; at
 * zero the divisor is constant and what is left is the same tilt drawn flat.
 * Between them the tilt keeps turning and simply stops foreshortening any
 * harder, which the eye reads as a limit rather than as a fault.
 *
 * The whole row rather than a focal distance, because a map composed out of a
 * group's tilt and a child's has no single focal distance left to raise.
 */
export function temperHomography(h: Homography, rect: Rect): Homography {
    const oriented = orient(h);
    const own = oriented[8];
    if (!Number.isFinite(own) || Math.abs(own) < TRANSFORM_EPSILON) return oriented;

    let eased = 1;
    for (const corner of cornersOf(rect)) {
        // How this corner's divisor moves as the row is scaled up.
        const slope = oriented[6] * corner.x + oriented[7] * corner.y;
        // A corner that only ever recedes can never crowd the eye.
        if (slope >= 0) continue;
        eased = Math.min(eased, ((MIN_DEPTH_CLEARANCE - 1) * own) / slope);
    }
    if (eased >= 1) return oriented;

    const scale = Math.max(0, eased);
    return [
        oriented[0], oriented[1], oriented[2],
        oriented[3], oriented[4], oriented[5],
        oriented[6] * scale, oriented[7] * scale, oriented[8],
    ];
}

/**
 * How much the map stretches the plane, locally, at one point.
 *
 * The largest singular value of the map's Jacobian there. A projective map does
 * not stretch evenly — that is the whole of what makes it projective — so a
 * single number for the object as a whole would either blur its near edge or
 * pay for detail its far edge cannot use. This is the honest local answer, and
 * the renderer takes the largest of them across the corners.
 */
function stretchAt(h: Homography, source: Point, landed: Point): number {
    const w = divisorAt(h, source);
    if (Math.abs(w) < TRANSFORM_EPSILON) return 1;
    const a = (h[0] - landed.x * h[6]) / w;
    const c = (h[1] - landed.x * h[7]) / w;
    const b = (h[3] - landed.y * h[6]) / w;
    const d = (h[4] - landed.y * h[7]) / w;
    return Math.hypot((a + d) / 2, (b - c) / 2) + Math.hypot((a - d) / 2, (b + c) / 2);
}

/** The plan for drawing this rect through this map. */
export function planProjection(h: Homography, rect: Rect): ProjectionPlan {
    const homography = temperHomography(h, rect);

    let widest = 0;
    let tightest = Infinity;
    let magnify = 1;

    const quad = cornersOf(rect).map(corner => {
        const w = Math.abs(divisorAt(homography, corner));
        if (w > widest) widest = w;
        if (w < tightest) tightest = w;
        // Tempering has held the corners in front of the eye, so this lands.
        const landed = applyHomography(homography, corner) ?? corner;
        magnify = Math.max(magnify, stretchAt(homography, corner, landed));
        return landed;
    }) as [Point, Point, Point, Point];

    return {
        homography,
        quad,
        spread: tightest > TRANSFORM_EPSILON && Number.isFinite(widest) ? widest / tightest : 1,
        // At or above one: a map that only ever shrinks still needs the object's
        // own resolution, and asking for less would throw detail away to sharpen
        // nothing.
        magnify: Number.isFinite(magnify) ? Math.max(1, magnify) : 1,
    };
}

/** The plan for a leaf object's own tilt, which is the common case spelled once. */
export function planTilt(p: Perspective3D, rect: Rect, pivot: Point): ProjectionPlan {
    return planProjection(tiltHomography(p, pivot), rect);
}

/**
 * Where a point of the object's own space lands, under a settled plan.
 *
 * The divisor is affine in the point, so its extremes over a rect are at the
 * corners — and tempering has already held those in front of the eye. A point
 * inside the rect therefore always lands; the fallback covers only the sliver of
 * bleed the mesh reaches past its own edge.
 */
export function projectWith(plan: ProjectionPlan, point: Point): Point {
    return applyHomography(plan.homography, point) ?? point;
}

/**
 * How finely to cut the mesh, per axis.
 *
 * The error left by approximating the projection with one affine per cell is
 * quadratic in the cell's size and grows with how much the divisor varies across
 * it. Both of those are measured **where the cell lands**, so holding the error
 * to a fixed number of device pixels makes the count grow with the square root
 * of the object's size on screen. It does not stay fixed.
 *
 * Staying fixed is what it used to do, and it is why a tilted object was smooth
 * zoomed in and ragged zoomed out. The count came from the spread alone, which
 * does not change with the zoom, so the same fourteen or so cells were packed
 * into whatever the zoom left of the object: cells a hundred pixels wide at one
 * end of the range and four at the other. The seam bleed is a fixed 0.75 of a
 * device pixel — it has to be, that is the width of the antialiasing it closes —
 * so as the cells shrank it went from under a hundredth of a cell to nearly a
 * fifth of one. Every one of those overlaps composites the object's own
 * antialiased edge twice where a boundary crosses it, and at low zoom there were
 * enough of them per pixel of silhouette to read as a staircase.
 *
 * Growing the count with the screen fixes both ends: fewer cells when the object
 * is small, so the overlaps thin out, and more when it is large, where the error
 * per cell in device pixels was quietly the worst.
 *
 * The floor still applies. Cells finer than a few device pixels cost a
 * `drawImage` each and cannot show a difference.
 */
export function subdivisionCount(plan: ProjectionPlan, deviceSpan: number): number {
    const span = Math.max(0, deviceSpan);
    const detail = Math.sqrt(Math.max(0, plan.spread - 1) * span);
    const byError = Math.ceil(detail * SUBDIVISION_GAIN);
    const bySize = Math.floor(span / MIN_CELL_DEVICE_PX);
    return Math.max(1, Math.min(MAX_SUBDIVISIONS, Math.min(byError, bySize)));
}

/** The axis-aligned box the projected quad covers, in the object's own space. */
export function projectedBounds(plan: ProjectionPlan): Rect {
    const xs = plan.quad.map(p => p.x);
    const ys = plan.quad.map(p => p.y);
    const left = Math.min(...xs);
    const top = Math.min(...ys);
    return { x: left, y: top, width: Math.max(...xs) - left, height: Math.max(...ys) - top };
}
