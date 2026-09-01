/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { MS_PER_SECOND } from '../core/constants';

/**
 * How densely the ruler marks time, for a span drawn across a given width.
 *
 * The ruler used to answer this with a constant: 125ms ticks whatever the zoom,
 * with `zoom` taken as a prop, listed as a dependency and never read. At the
 * lowest zoom on a five-minute timeline those ticks are well under a pixel
 * apart and render as a solid grey band; at the highest zoom on a five-second
 * scene they are a hundred pixels apart with nothing labelled between the
 * seconds. The cadence has to come from the pixels, which is what this does.
 */

/**
 * The intervals a ruler is allowed to use, in milliseconds.
 *
 * A ladder rather than a computed number, because a tick every 137ms is worse
 * than useless — the reader cannot count in it. Every rung divides cleanly into
 * the one above except where the change of unit makes that impossible, so a
 * label cadence can always be a whole multiple of the tick cadence.
 */
export const TICK_LADDER: readonly number[] = [
    // One, two, five and their decades — the cadence people can actually count
    // in. The old rungs included 125 and 250, which are eighths and quarters of
    // a second: fine as frame arithmetic, unreadable as a label, because
    // "0.125s" is not a number anyone scans a ruler for.
    10, 20, 50, 100, 200, 500,
    1_000, 2_000, 5_000, 10_000, 15_000, 30_000,
    60_000, 120_000, 300_000, 600_000, 1_800_000, 3_600_000,
];

/** Closest two ticks may sit before they stop reading as separate marks. */
export const MIN_TICK_GAP_PX = 8;

/** Closest two labels may sit. A time reads as about 24px plus air either side. */
export const MIN_LABEL_GAP_PX = 56;

export interface TickScale {
    /** Gap between ticks, in ms. A rung of {@link TICK_LADDER}, or one frame. */
    tickMs: number;
    /** Gap between labelled ticks. Always a whole multiple of `tickMs`. */
    labelMs: number;
    /**
     * How many ticks apart the labels are.
     *
     * The caller counts ticks rather than testing `time % labelMs === 0`, which
     * only works while both are whole milliseconds. A frame is 50/3 ms at
     * 60fps, so the twelfth tick lands on 200.00000000000003 and the modulo
     * test — the ruler's old one — labels nothing at all.
     */
    labelEvery: number;
    /**
     * How many ticks the whole span holds, both ends included.
     *
     * Deliberately unbounded: a long timeline at deep zoom holds thousands of
     * cadence steps, and the ruler that consumes this mounts only the ones its
     * viewport reveals. What bounds the drawn marks is the window's width in
     * pixels — every cadence here keeps a tick at least
     * {@link MIN_TICK_GAP_PX} apart — never the span's length in time.
     */
    count: number;
}

/** The first rung at least `minMs` wide, or the top rung if none is. */
function rungAtLeast(minMs: number): number {
    return TICK_LADDER.find(rung => rung >= minMs) ?? TICK_LADDER[TICK_LADDER.length - 1];
}

/** Slack for a division that ought to come out whole but is done in floats. */
const WHOLE_EPSILON = 1e-9;

/**
 * How many cadences past the minimum to try before accepting an awkward one.
 *
 * Bounded because a rate can exist for which no small multiple of a frame is a
 * round number of milliseconds; the loop has to give up rather than climb until
 * the labels are a minute apart.
 */
const LABEL_CADENCE_SEARCH = 8;

/**
 * Whether a cadence lands on a whole ten milliseconds.
 *
 * Which is all a label can say: {@link labelDecimals} stops at hundredths, so a
 * cadence finer than that prints two marks with the same number on them.
 */
function printsCleanly(ms: number): boolean {
    const tenths = ms / 10;
    return Math.abs(tenths - Math.round(tenths)) < WHOLE_EPSILON;
}

/** The smallest whole number of `unit`s that reaches `minMs`. */
function multiplesAtLeast(minMs: number, unit: number): number {
    return Math.max(1, Math.ceil(minMs / unit - WHOLE_EPSILON));
}

/**
 * The tick and label cadence for `totalMs` drawn across `widthPx`.
 *
 * `widthPx` is the ruler cell's width, derived from the same viewport, span and
 * zoom the CSS width is — the caller recomputes it in the commit that resizes
 * the tracks, so a zoom step never repaints a stale scale.
 *
 * This answers only how far apart marks sit. Which of them are mounted is the
 * ruler's own concern: it windows to its viewport, so the cost of a draw is
 * bounded by pixels on screen and this function is free to keep the cadence as
 * fine as the gaps allow however long the timeline is.
 */
export function tickScale(totalMs: number, widthPx: number, frameMs = 0): TickScale {
    if (!(totalMs > 0) || !(widthPx > 0)) {
        return { tickMs: TICK_LADDER[0], labelMs: MS_PER_SECOND, labelEvery: 1, count: 1 };
    }

    const msPerPx = totalMs / widthPx;
    const minTickMs = msPerPx * MIN_TICK_GAP_PX;

    // Once frames are far enough apart to draw one by one, they are what the
    // ruler marks, because they are the only positions there are: the playhead
    // is quantised to the frame grid and a clip drag snaps to whatever cadence
    // this returns. A ladder rung is a round number of milliseconds and a frame
    // is 50/3 of one at 60fps, so the two grids drift in and out of phase — at
    // the highest zoom the ruler was drawing marks every 20ms while the
    // playhead could only stop every 16.67ms, and it landed on a tick once
    // every hundred milliseconds and beside one the rest of the time.
    //
    // `minTickMs <= frameMs` is exactly "a frame is at least MIN_TICK_GAP_PX
    // wide", so the ruler falls back to the ladder at the zooms where a frame
    // is too narrow to resolve and the reader wants round times instead.
    const onFrames = frameMs > 0 && minTickMs <= frameMs;

    const tickMs = onFrames ? frameMs : rungAtLeast(minTickMs);
    const framed = onFrames;

    // The label cadence is chosen from the ladder and then raised to a whole
    // multiple of the tick cadence, so every label lands on a tick.
    const wanted = Math.max(tickMs, rungAtLeast(msPerPx * MIN_LABEL_GAP_PX));
    let labelEvery = multiplesAtLeast(wanted, tickMs);

    // On frames that multiple is rarely a round time — five frames at 24fps is
    // 208.33ms, and a ruler labelled 0.21s, 0.42s, 0.63s is unreadable. Widen
    // to the next multiple that does print cleanly; labels only ever get more
    // air this way, never less than MIN_LABEL_GAP_PX.
    if (framed) {
        for (let n = labelEvery; n < labelEvery + LABEL_CADENCE_SEARCH; n++) {
            if (printsCleanly(n * tickMs)) {
                labelEvery = n;
                break;
            }
        }
    }

    // Rounded when it is a whole ten milliseconds in all but float error, so
    // twelve 60fps frames ask for the one decimal of 200ms rather than the two
    // of 200.00000000000003.
    const spanMs = labelEvery * tickMs;
    const labelMs = printsCleanly(spanMs) ? Math.round(spanMs / 10) * 10 : spanMs;

    return { tickMs, labelMs, labelEvery, count: Math.floor(totalMs / tickMs) + 1 };
}

/** Where a label sits relative to its tick, so it is not clipped at either wall. */
export type LabelAnchor = 'start' | 'middle' | 'end';

/** How close to an end a label must sit before it is pinned rather than centred. */
export const LABEL_EDGE_BAND = 0.02;

/**
 * Which way a label at `fraction` along the ruler should be anchored.
 *
 * From where the tick actually sits, which is what the ruler's own comment says
 * it is doing. It was decided from the tick's *index* against a count computed
 * with `Math.ceil` while the render discarded anything past the end — so the
 * last-tick case could only fire when the duration was an exact multiple of the
 * tick interval, and being an exact multiple of a second on top of that. It did
 * fire on a default ten-second scene and stopped the moment a clip extended the
 * timeline to an odd length, which is the worst way for a guard to behave.
 */
export function labelAnchor(fraction: number): LabelAnchor {
    if (fraction <= LABEL_EDGE_BAND) return 'start';
    if (fraction >= 1 - LABEL_EDGE_BAND) return 'end';
    return 'middle';
}

/**
 * How many decimals a label needs to say which tick it is.
 *
 * The ruler used to round every label to a whole second, so a cadence finer
 * than a second printed the same number several times over — a screenful of
 * "0s 0s 1s 1s 1s 1s 2s" with no way to tell one mark from the next. The
 * precision has to come from the cadence: at 500ms a label needs one decimal,
 * at 20ms it needs two, and at a second or more it needs none.
 *
 * Capped, because the ladder's finest rung is 10ms and nothing below a
 * hundredth of a second is worth the width it costs.
 */
export function labelDecimals(labelMs: number): number {
    if (!(labelMs > 0) || labelMs % MS_PER_SECOND === 0) return 0;
    return labelMs % 100 === 0 ? 1 : 2;
}
