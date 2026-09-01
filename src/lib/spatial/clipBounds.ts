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
 * How short a timeline clip may be dragged, in milliseconds.
 *
 * A floor rather than a guarantee: clips shorter than this already exist —
 * group retiming scales durations down without consulting it — and a resize
 * must not treat one of those as an invitation to move it.
 */
export const MIN_CLIP_MS = 100;

export interface ClipSpan {
    start: number;
    end: number;
}

/**
 * The shortest this particular clip may become.
 *
 * `MIN_CLIP_MS` normally, but never longer than the clip already is. Expressing
 * the floor as "start at least 100ms before end" instead of "the clip is at
 * least 100ms long" is what made a short clip teleport: for one at 4000–4050
 * the bound came out as 3950 whatever the pointer did, so grabbing its left
 * edge threw it 50ms to the left and stretched it to the floor; for one at
 * 40–90 the bound was below zero and it snapped to the origin.
 */
function floorFor(span: ClipSpan): number {
    return Math.min(MIN_CLIP_MS, Math.max(0, span.end - span.start));
}

/** Where the left edge may be dropped, given where the right edge is. */
export function clampClipStart(span: ClipSpan, desiredStart: number): number {
    const latest = span.end - floorFor(span);
    return Math.max(0, Math.min(desiredStart, latest));
}

/** Where the right edge may be dropped, given where the left edge is. */
export function clampClipEnd(span: ClipSpan, desiredEnd: number): number {
    return Math.max(span.start + floorFor(span), desiredEnd);
}

/** Which edge of a clip a resize is acting on. */
export type ClipEdge = 'start' | 'end';

/**
 * Where an edge being dragged actually lands, snapping included.
 *
 * Here rather than in the panel because the panel had its own copy of the rule
 * and got it wrong in the way this module exists to prevent: it bounded the
 * dragged edge against a fixed `MIN_CLIP_MS` from the other one, so a clip
 * already shorter than the floor was thrown toward zero by a one-pixel touch.
 * The commit path called the clamp faithfully and could not save it — the
 * clamp only bounds a value from the direction it can, and by then the value
 * handed to it was already past.
 *
 * The clamp brackets the snap on both sides. The snapper is offered a position
 * that is already legal, so it latches onto the edge the user can actually
 * reach; and its answer is clamped again, because a latch can pull it back out.
 */
export function resolveClipEdge(
    span: ClipSpan,
    edge: ClipEdge,
    desired: number,
    snapAt: (position: number) => number,
): number {
    const clamp = edge === 'start' ? clampClipStart : clampClipEnd;
    const legal = clamp(span, desired);
    return clamp(span, legal + snapAt(legal));
}
