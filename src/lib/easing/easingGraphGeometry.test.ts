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
import {
    BOX_MARGIN_X,
    easingGraphLayout,
    easingHandleToSvg,
    easingPointToSvg,
    HANDLE_MARGIN,
    MAX_BOX_SIZE,
    MIN_BOX_SIZE,
    pointerToEasingPoint,
    shouldCommitEasingDrag,
} from './easingGraphGeometry';
import { MAX_POINT_Y, MIN_POINT_Y, normalizeEasingPoints } from './easingPresets';

/** Every window height worth checking, including the one before it is known. */
const HEIGHTS = [0, 400, 600, 700, 768, 900, 1080, 1440, 2160];

describe('the band the editor accepts is the band it can draw (B-31)', () => {
    it.each(HEIGHTS)('holds at a window %ipx tall', (height) => {
        // Two separate equations — `boxY0` and `graphHeight`, both written in
        // terms of `HANDLE_MARGIN` — have to agree, and nothing checked that
        // they did. When they parted, the editor accepted values far wider than
        // the plot could draw: past the edge the handle pinned while the value
        // went on moving, and picking the handle up again jumped it by the
        // whole invisible excess.
        const layout = easingGraphLayout(height);

        expect(easingHandleToSvg(layout, 0.5, MAX_POINT_Y).y).toBeCloseTo(HANDLE_MARGIN, 6);
        expect(easingHandleToSvg(layout, 0.5, MIN_POINT_Y).y)
            .toBeCloseTo(layout.graphHeight - HANDLE_MARGIN, 6);
    });

    it.each(HEIGHTS)('takes a handle back to the value it was drawn from, at %ipx', (height) => {
        const layout = easingGraphLayout(height);

        for (const y of [MIN_POINT_Y, -0.55, 0, 0.5, 1, 1.55, MAX_POINT_Y]) {
            const drawn = easingHandleToSvg(layout, 0.5, y);
            expect(pointerToEasingPoint(layout, drawn.x, drawn.y).y).toBeCloseTo(y, 6);
        }
    });

    it('stops the value where it stops the handle', () => {
        // The assertion that would have caught B-31 at the time: drag as far as
        // you like past the edge and the value saturates at exactly the point
        // the handle does.
        const layout = easingGraphLayout(900);

        for (const overshoot of [-500, -5000, -50_000]) {
            const raw = pointerToEasingPoint(layout, 0, overshoot);
            expect(normalizeEasingPoints([0, raw.y, 0, 0])[1]).toBe(MAX_POINT_Y);
        }
        for (const overshoot of [5000, 50_000]) {
            const raw = pointerToEasingPoint(layout, 0, overshoot);
            expect(normalizeEasingPoints([0, raw.y, 0, 0])[1]).toBe(MIN_POINT_Y);
        }
    });

    it('clamps only the margin strips, not the plot', () => {
        // A `HANDLE_MARGIN` change that leaves dead pixels inside the plot, or
        // clamped pixels where the plot still is.
        const layout = easingGraphLayout(900);

        expect(pointerToEasingPoint(layout, 0, HANDLE_MARGIN).y).toBeCloseTo(MAX_POINT_Y, 6);
        expect(pointerToEasingPoint(layout, 0, 0).y).toBeGreaterThan(MAX_POINT_Y);
        expect(pointerToEasingPoint(layout, 0, layout.graphHeight).y).toBeLessThan(MIN_POINT_Y);
    });
});

describe('the horizontal axis', () => {
    it('runs from the left edge of the plot to the right', () => {
        const layout = easingGraphLayout(900);

        expect(pointerToEasingPoint(layout, layout.boxX0, 0).x).toBe(0);
        expect(pointerToEasingPoint(layout, layout.boxX0 + layout.boxSize, 0).x).toBe(1);
    });

    it('draws a handle where the pointer would have put it', () => {
        // `boxX0` losing its halving would draw the plot off-centre while the
        // pointer kept mapping against the centre, so grabbing a handle would
        // jump it by half the plot's width.
        const layout = easingGraphLayout(900);

        expect(easingHandleToSvg(layout, 0, 0).x).toBeCloseTo(layout.boxX0, 6);
        expect(easingHandleToSvg(layout, 1, 0).x).toBeCloseTo(layout.boxX0 + layout.boxSize, 6);
    });

    it.each(HEIGHTS)('sits the plot in the middle of the graph, at %ipx', (height) => {
        // The margin the width floor adds has to fall evenly either side. Drop
        // the halving and the plot is drawn hard against one edge while the
        // pointer goes on mapping against the middle, so grabbing a handle
        // jumps it by the whole of that margin.
        const layout = easingGraphLayout(height);
        const rightMargin = layout.graphWidth - (layout.boxX0 + layout.boxSize);

        expect(layout.boxX0).toBeCloseTo(rightMargin, 6);
    });

    it.each(HEIGHTS)('leaves room for a handle at x = 0, at %ipx', (height) => {
        // Below this the hit circle is drawn partly outside the frame, which
        // clips it — so the handle is visible and not clickable.
        expect(easingGraphLayout(height).boxX0).toBeGreaterThanOrEqual(HANDLE_MARGIN);
    });
});

describe('the layout itself', () => {
    it('is drawable before the window height is known', () => {
        // The first render has no height. Without the floor the plot comes out
        // at −102.5 and the graph is emitted with a negative height.
        const layout = easingGraphLayout(0);

        expect(layout.boxSize).toBe(MIN_BOX_SIZE);
        expect(layout.graphHeight).toBeGreaterThan(0);
        expect(layout.boxX0).toBeGreaterThanOrEqual(0);
    });

    it('stays within the size the plot is worth drawing at', () => {
        for (const height of HEIGHTS) {
            const { boxSize } = easingGraphLayout(height);
            expect(boxSize).toBeGreaterThanOrEqual(MIN_BOX_SIZE);
            expect(boxSize).toBeLessThanOrEqual(MAX_BOX_SIZE);
        }
    });

    it('spends the height it is given rather than leaving the panel short or tall', () => {
        // Wherever the plot is free to scale — neither floored nor capped — the
        // panel is the share of the window it claims. Deriving the plot from
        // the unit box instead of the whole band is what left "a small square
        // marooned in a wide panel" and its opposite.
        const height = 900;
        const layout = easingGraphLayout(height);
        expect(layout.boxSize).toBeGreaterThan(MIN_BOX_SIZE);
        expect(layout.boxSize).toBeLessThan(MAX_BOX_SIZE);

        const panelHeight = layout.graphHeight + 218;
        expect(panelHeight).toBeCloseTo(height * 0.86, 0);
    });

    it('widens the panel to hold the plot rather than cropping it', () => {
        const wide = easingGraphLayout(2160);

        expect(wide.graphWidth).toBeGreaterThanOrEqual(wide.boxSize + 2 * BOX_MARGIN_X);
    });
});

describe('whether letting go was an edit', () => {
    it('is not an edit when nothing moved', () => {
        // A click that grabs a handle and moves nothing used to write an undo
        // entry, so Ctrl+Z did nothing visible.
        expect(shouldCommitEasingDrag([0.25, 0.1, 0.25, 1], [0.25, 0.1, 0.25, 1])).toBe(false);
    });

    it('compares the numbers, not the arrays', () => {
        const grabbed = [0.25, 0.1, 0.25, 1];

        expect(shouldCommitEasingDrag(grabbed, [...grabbed])).toBe(false);
    });

    it('is an edit for the smallest change the editor can store', () => {
        // Values are rounded to three places, so this is one real step. A
        // tolerance here would silently drop it.
        expect(shouldCommitEasingDrag([0.25, 0.1, 0.25, 1], [0.25, 0.1, 0.25, 0.999])).toBe(true);
    });

    it('is not an edit when a handle was already at the edge and pushed further', () => {
        // Both clamps land on the same number, which is what the invariant
        // above guarantees — so pressing on a saturated handle and shoving
        // records nothing.
        const layout = easingGraphLayout(900);
        const saturated = normalizeEasingPoints(
            [0.5, pointerToEasingPoint(layout, 0, -500).y, 0.5, 0],
        );
        const shovedFurther = normalizeEasingPoints(
            [0.5, pointerToEasingPoint(layout, 0, -5000).y, 0.5, 0],
        );

        expect(shouldCommitEasingDrag(saturated, shovedFurther)).toBe(false);
    });
});

describe('drawing the curve, as against its handles', () => {
    it('draws a stored value where it actually is', () => {
        // A legacy curve can carry a value outside the band — the clipboard
        // passes one straight through and no load path normalises it. The curve
        // is drawn truthfully and clipped by the frame; only the grabbable
        // circle is pulled back to where it can be caught.
        const layout = easingGraphLayout(900);

        const drawn = easingPointToSvg(layout, 0.5, 3);
        const handle = easingHandleToSvg(layout, 0.5, 3);

        expect(drawn.y).toBeLessThan(0);
        expect(handle.y).toBeCloseTo(HANDLE_MARGIN, 6);
    });
});
