/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

/** Duration used when a caller supplies none. */
export const DEFAULT_ANIMATION_DURATION_MS = 1000;

export interface AnimationTiming {
    delay: number;
    duration: number;
}

/**
 * Forces an animation's placement on the timeline into the range the engine can
 * evaluate.
 *
 * A NaN duration poisons the arithmetic that decides when playback ends, so the
 * loop reads its own end time as NaN, compares false, and stops on the first
 * frame — the whole scene stops playing because one field was typed wrong. A
 * negative duration is milder but never completes, since progress clamps to
 * zero for the life of the timeline.
 */
export function sanitizeAnimationTiming(
    delay: number | undefined,
    duration: number | undefined,
): AnimationTiming {
    return {
        delay: Number.isFinite(delay) ? Math.max(0, delay as number) : 0,
        duration: Number.isFinite(duration)
            ? Math.max(0, duration as number)
            : DEFAULT_ANIMATION_DURATION_MS,
    };
}

/**
 * The markers that make an animation instantaneous, in whatever carries them.
 *
 * Open, because `to` is an arbitrary bag of animated properties and the two
 * named here are the only ones this module reads.
 */
export interface PointMarkers {
    display?: unknown;
    videoFreezeTime?: unknown;
    [key: string]: unknown;
}

/** The shape of a timeline item this module needs, and no more. */
export interface TimelineSpan {
    start: number;
    end: number;
    data?: { to?: PointMarkers } | null;
}

/**
 * Whether an item *already on the timeline* marks a moment rather than a span.
 *
 * About the span as drawn: a zero-width one is a keyframe whatever produced it.
 * That includes ones nobody authored as keyframes — a clamp truncating an
 * animation past the end of a shortened scene leaves `duration: 0` behind — and
 * that is the right answer here, because a span of no width has nothing to draw
 * either way.
 *
 * Lives here, rather than beside the code that draws it, because the renderer
 * and the lane assigner both need the answer. They used to decide it separately
 * and disagreed about zero-duration items, which were laid out as keyframes and
 * then drawn as a bar a fraction of a pixel wide.
 */
export function isPointSpan(item: TimelineSpan): boolean {
    return item.end - item.start === 0
        || item.data?.to?.display !== undefined
        || item.data?.to?.videoFreezeTime !== undefined;
}

/** The shape of an animation this module needs, and no more. */
export interface PointAnimation {
    type?: string;
    to?: PointMarkers | null;
}

/**
 * Whether an animation is instantaneous *by nature*, before any span exists.
 *
 * Separate from `isPointSpan` because the two answer different questions and
 * neither can stand in for the other. This one is asked where there is no span
 * yet — building the timeline item, labelling the card — and it must not read a
 * duration: a `videoFreeze` whose `videoFreezeTime` has been cleared back to
 * undefined is still a freeze and still a moment, and the panel seeds every new
 * animation with a duration of 1000 whatever its type, so a visibility toggle
 * created through the panel carries a thousand milliseconds it will never use.
 * That is the live disagreement: the timeline drew a diamond and the animation
 * list read "1.00s" for the same animation.
 *
 * `isPointSpan` cannot answer it — it would call that animation a span — and
 * this cannot answer `isPointSpan`'s question, because a truncated animation
 * has a zero-width span without being a keyframe.
 */
export function isPointAnimation(anim: PointAnimation): boolean {
    return anim.type === 'videoFreeze'
        || anim.to?.display !== undefined
        || anim.to?.videoFreezeTime !== undefined;
}
