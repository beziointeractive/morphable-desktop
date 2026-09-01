/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { BezierPoints, Point } from '@/engine/Types';

/**
 * The four control points a staged path of any length means.
 *
 * One function, because the overlay that drew the preview and the two places
 * that committed it each answered this separately and one of them disagreed.
 * With three staged points the overlay drew a real curve bending toward the
 * middle handle — the handle followed the pointer and the amber line bulged
 * with it — while both commits threw that middle point away and synthesised two
 * controls on the straight line between the ends. The user pulled out a curve,
 * pressed Add Animation, and the object travelled in a dead straight line.
 *
 * Three points are reachable because the path-point list's delete button has no
 * floor: bezier seeds four and the user can remove one.
 *
 * What three points *should* mean is a quadratic, so that is what they mean
 * here — raised to a cubic by the standard elevation, which reproduces the
 * quadratic exactly rather than approximating it. Two points are a straight
 * chord, which is what both commits already did and what the overlay already
 * drew. Beyond four, the extra points are not represented in a cubic and are
 * dropped, so the overlay must not draw handles for them.
 */
export function toCubic(points: readonly Point[]): BezierPoints | null {
    if (points.length < 2) return null;
    if (points.length >= 4) return points.slice(0, 4) as unknown as BezierPoints;

    const start = points[0];
    const end = points[points.length - 1];

    if (points.length === 2) {
        return [
            start,
            { x: start.x + (end.x - start.x) / 3, y: start.y + (end.y - start.y) / 3 },
            { x: start.x + 2 * (end.x - start.x) / 3, y: start.y + 2 * (end.y - start.y) / 3 },
            end,
        ];
    }

    // Degree elevation: a quadratic with control `c` is the cubic whose two
    // controls sit two thirds of the way from each end toward `c`.
    const control = points[1];
    return [
        start,
        { x: start.x + (2 / 3) * (control.x - start.x), y: start.y + (2 / 3) * (control.y - start.y) },
        { x: end.x + (2 / 3) * (control.x - end.x), y: end.y + (2 / 3) * (control.y - end.y) },
        end,
    ];
}

/** How many staged points {@link toCubic} actually reads. */
export function cubicPointCount(points: readonly Point[]): number {
    return Math.min(points.length, 4);
}

/** Point on a cubic bezier at `t`, or the origin if the curve is malformed. */
export function bezierPoint(points: BezierPoints, t: number): Point {
    if (!Array.isArray(points) || points.length < 4) {
        return { x: 0, y: 0 };
    }
    const [p0, p1, p2, p3] = points;
    const inv = 1 - t;
    return {
        x: inv ** 3 * p0.x + 3 * inv ** 2 * t * p1.x + 3 * inv * t ** 2 * p2.x + t ** 3 * p3.x,
        y: inv ** 3 * p0.y + 3 * inv ** 2 * t * p1.y + 3 * inv * t ** 2 * p2.y + t ** 3 * p3.y,
    };
}

/**
 * Point at `t` along a polyline through `points`, each leg taking an equal
 * share of the progress.
 *
 * A path can be left with one point — the property panel seeds three and the
 * user can delete two — and the segment maths would then index past the end of
 * the array and evaluate `undefined.x` on every frame of playback.
 */
export function waypointPoint(points: readonly Point[], t: number): Point {
    if (!Array.isArray(points) || points.length === 0) return { x: 0, y: 0 };
    if (points.length === 1) return { x: points[0].x, y: points[0].y };

    // `Math.min` and `Math.max` pass NaN through, so a non-finite `t` reached
    // `points[NaN]` — undefined — and the read below threw out of the middle of
    // the evaluator's per-scene loop, committing some scenes at the new time and
    // leaving the rest at the old one. Held at the start of the path rather than
    // sent to the origin, which is a real place on the stage.
    //
    // Only non-finite. A `t` outside 0..1 is deliberate: the clamp below is on
    // the *index*, so an easing that overshoots extrapolates along the path,
    // which is what a spring or a bezier with control points outside the unit
    // box is for.
    if (!Number.isFinite(t)) return { x: points[0].x, y: points[0].y };

    const legs = points.length - 1;
    const segment = Math.max(0, Math.min(Math.floor(t * legs), legs - 1));
    const localT = t * legs - segment;
    const from = points[segment];
    const to = points[segment + 1];
    return {
        x: from.x + (to.x - from.x) * localT,
        y: from.y + (to.y - from.y) * localT,
    };
}

/** Degrees per radian, so a heading reads in the unit objects store rotation in. */
const RADIANS_TO_DEGREES = 180 / Math.PI;

/**
 * The direction a displacement points, in degrees, or null if it has none.
 *
 * Null rather than zero for a vector of no length: an object that is not going
 * anywhere has no heading, and zero would turn it to face east.
 */
export function vectorHeading(vector: Point): number | null {
    if (vector.x === 0 && vector.y === 0) return null;
    return Math.atan2(vector.y, vector.x) * RADIANS_TO_DEGREES;
}

/**
 * Direction of travel along a cubic bezier at `t`.
 *
 * The derivative vanishes wherever a control point sits on its own anchor, and
 * at those instants the curve still has a direction — so the chord across the
 * whole curve stands in, which is the direction it is broadly heading.
 */
export function bezierTangent(points: BezierPoints, t: number): Point {
    if (!Array.isArray(points) || points.length < 4) {
        return { x: 0, y: 0 };
    }
    const [p0, p1, p2, p3] = points;
    const inv = 1 - t;
    const derivative = {
        x: 3 * inv ** 2 * (p1.x - p0.x) + 6 * inv * t * (p2.x - p1.x) + 3 * t ** 2 * (p3.x - p2.x),
        y: 3 * inv ** 2 * (p1.y - p0.y) + 6 * inv * t * (p2.y - p1.y) + 3 * t ** 2 * (p3.y - p2.y),
    };
    if (derivative.x !== 0 || derivative.y !== 0) return derivative;
    return { x: p3.x - p0.x, y: p3.y - p0.y };
}

/**
 * The geometry a move travels, in whichever of the three shapes it is authored.
 *
 * Named separately from `Animation` so the staged draft the ghost preview is
 * built from can be asked the same question as a committed animation, and the
 * two cannot answer it differently.
 */
export interface MoveGeometry {
    from: Point;
    to: Point;
    waypoints?: readonly Point[];
    bezier?: BezierPoints;
}

/**
 * Which way a move is travelling at `t`, in degrees, or null if it has no
 * direction at that instant.
 *
 * The branches are tried in the order the evaluator samples position in, so a
 * heading can never describe a different journey than the object takes.
 */
export function moveHeadingAt(geometry: MoveGeometry, t: number): number | null {
    if (geometry.bezier) return vectorHeading(bezierTangent(geometry.bezier, t));
    if (geometry.waypoints) return vectorHeading(waypointTangent(geometry.waypoints, t));
    return vectorHeading({
        x: geometry.to.x - geometry.from.x,
        y: geometry.to.y - geometry.from.y,
    });
}

/** Direction of the leg a polyline is on at `t`, matching `waypointPoint`. */
export function waypointTangent(points: readonly Point[], t: number): Point {
    if (!Array.isArray(points) || points.length < 2) return { x: 0, y: 0 };

    const legs = points.length - 1;
    const segment = Math.max(0, Math.min(Math.floor(t * legs), legs - 1));
    const from = points[segment];
    const to = points[segment + 1];
    return { x: to.x - from.x, y: to.y - from.y };
}
