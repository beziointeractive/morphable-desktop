/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { ObjectProps, ObjectType, TransformOp } from '@/engine/Types';

/**
 * What a transform gesture changed, read from the frame it started on and the
 * frame it ended on.
 *
 * Both readings come off the canvas, so both carry whatever an animation was
 * contributing at the time. Their difference does not: that cancels, leaving
 * only what the user did. This is why a gesture is described as a change rather
 * than as a destination — a destination taken from the canvas is a frame of
 * animation, and writing one into the document is what used to corrupt it.
 *
 * Position, angles and skews accumulate by addition. Size goes by ratio, so a
 * motion keeps its proportions when the object it belongs to is resized.
 */

/** Properties a transform gesture can change, and how each one accumulates. */
const ADDITIVE: (keyof ObjectProps)[] = ['x', 'y', 'rotate', 'skewX', 'skewY'];

/** Smallest change worth recording, below which this is pointer noise. */
const EPSILON = 1e-6;

/**
 * Properties a transform resolves onto an object that did not carry them.
 *
 * A box sized only by `size` gains a concrete `width` and `height` the moment
 * it is resized; a shape storing only `pathPoints` gains `paths`.
 */
const RESOLVED_BY_TRANSFORM: (keyof ObjectProps)[] = [
    'width',
    'height',
    'size',
    'paths',
    'pathPoints',
    'autoResize',
    // A group is written back by `syncGroupToRuntime`, which resolves these
    // four. Every group the editor builds carries them already, because
    // `createGroupTransform` writes them explicitly — but that is an invariant
    // of today's writer, and a restore that depends on it fails silently and
    // invisibly the day a document arrives without them.
    'pivotX',
    'pivotY',
    'scaleX',
    'scaleY',
];

/**
 * The frame a gesture starts on, in a form that can be put back.
 *
 * A plain copy cannot be: restoring is a patch, and a patch says nothing about
 * a key it does not name, so a property the gesture *resolved* survived the
 * restore. Escape out of a resize and the object kept the concrete width the
 * drag had given it, which then wins over the `size` it was actually authored
 * with. The absent keys are recorded as an explicit `undefined` for exactly the
 * reason `Runtime.snapshotPosition` records a missing baseline that way.
 */
export function transformStartSnapshot(props: Partial<ObjectProps>): Partial<ObjectProps> {
    const snapshot: Partial<ObjectProps> = { ...props };
    for (const key of RESOLVED_BY_TRANSFORM) {
        if (!(key in snapshot)) (snapshot as Record<string, unknown>)[key] = undefined;
    }
    return snapshot;
}

/** The size a frame renders at, with any scale factor folded in. */
function effectiveSize(props: Partial<ObjectProps>): { width: number; height: number } {
    const scale = props.scale ?? 1;
    return {
        width: (props.width ?? props.size ?? 0) * scale,
        height: (props.height ?? props.size ?? 0) * scale,
    };
}

/**
 * How an object records being stretched, which decides how a stretch is read
 * back off it.
 *
 * - `size` — banked into concrete width and height. Boxes, text, media.
 * - `perAxis` — kept as scale factors, because a group has no dimensions of its
 *   own to bank anything into.
 * - `geometry` — written into the object's own points. A shape is resized by
 *   moving its outline, so there is no factor to read: the new geometry is the
 *   change, and it is committed as itself rather than as a ratio.
 */
export type StretchKind = 'size' | 'perAxis' | 'geometry';

export interface DescribeOptions {
    stretch?: StretchKind;
}

/** How much an axis grew, or null when it did not meaningfully change. */
function stretchFactor(before: number, after: number): number | null {
    if (!(before > EPSILON) || !(after > EPSILON)) return null;

    const factor = after / before;
    return Math.abs(factor - 1) > EPSILON ? factor : null;
}

/** How a given object type records a stretch. */
export function stretchKind(type: ObjectType): StretchKind {
    if (type === 'group') return 'perAxis';
    if (type === 'shape') return 'geometry';
    return 'size';
}

export function describeTransform(
    before: Partial<ObjectProps>,
    after: Partial<ObjectProps>,
    options: DescribeOptions = {},
): TransformOp[] {
    const ops: TransformOp[] = [];

    for (const key of ADDITIVE) {
        const from = before[key];
        const to = after[key];
        if (typeof from !== 'number' || typeof to !== 'number') continue;
        const delta = to - from;
        if (Math.abs(delta) > EPSILON) ops.push({ key, delta });
    }

    if (options.stretch === 'geometry') {
        // Nothing to measure: the outline moved, and that is committed whole.
        return ops;
    }

    if (options.stretch === 'perAxis') {
        // A group is stretched by its own factors, so the change is the ratio
        // between them. There is no width to compare instead — measuring one
        // would mean measuring everything the group contains, which is not what
        // the handle just changed.
        for (const key of ['scaleX', 'scaleY'] as const) {
            const from = before[key];
            const to = after[key];
            if (typeof from !== 'number' || typeof to !== 'number') continue;
            if (Math.abs(from) < EPSILON) continue;
            const factor = to / from;
            if (Math.abs(factor - 1) > EPSILON) ops.push({ key, factor });
        }
        return ops;
    }

    // Size is compared on what was rendered rather than on `width` alone: a
    // transform bakes the node's scale into concrete dimensions and resets it,
    // so the two properties trade places during a gesture and neither tells the
    // whole story by itself.
    const sizeBefore = effectiveSize(before);
    const sizeAfter = effectiveSize(after);

    const widthFactor = stretchFactor(sizeBefore.width, sizeAfter.width);
    const heightFactor = stretchFactor(sizeBefore.height, sizeAfter.height);

    if (widthFactor !== null) ops.push({ key: 'width', factor: widthFactor });
    if (heightFactor !== null) ops.push({ key: 'height', factor: heightFactor });

    // `size` is the single-number spelling of *both* axes, so only a gesture
    // that changed both by the same factor has a single number to say.
    //
    // A width drag used to scale it too. An object spawned from the toolbar
    // carries `size` and neither `width` nor `height`, so widening one wrote a
    // `size` that no longer described either axis — and the next vertical drag
    // measured its starting height through `props.height ?? props.size` and
    // read that wrong number, stretching from a height the object never had.
    if (widthFactor !== null && heightFactor !== null
        && Math.abs(widthFactor - heightFactor) <= EPSILON) {
        ops.push({ key: 'size', factor: widthFactor });
    }

    return ops;
}
