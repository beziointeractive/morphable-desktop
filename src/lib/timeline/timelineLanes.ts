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
 * Which lane of its track each clip sits on.
 *
 * A lane used to be nothing but a side effect: two clips overlapped, so the
 * packer opened a second row to keep them apart, and moving one clear closed it
 * again. A lane the user drops something on has to survive that.
 *
 * So a stored lane is a preference, not a claim. Nothing is ever allowed to sit
 * on top of something else — two clips that intersect are separated whether or
 * not either was placed by hand, exactly as before. What a stored lane buys is
 * first refusal: the clip gets the lane it asked for whenever that lane is free
 * at the time it runs, and stays there when its neighbour moves away.
 *
 * Lives here rather than in the panel because it is the part worth testing:
 * the panel has no tests, and its neighbours `timelineRows` and `timelineSnap`
 * are already pure modules for the same reason.
 */

/** Height of one lane in pixels; `h-12` in the panel's own classes. */
export const LANE_HEIGHT = 48;

export interface LaneSpan {
    id: string;
    start: number;
    end: number;
    /** A lane the user placed it on, or undefined to be packed by timing. */
    lane?: number;
    /** A point adopts a lane rather than opening one — see the third pass. */
    point: boolean;
}

interface Interval {
    start: number;
    end: number;
}

/** Touching is not overlapping: two clips that abut share a lane, as before. */
function overlaps(a: Interval, b: Interval): boolean {
    return a.start < b.end && b.start < a.end;
}

/**
 * How far down a track a *stored* lane may reach.
 *
 * `laneCount` counts from the largest lane in use and the panel turns that into
 * one row of height each, so an unbounded stored lane is an unbounded track
 * row: a `lane: 40` — from a hand-edited file, or from a document dragged into
 * one a lane at a time — drew a two-thousand-pixel row holding one keyframe,
 * and nothing on load trimmed it.
 *
 * Sixteen because that is already far past any arrangement a person builds by
 * hand, and a bound has to be a number: tying it to the number of spans is the
 * tempting answer and the wrong one, because a lane deliberately placed above
 * an empty one is a thing this module supports on purpose.
 *
 * It bounds what is *asked for*, not what the packer decides. A track whose
 * clips genuinely all overlap still gets a lane each — the packer climbs until
 * it finds room, and that is not a stored preference to be second-guessed.
 */
export const MAX_STORED_LANE = 15;

/** A lane index that can be counted from, whatever was stored. */
function sanitiseLane(lane: number): number {
    if (!Number.isFinite(lane)) return 0;
    return Math.min(Math.max(0, Math.trunc(lane)), MAX_STORED_LANE);
}

/**
 * Where every span sits, keyed by id.
 *
 * Four passes. Placed bars go first, each taking the lane it asked for or the
 * next one down if something already there would overlap it; unplaced bars then
 * fill in around them, from the top; placed points take their lane outright,
 * having no width to contest; unplaced points last, adopting whichever bar they
 * fall inside.
 */
export function assignLanes(spans: readonly LaneSpan[]): Map<string, number> {
    const lanes = new Map<string, number>();
    const taken = new Map<number, Interval[]>();

    const claim = (lane: number, span: LaneSpan): void => {
        // A point has no width to defend, so it never blocks a bar from a lane.
        if (span.point) return;
        const held = taken.get(lane);
        if (held) held.push(span);
        else taken.set(lane, [span]);
    };

    const contested = (lane: number, span: LaneSpan): boolean =>
        (taken.get(lane) ?? []).some(held => overlaps(held, span));

    /** Places a bar at or below `from`, wherever nothing is in the way. */
    const settle = (span: LaneSpan, from: number): void => {
        let lane = from;
        while (contested(lane, span)) lane++;
        lanes.set(span.id, lane);
        claim(lane, span);
    };

    const byStart = (a: LaneSpan, b: LaneSpan) => a.start - b.start;
    const bars = spans.filter(span => !span.point).sort(byStart);

    // Placed bars first, so a lane someone chose is never taken by the packer.
    // In start order, so the earlier of two that want the same lane keeps it and
    // the one arriving on top of it is the one pushed down.
    for (const span of bars) {
        if (span.lane === undefined) continue;
        settle(span, sanitiseLane(span.lane));
    }

    for (const span of bars) {
        if (span.lane === undefined) settle(span, 0);
    }

    for (const span of spans) {
        if (span.point && span.lane !== undefined) lanes.set(span.id, sanitiseLane(span.lane));
    }

    for (const span of spans) {
        if (!span.point || lanes.has(span.id)) continue;

        // The first bar this point falls inside, ends included: a keyframe on a
        // clip's edge belongs to that clip. Nothing containing it means lane 0,
        // which is where a lone keyframe has always gone.
        const host = bars.find(bar => span.start >= bar.start && span.start <= bar.end);
        lanes.set(span.id, host ? lanes.get(host.id) ?? 0 : 0);
    }

    return lanes;
}

/**
 * Where a span asking for `wanted` would actually land.
 *
 * The preview and the drop have to agree, so they are made the same call rather
 * than two pieces of reasoning that happen to match. Before this, a clip was
 * drawn mid-drag at whichever lane the pointer was over, with nothing checked —
 * a state the packer never produces. On release it became *placed* at that
 * lane, won the placed-first pass, and pushed the clip already sitting there
 * down instead; whether it won or snapped back depended on whether that other
 * clip was placed too, which nothing on screen says.
 *
 * Storing what this returns rather than the raw pointer lane is also what makes
 * the result stable: settling on a lane that is already free is a no-op, so
 * re-packing after the drop reproduces exactly what was previewed.
 */
export function laneOnDrop(
    spans: readonly LaneSpan[],
    id: string,
    wanted: number,
): number {
    const asked = spans.map(span => (span.id === id ? { ...span, lane: wanted } : span));
    return assignLanes(asked).get(id) ?? sanitiseLane(wanted);
}

/**
 * How many lanes the track has to draw.
 *
 * Counted from the lowest lane in use, so an empty lane at the bottom is
 * reclaimed and one above a placed clip is not — the clip stays where it was
 * put rather than climbing when its neighbour moves away.
 */
export function laneCount(lanes: ReadonlyMap<string, number>): number {
    let lowest = 0;
    for (const lane of lanes.values()) lowest = Math.max(lowest, lane);
    return lowest + 1;
}

/**
 * The lane a clip has been carried to, never past `maxLane`.
 *
 * Measured as a move from the lane it started on rather than as wherever the
 * pointer happens to be. Read absolutely, a clip grabbed near the edge of its
 * lane changed rows on the first pixel of drift, so dragging one along the time
 * axis kept flicking it into its neighbour's lane and shuffling the track. It
 * takes half a lane of deliberate vertical movement to leave a row now.
 */
export function laneFromDrag(startLane: number, deltaY: number, maxLane: number): number {
    const lane = startLane + Math.round(deltaY / LANE_HEIGHT);
    return Math.max(0, Math.min(lane, Math.max(0, maxLane)));
}
