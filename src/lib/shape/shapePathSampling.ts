/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { BezierPoints, Point, ShapePath } from '@/engine/Types';
import { bezierPoint } from '../animation/pathInterpolation';
import { clamp } from '../core/utils';
import { shapeSegments, type ShapeSegment } from './shape';

/**
 * Walking a shape sub-path at a constant speed.
 *
 * Konva ships `Path.getPointAtLength`, and it is not usable here: it walks a
 * whole multi-`M` string as one length domain, so it cannot address a single
 * sub-path, and its cubic branch solves for arc length against the *entire*
 * path's length rather than the segment's own, which makes it coarse on a path
 * with many segments. It also offers no tangent at all.
 *
 * So the path is flattened once into a polyline with a cumulative-distance
 * table, and sampling is a search in that table. Measuring progress by distance
 * rather than by segment index is what every other tool does — SVG
 * `animateMotion`, CSS `offset-path`, GSAP MotionPath, After Effects — and it is
 * what keeps travel even where the anchors are unevenly spaced. Note that this
 * deliberately differs from `waypointPoint`, which gives each leg an equal share
 * of the clock.
 *
 * Pure and Konva-free, so the engine can call it without taking a renderer
 * dependency.
 */

/** Target spacing between flattened samples on a curve, in the shape's own units. */
const FLATTEN_SPACING_PX = 4;

/** Floor, so a tight curve is never reduced to a couple of chords. */
const MIN_CUBIC_SAMPLES = 8;

/** Ceiling, so one enormous curve cannot dominate a per-frame budget. */
const MAX_CUBIC_SAMPLES = 64;

const RADIANS_TO_DEGREES = 180 / Math.PI;

/** Stations the pacing profile is measured on, spread evenly along the path. */
const PACING_STATIONS = 192;

/** How far a slowdown bleeds into the approach and the exit, in stations. */
const PACING_BLUR_STATIONS = 6;

/** Two box passes make a triangular kernel, which reads smoother than one. */
const PACING_BLUR_PASSES = 2;

/**
 * How much a bend of the path's own average curvature slows the object at full
 * momentum. Only the variation matters: a constant weight normalises away, so a
 * circle is still walked at an even pace however high this is.
 */
const CORNER_GAIN = 4;

/** Ceiling on the curvature ratio, so a hairpin slows the object without stalling it. */
const CORNER_CAP = 6;

const TWO_PI = Math.PI * 2;

export interface PathSample {
    x: number;
    y: number;
    /** Heading along the path at this point, in degrees, matching how objects store rotation. */
    angle: number;
}

export interface ArcTable {
    /** The flattened polyline, in the shape's own space. */
    points: Point[];
    /**
     * Distance along the polyline to each point; the last entry is the total.
     * Strictly increasing, because coincident samples are dropped as they are
     * collected — a zero-length pair has no direction to report.
     */
    lengths: number[];
}

function distanceBetween(from: Point, to: Point): number {
    return Math.hypot(to.x - from.x, to.y - from.y);
}

/**
 * How many chords one curved segment is worth.
 *
 * Measured against the control polygon rather than the straight chord between
 * the endpoints: a curve that leaves and returns to nearly the same place has a
 * short chord and a long arc, and sizing off the chord would flatten it to
 * almost nothing.
 */
function cubicSampleCount(segment: ShapeSegment): number {
    const { from, to, control } = segment;
    if (!control) return 1;

    const hull = distanceBetween(from, control.c1)
        + distanceBetween(control.c1, control.c2)
        + distanceBetween(control.c2, to);
    return clamp(Math.ceil(hull / FLATTEN_SPACING_PX), MIN_CUBIC_SAMPLES, MAX_CUBIC_SAMPLES);
}

/** The polyline and distance table for one sub-path, in the shape's own space. */
export function buildArcTable(path: ShapePath): ArcTable {
    const anchors = path?.pathPoints || [];
    const points: Point[] = [];
    const lengths: number[] = [];

    const push = (point: Point): void => {
        if (points.length === 0) {
            points.push(point);
            lengths.push(0);
            return;
        }
        const step = distanceBetween(points[points.length - 1], point);
        if (step === 0) return;
        points.push(point);
        lengths.push(lengths[lengths.length - 1] + step);
    };

    if (anchors.length > 0) push({ x: anchors[0].x, y: anchors[0].y });

    for (const segment of shapeSegments(anchors, path?.closed !== false)) {
        if (!segment.control) {
            push({ x: segment.to.x, y: segment.to.y });
            continue;
        }
        const curve = [
            segment.from,
            segment.control.c1,
            segment.control.c2,
            segment.to,
        ] as unknown as BezierPoints;
        const steps = cubicSampleCount(segment);
        for (let step = 1; step <= steps; step++) {
            push(bezierPoint(curve, step / steps));
        }
    }

    return { points, lengths };
}

/** Index of the pair bracketing `target`, as the pair's first point. */
function bracketIndex(lengths: number[], target: number): number {
    let low = 0;
    let high = lengths.length - 2;
    while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (lengths[mid] <= target) {
            low = mid;
        } else {
            high = mid - 1;
        }
    }
    return low;
}

/**
 * The point and heading a fraction `t` of the way along the path by distance.
 *
 * Null when the path has no length to walk — a sub-path of one anchor, or of
 * several that coincide. The caller treats that as contributing nothing rather
 * than as an origin, since (0, 0) is a real place on the stage.
 */
export function sampleArcTable(table: ArcTable, t: number): PathSample | null {
    const { points, lengths } = table;
    if (points.length < 2) return null;

    const total = lengths[lengths.length - 1];
    if (total <= 0) return null;

    const target = clamp(t, 0, 1) * total;
    const index = bracketIndex(lengths, target);
    const from = points[index];
    const to = points[index + 1];

    const span = lengths[index + 1] - lengths[index];
    const local = span > 0 ? (target - lengths[index]) / span : 0;
    // Snapped at the ends rather than lerped to them: a finished move that lands
    // a float away from the last point displaces everything chained after it.
    const landed = local <= 0 ? from : local >= 1 ? to : {
        x: from.x + (to.x - from.x) * local,
        y: from.y + (to.y - from.y) * local,
    };

    return {
        x: landed.x,
        y: landed.y,
        angle: Math.atan2(to.y - from.y, to.x - from.x) * RADIANS_TO_DEGREES,
    };
}

/**
 * Eases the whole traversal in and out, as a body with weight would.
 *
 * Applied to the animation's progress before the speed multiplier rather than
 * to the path, so an orbit ramps up once at the start and down once at the end
 * instead of stalling at the seam on every lap.
 */
export function momentumEase(t: number, momentum: number): number {
    if (momentum <= 0) return t;
    const p = clamp(t, 0, 1);
    // Smootherstep: zero slope at both ends, and steep enough in the middle to
    // read as weight rather than as a rounding of the corners.
    const smoothed = p * p * p * (p * (p * 6 - 15) + 10);
    return p + (smoothed - p) * clamp(momentum, 0, 1);
}

/**
 * A mapping from progress to distance along the path, slower through bends.
 *
 * Null at zero momentum, which is the caller's signal to walk the arc table
 * directly — so an animation that does not ask for this pays nothing for it and
 * behaves exactly as it did before the control existed.
 */
export interface PacingCurve {
    /**
     * Normalised progress at each station boundary, from 0 to 1.
     *
     * Station *j* covers the arc from `j / stations` to `(j + 1) / stations`, so
     * the arc is implied by the index and only the time needs storing.
     */
    times: number[];
}

/** Shortest turn between two headings, in radians, always positive. */
function turnBetween(from: number, to: number): number {
    let delta = to - from;
    while (delta > Math.PI) delta -= TWO_PI;
    while (delta < -Math.PI) delta += TWO_PI;
    return Math.abs(delta);
}

/** Heading at the middle of each station, walked in one pass over the table. */
function stationHeadings(table: ArcTable, stations: number): number[] {
    const { points, lengths } = table;
    const total = lengths[lengths.length - 1];
    const headings: number[] = [];

    let index = 0;
    for (let station = 0; station < stations; station++) {
        const target = ((station + 0.5) / stations) * total;
        while (index < lengths.length - 2 && lengths[index + 1] < target) index++;
        const from = points[index];
        const to = points[index + 1];
        headings.push(Math.atan2(to.y - from.y, to.x - from.x));
    }
    return headings;
}

/** One box-average pass, wrapping at the seam when the path closes. */
function blurPass(values: number[], radius: number, wrap: boolean): number[] {
    const count = values.length;
    const out: number[] = [];
    for (let i = 0; i < count; i++) {
        let sum = 0;
        for (let offset = -radius; offset <= radius; offset++) {
            const at = wrap
                ? (i + offset + count * 2) % count
                : Math.min(count - 1, Math.max(0, i + offset));
            sum += values[at];
        }
        out.push(sum / (radius * 2 + 1));
    }
    return out;
}

export function buildPacingCurve(
    table: ArcTable,
    momentum: number,
    closed: boolean,
): PacingCurve | null {
    const weight = clamp(momentum, 0, 1);
    if (weight <= 0) return null;

    const total = table.lengths[table.lengths.length - 1] ?? 0;
    if (table.points.length < 2 || total <= 0) return null;

    const headings = stationHeadings(table, PACING_STATIONS);

    // Turn per station against the turn a circle of the same perimeter would
    // make, which is what keeps the measure scale-free: the same drawing at
    // twice the size paces identically.
    const evenTurn = TWO_PI / PACING_STATIONS;
    const curvature = headings.map((heading, station) => {
        const previous = station > 0
            ? headings[station - 1]
            : closed ? headings[PACING_STATIONS - 1] : heading;
        return Math.min(turnBetween(previous, heading) / evenTurn, CORNER_CAP);
    });

    let spread = curvature;
    for (let pass = 0; pass < PACING_BLUR_PASSES; pass++) {
        spread = blurPass(spread, PACING_BLUR_STATIONS, closed);
    }

    const times = [0];
    let running = 0;
    for (const bend of spread) {
        running += 1 + weight * CORNER_GAIN * bend;
        times.push(running);
    }

    return { times: times.map(value => value / running) };
}

/** Where along the path, as a fraction of its length, progress `t` has reached. */
export function pacedArcFraction(pacing: PacingCurve, t: number): number {
    const { times } = pacing;
    const stations = times.length - 1;
    const target = clamp(t, 0, 1);

    let low = 0;
    let high = stations - 1;
    while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (times[mid] <= target) {
            low = mid;
        } else {
            high = mid - 1;
        }
    }

    const span = times[low + 1] - times[low];
    const local = span > 0 ? (target - times[low]) / span : 0;
    return (low + local) / stations;
}
