/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { ObjectPathSpec, Point, SceneObject, ShapePath } from '@/engine/Types';
import type { ArcTable } from '../shape/shapePathSampling';
import { buildArcTable, buildPacingCurve, momentumEase, pacedArcFraction, sampleArcTable } from '../shape/shapePathSampling';
import { getShapePaths } from '../shape/shape';
import { getShapePlacement, shapeLinearMatrix } from '../shape/shapeTransform';
import {
    applyMatrix,
    IDENTITY_MATRIX,
    invertMatrix,
    multiplyMatrix,
    type Matrix2D,
} from '../spatial/groupTransform';
import { parentWorldMatrix } from '../spatial/objectSpace';
import { PERCENT } from '../core/constants';
import { clamp } from '../core/utils';

/**
 * Where an object riding another shape's sub-path stands at a given progress.
 *
 * The guide is read at its **authored** state, not at its evaluated frame.
 * `Runtime.evaluate` folds the whole document in one pass with no previous-frame
 * reads, so sampling another object's evaluated properties would make the answer
 * depend on the order objects happen to be visited, and would admit a cycle the
 * moment two objects followed each other. The visible consequence is that
 * animating the guide shape itself does not sway the paths riding it.
 *
 * Coordinates are answered in the **rider's** parent frame, because that is
 * where they are written: the engine puts the sampled point straight into the
 * rider's own position, which Konva then composes through whatever groups the
 * rider sits in. Guide and rider need not share a parent, so the two chains are
 * both taken and the difference between them is what this returns.
 *
 * Both chains arrive as matrices rather than being looked up here, so the
 * module stays free of the scene. Omitting them means the identity, which is
 * exactly the answer for a guide and a rider that both sit at the top level.
 */

const DEGREES_TO_RADIANS = Math.PI / 180;
const RADIANS_TO_DEGREES = 180 / Math.PI;

export interface ObjectPathFrame {
    x: number;
    y: number;
    /**
     * Direction of travel here, in degrees and in stage space.
     *
     * Reported whether or not the animation turns the object: whether it does
     * is the move's own business, and the sampler's job stops at describing the
     * path.
     */
    heading: number;
}

/**
 * Where a lap-and-a-half along a closed path leaves you.
 *
 * A whole number of laps lands on the end rather than back at the start: the
 * two are the same place on a closed path, but only one of them reports the
 * heading of the segment the object arrived on.
 */
function wrapProgress(value: number): number {
    if (value <= 0) return 0;
    const fraction = value % 1;
    return fraction === 0 ? 1 : fraction;
}

/**
 * How far along the path progress `t` has carried the object, 0..1.
 *
 * Momentum eases the whole traversal before the speed multiplier, so an orbit
 * ramps up once at the start and down once at the end rather than stalling at
 * the seam on every lap; the bend weighting then applies within each lap, which
 * is where it belongs.
 */
function travelFraction(spec: ObjectPathSpec, table: ArcTable, closed: boolean, t: number): number {
    const momentum = clamp(spec.momentum / PERCENT, 0, 1);
    const travelled = momentumEase(t, momentum) * spec.speed;
    const lap = closed ? wrapProgress(travelled) : clamp(travelled, 0, 1);

    const pacing = buildPacingCurve(table, momentum, closed);
    return pacing ? pacedArcFraction(pacing, lap) : lap;
}

/** Whether the sub-path actually closes, on the same terms the segments do. */
function isClosedPath(path: ShapePath): boolean {
    return path.closed !== false && (path.pathPoints?.length ?? 0) > 2;
}

/** The authored state of the guide, which is what its geometry is read from. */
function guideProps(guide: SceneObject) {
    return guide.baseProps ?? guide.props;
}

/**
 * The referenced sub-path, or undefined if the reference no longer resolves.
 *
 * Matched by id with no fall back to the first sub-path: silently riding a
 * different curve than the one that was picked is worse than visibly riding
 * none, and the panel surfaces the unresolved reference so it can be re-picked.
 */
export function resolveGuidePath(
    spec: ObjectPathSpec,
    guide: SceneObject | undefined,
): ShapePath | undefined {
    if (!guide || guide.type !== 'shape') return undefined;
    return getShapePaths(guideProps(guide)).find(path => path.id === spec.pathId);
}

/**
 * The groups between the guide and the rider.
 *
 * A guide inside a group that has been moved is *drawn* somewhere its own
 * coordinates do not say, so a rider placed by those coordinates ran the old
 * route: the outline visibly moved and the object kept following where it used
 * to be, with the guide polyline drawn at that same stale place so the canvas
 * agreed with itself and showed the user nothing to diagnose.
 */
export interface GuideFrames {
    /** The chain above the guide, taking its coordinates to the scene. */
    readonly guideWorld: Matrix2D;
    /** The inverse of the chain above the rider, taking the scene back down. */
    readonly riderWorldInverse: Matrix2D;
}

const NO_FRAMES: GuideFrames = {
    guideWorld: IDENTITY_MATRIX,
    riderWorldInverse: IDENTITY_MATRIX,
};

/**
 * The two chains for one guide and one rider, from the scene.
 *
 * A convenience over `parentWorldMatrix`, so the four call sites cannot each
 * decide differently which of the two objects the coordinates belong to.
 */
export function guideFrames(
    objects: readonly SceneObject[],
    guideId: string,
    riderId: string,
): GuideFrames {
    const riderWorld = parentWorldMatrix(objects, riderId);
    return {
        guideWorld: parentWorldMatrix(objects, guideId),
        riderWorldInverse: invertMatrix(riderWorld) ?? IDENTITY_MATRIX,
    };
}

/** Guide-local to rider-local, in one map. */
function guideToRider(guide: SceneObject, frames: GuideFrames): Matrix2D {
    const placement = getShapePlacement(guideProps(guide));
    const own = multiplyMatrix(
        [1, 0, 0, 1, placement.x, placement.y],
        shapeLinearMatrix(placement),
    );
    return multiplyMatrix(frames.riderWorldInverse, multiplyMatrix(frames.guideWorld, own));
}

/** Where along the path progress `t` lands, and which way it faces, or null. */
export function sampleObjectPath(
    spec: ObjectPathSpec,
    guide: SceneObject | undefined,
    t: number,
    frames: GuideFrames = NO_FRAMES,
): ObjectPathFrame | null {
    const path = resolveGuidePath(spec, guide);
    if (!path || !guide) return null;

    const table = buildArcTable(path);
    const sample = sampleArcTable(table, travelFraction(spec, table, isClosedPath(path), t));
    if (!sample) return null;

    const toRider = guideToRider(guide, frames);
    const placed = applyMatrix(toRider, sample);

    // The linear part alone: a heading is a direction, so it takes the rotation,
    // the shear and any mirroring in the scale, but not the origin. Taken as the
    // difference of two mapped points rather than by adding angles, which picks
    // up every group's rotation in one expression.
    const radians = sample.angle * DEGREES_TO_RADIANS;
    const origin = applyMatrix(toRider, { x: 0, y: 0 });
    const tip = applyMatrix(toRider, { x: Math.cos(radians), y: Math.sin(radians) });

    return {
        x: placed.x,
        y: placed.y,
        heading: Math.atan2(tip.y - origin.y, tip.x - origin.x) * RADIANS_TO_DEGREES,
    };
}

/** The followed path as stage-space points, for drawing it on the canvas. */
export function guidePathPolyline(
    spec: ObjectPathSpec,
    guide: SceneObject | undefined,
    frames: GuideFrames = NO_FRAMES,
): Point[] {
    const path = resolveGuidePath(spec, guide);
    if (!path || !guide) return [];

    const toRider = guideToRider(guide, frames);
    return buildArcTable(path).points.map(point => applyMatrix(toRider, point));
}
