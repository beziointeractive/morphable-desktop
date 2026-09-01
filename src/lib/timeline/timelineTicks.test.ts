/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { describe, it, expect } from 'vitest';
import { snapTimeToFrame } from './frameGrid';
import {
    LABEL_EDGE_BAND,
    MIN_LABEL_GAP_PX,
    MIN_TICK_GAP_PX,
    TICK_LADDER,
    labelDecimals,
    labelAnchor,
    tickScale,
} from './timelineTicks';

/** A typical panel width for a maximised window. */
const VIEWPORT = 1200;

describe('tickScale', () => {
    it('only ever picks an interval a reader can count in', () => {
        for (const totalMs of [1_000, 5_000, 10_000, 60_000, 300_000]) {
            for (const widthPx of [400, 1200, 6000, 60_000]) {
                expect(TICK_LADDER).toContain(tickScale(totalMs, widthPx).tickMs);
            }
        }
    });

    it('keeps ticks far enough apart to read as separate marks', () => {
        // The failure this exists for: 125ms ticks on a five-minute timeline at
        // the lowest zoom are well under a pixel apart and render as a solid
        // grey band.
        for (const totalMs of [5_000, 60_000, 300_000]) {
            for (const widthPx of [VIEWPORT * 0.5, VIEWPORT, VIEWPORT * 5]) {
                const { tickMs } = tickScale(totalMs, widthPx);
                const gapPx = (tickMs / totalMs) * widthPx;

                expect(gapPx).toBeGreaterThanOrEqual(MIN_TICK_GAP_PX);
            }
        }
    });

    it('keeps labels far enough apart to not collide', () => {
        for (const totalMs of [5_000, 60_000, 300_000]) {
            for (const widthPx of [VIEWPORT * 0.5, VIEWPORT, VIEWPORT * 5]) {
                const { labelMs } = tickScale(totalMs, widthPx);
                const gapPx = (labelMs / totalMs) * widthPx;

                expect(gapPx).toBeGreaterThanOrEqual(MIN_LABEL_GAP_PX);
            }
        }
    });

    it('always lands every label on a tick', () => {
        for (const totalMs of [3_333, 10_000, 47_000, 300_000]) {
            for (const widthPx of [300, 1200, 12_000]) {
                const { tickMs, labelMs } = tickScale(totalMs, widthPx);

                expect(labelMs % tickMs).toBe(0);
                expect(labelMs).toBeGreaterThanOrEqual(tickMs);
            }
        }
    });

    it('marks a short scene more finely than a long one at the same width', () => {
        // The other half of the failure: at the highest zoom on a five-second
        // scene the fixed ticks were a hundred pixels apart with nothing
        // labelled between the seconds.
        const short = tickScale(5_000, VIEWPORT * 5);
        const long = tickScale(300_000, VIEWPORT * 5);

        expect(short.tickMs).toBeLessThan(long.tickMs);
        expect(short.labelMs).toBeLessThan(long.labelMs);
    });

    it('keeps the cadence on the ladder however long the timeline', () => {
        // Reachable from a file that validates in full: isSaneDuration caps an
        // animation's delay and its duration separately and never their sum, so
        // the timeline can be two days long. The cadence must still be a rung a
        // reader can count in — the mounted count is the ruler's windowing
        // concern, not this function's.
        const twoDays = 2 * 24 * 60 * 60 * 1_000;

        for (const widthPx of [VIEWPORT * 0.5, VIEWPORT, VIEWPORT * 5, 1e7]) {
            expect(TICK_LADDER).toContain(tickScale(twoDays, widthPx).tickMs);
        }
    });

    it('keeps ticks finer than labels wherever a zoom lands', () => {
        // The failure this exists for: on a long timeline at deep zoom, a mark
        // budget computed across the whole scaled content used to coarsen the
        // tick cadence onto the label cadence — labelEvery of one, every mark
        // labelled, and no minor ticks between the seconds exactly where a
        // 500% zoom is asking for them. The cadence is free of any span-wide
        // budget now, so the reading grid survives at every zoom.
        const oneMinute = 60_000;
        const widthPx = 35_808; // a 1200px viewport at 500% zoom, less the label column

        for (const frameMs of [0, 1000 / 24, 1000 / 25, 1000 / 30, 1000 / 50, 1000 / 60]) {
            const { labelEvery, tickMs, labelMs } = tickScale(oneMinute, widthPx, frameMs);
            expect(labelEvery).toBeGreaterThan(1);
            expect(labelMs).toBeGreaterThan(tickMs);
        }
    });

    it('answers a ladder rung at every width for every duration tried', () => {
        for (const totalMs of [1_000, 300_000, 86_400_000, 172_800_000]) {
            for (const widthPx of [100, VIEWPORT, 1e6, 1e8]) {
                expect(TICK_LADDER).toContain(tickScale(totalMs, widthPx).tickMs);
            }
        }
    });

    it('counts both ends of the span', () => {
        const { tickMs, count } = tickScale(10_000, VIEWPORT);

        expect(count).toBe(Math.floor(10_000 / tickMs) + 1);
    });

    it('answers something drawable before the ruler has been measured', () => {
        // Width is zero on the first render, and a NaN or an Infinity here
        // becomes a division by zero in the caller's positioning.
        for (const scale of [tickScale(10_000, 0), tickScale(0, VIEWPORT), tickScale(-1, -1)]) {
            expect(Number.isFinite(scale.tickMs)).toBe(true);
            expect(Number.isFinite(scale.labelMs)).toBe(true);
            expect(scale.count).toBeGreaterThan(0);
        }
    });
});

describe('tickScale on frames', () => {
    /** The rate the ruler and the playhead most often disagreed at. */
    const FPS = 60;
    const FRAME_MS = 1000 / FPS;
    /** A ten-second scene at the highest zoom: two milliseconds to the pixel. */
    const MAX_ZOOM_WIDTH = 5_000;

    it('marks frames once one is wide enough to draw', () => {
        const { tickMs } = tickScale(10_000, MAX_ZOOM_WIDTH, FRAME_MS);

        expect(tickMs).toBeCloseTo(FRAME_MS, 9);
    });

    it('puts every tick where the playhead will actually stop', () => {
        // The failure this exists for: the ruler drew a mark every 20ms while
        // the playhead could only hold a multiple of 16.67ms, so at the highest
        // zoom the two agreed once every hundred milliseconds and were visibly
        // apart the rest of the time.
        for (const fps of [24, 25, 30, 60]) {
            const frameMs = 1000 / fps;
            const { tickMs, count } = tickScale(10_000, MAX_ZOOM_WIDTH, frameMs);

            for (let i = 0; i < count; i++) {
                const time = i * tickMs;
                expect(snapTimeToFrame(time, fps)).toBeCloseTo(time, 6);
            }
        }
    });

    it('leaves the ladder alone when a frame is too narrow to resolve', () => {
        // Zoomed out, a frame is a fraction of a pixel and the reader wants
        // round times, not sixtieths of a second.
        const zoomedOut = tickScale(300_000, 1_200, FRAME_MS);

        expect(TICK_LADDER).toContain(zoomedOut.tickMs);
    });

    it('is unchanged for a caller that names no rate', () => {
        const withoutRate = tickScale(10_000, MAX_ZOOM_WIDTH);

        expect(TICK_LADDER).toContain(withoutRate.tickMs);
    });

    it('still lands every label on a tick', () => {
        for (const fps of [24, 25, 30, 60]) {
            for (const widthPx of [2_000, 3_400, MAX_ZOOM_WIDTH]) {
                const { labelEvery, tickMs, labelMs } = tickScale(10_000, widthPx, 1000 / fps);

                expect(Number.isInteger(labelEvery)).toBe(true);
                expect(labelEvery).toBeGreaterThanOrEqual(1);
                expect(labelMs).toBeCloseTo(labelEvery * tickMs, 6);
            }
        }
    });

    it('widens the label cadence until it is a time worth printing', () => {
        // Five frames at 24fps is 208.33ms, and labels reading 0.21s, 0.42s,
        // 0.63s name no round moment and do not obviously step by anything.
        // Six is 250ms, which does.
        const { labelEvery, labelMs } = tickScale(10_000, 10_000 / 3, 1000 / 24);

        expect(labelEvery).toBe(6);
        expect(labelMs).toBe(250);
    });

    it('gives every label a printable number of decimals', () => {
        for (const fps of [24, 25, 30, 50, 60]) {
            for (const widthPx of [2_000, 3_400, MAX_ZOOM_WIDTH]) {
                const { labelMs, labelEvery, tickMs, count } = tickScale(10_000, widthPx, 1000 / fps);
                const decimals = labelDecimals(labelMs);

                // Consecutive labels must not print the same string, which is
                // the whole reason the cadence is widened to a round one.
                const printed = new Set<string>();
                for (let i = 0; i < count; i += labelEvery) {
                    printed.add((i * tickMs / 1000).toFixed(decimals));
                }
                expect(printed.size).toBe(Math.ceil(count / labelEvery));
            }
        }
    });

    it('keeps the frame cadence sane on a two-day timeline too', () => {
        for (const widthPx of [1e6, 1e8]) {
            const { tickMs } = tickScale(172_800_000, widthPx, FRAME_MS);
            // Either a rung a reader counts in, or the frame grid itself —
            // never anything in between.
            expect(tickMs === FRAME_MS || TICK_LADDER.includes(tickMs)).toBe(true);
        }
    });

    it('answers something drawable before the ruler has been measured', () => {
        const scale = tickScale(10_000, 0, FRAME_MS);

        expect(Number.isFinite(scale.tickMs)).toBe(true);
        expect(scale.labelEvery).toBeGreaterThan(0);
    });
});

describe('labelAnchor', () => {
    it('pins a label at either wall so it is not clipped', () => {
        expect(labelAnchor(0)).toBe('start');
        expect(labelAnchor(1)).toBe('end');
    });

    it('centres a label anywhere else', () => {
        expect(labelAnchor(0.5)).toBe('middle');
        expect(labelAnchor(LABEL_EDGE_BAND * 2)).toBe('middle');
    });

    it('pins one merely near a wall, which is what the old index test could not', () => {
        // Decided from the tick's index against a ceil-ed count while the
        // render discarded anything past the end, the last-tick case could only
        // fire when the duration was an exact multiple of the interval — so it
        // worked on a default ten-second scene and stopped the moment a clip
        // made the timeline an odd length.
        expect(labelAnchor(0.995)).toBe('end');
        expect(labelAnchor(0.005)).toBe('start');
    });
});

describe('labelDecimals', () => {
    it('asks for no decimals at a whole-second cadence', () => {
        for (const cadence of [1_000, 2_000, 5_000, 60_000, 3_600_000]) {
            expect(labelDecimals(cadence)).toBe(0);
        }
    });

    it('asks for one decimal at the tenths', () => {
        // 0.2s and 0.5s — the cadences the ruler was showing as a run of
        // identical whole seconds.
        expect(labelDecimals(100)).toBe(1);
        expect(labelDecimals(200)).toBe(1);
        expect(labelDecimals(500)).toBe(1);
    });

    it('asks for two at the hundredths', () => {
        expect(labelDecimals(10)).toBe(2);
        expect(labelDecimals(20)).toBe(2);
        expect(labelDecimals(50)).toBe(2);
    });

    it('never asks for decimals it cannot use', () => {
        expect(labelDecimals(0)).toBe(0);
        expect(labelDecimals(-100)).toBe(0);
    });

    it('gives every rung of the ladder a label that names it uniquely', () => {
        // The property that was broken: two consecutive labels must not print
        // the same string, or the ruler cannot be read.
        for (const rung of TICK_LADDER) {
            const decimals = labelDecimals(rung);
            const first = (0).toFixed(decimals);
            const second = (rung / 1000).toFixed(decimals);
            expect(second).not.toBe(first);
        }
    });
});

describe('the ladder reads as time', () => {
    it('is round in whatever unit it is read in', () => {
        // A tick every 125ms is countable arithmetic and unreadable as a label:
        // "0.125s" is not a number anyone scans a ruler for. Below a second the
        // rungs are the 1-2-5 decades; at a second and above they are whole
        // seconds, and past a minute whole minutes — which is the unit a reader
        // counts in by then.
        for (const rung of TICK_LADDER) {
            if (rung < 1_000) {
                const mantissa = rung / 10 ** Math.floor(Math.log10(rung));
                expect([1, 2, 5]).toContain(Number(mantissa.toFixed(6)));
            } else if (rung < 60_000) {
                expect(rung % 1_000).toBe(0);
            } else {
                expect(rung % 60_000).toBe(0);
            }
        }
    });

    it('is strictly increasing, so `rungAtLeast` returns the closest fit', () => {
        for (let i = 1; i < TICK_LADDER.length; i++) {
            expect(TICK_LADDER[i]).toBeGreaterThan(TICK_LADDER[i - 1]);
        }
    });
});
