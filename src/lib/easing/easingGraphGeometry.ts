/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { MAX_POINT_Y, MIN_POINT_Y } from './easingPresets';

/**
 * What the panel's padding takes off before the graph gets any: `p-3` on the
 * panel's scrolling body and `p-1` on the frame around the graph, both sides of
 * each. The scrollbar is not in it — it runs in its own gutter over that `p-3`,
 * so the body's content box is the full panel width less this either way.
 */
const PANEL_INSET = 2 * 12 + 2 * 4;

/** Room for a handle centred exactly on the edge of the band. */
export const HANDLE_MARGIN = 14;

/** Units of progress the graph shows: the unit box plus a strip either side. */
const BAND_UNITS = MAX_POINT_Y - MIN_POINT_Y;

/**
 * Breathing room either side of the plot inside the graph.
 *
 * The one dimension that can be spent freely: the panel's height follows from
 * the plot's size alone, so widening this widens the panel and changes nothing
 * else.
 */
export const BOX_MARGIN_X = 40;

/**
 * How narrow the panel may get.
 *
 * The plot shrinks on a short window, and without a floor the panel shrank with
 * it until the value rows underneath were cramped. Below this the extra width
 * simply becomes margin around the plot.
 */
const MIN_PANEL_WIDTH = 272;

/** The header, the preview slider, the two value rows, and the panel padding. */
const PANEL_CHROME_HEIGHT = 218;

/** How much of the window the panel may take before it has to scroll. */
const VIEWPORT_SHARE = 0.86;

/** Big enough to be worth showing; small enough to fit a short window. */
export const MIN_BOX_SIZE = 100;

/** Past this the plot is larger than the curve needs and the panel is unwieldy. */
export const MAX_BOX_SIZE = 232;

/** Every size the widget is drawn at, for one window height. */
export interface EasingGraphLayout {
    readonly boxSize: number;
    readonly boxX0: number;
    readonly boxY0: number;
    readonly graphWidth: number;
    readonly graphHeight: number;
    readonly panelWidth: number;
}

/**
 * The whole widget, scaled to the window.
 *
 * The plot is square and the band above and below it is fixed by what the
 * editor may store, so height is always `BAND_UNITS x boxSize` plus margins —
 * roughly two and a half times the plot's width. That one relationship is what
 * every earlier attempt here fell foul of.
 *
 * So the plot is sized by the height available, and *the panel's width follows
 * from it* rather than being fixed. Fixing the width and deriving the height
 * made the panel too tall to fit; fixing the height and deriving the plot left
 * a small square marooned in a wide panel. Scaling both together is the only
 * arrangement with neither dead space nor a scrollbar.
 *
 * Here rather than in the component because two equations have to agree and
 * nothing checked that they did — see the note on `easingHandleToSvg`.
 */
export function easingGraphLayout(viewportHeight: number): EasingGraphLayout {
    const forHeight = (viewportHeight * VIEWPORT_SHARE - PANEL_CHROME_HEIGHT
        - 2 * HANDLE_MARGIN) / BAND_UNITS;
    // The floor is load-bearing on the very first render, where the height is
    // not known yet and this comes out negative.
    const boxSize = Math.round(Math.max(MIN_BOX_SIZE, Math.min(MAX_BOX_SIZE, forHeight)));
    const panelWidth = Math.max(MIN_PANEL_WIDTH, boxSize + 2 * BOX_MARGIN_X + PANEL_INSET);
    const graphWidth = panelWidth - PANEL_INSET;

    return {
        boxSize,
        // Centred, so the margin the floor above adds falls evenly either side.
        boxX0: (graphWidth - boxSize) / 2,
        // Far enough down that a handle at the top of the band clears the edge.
        boxY0: HANDLE_MARGIN + MAX_POINT_Y * boxSize,
        graphWidth,
        graphHeight: 2 * HANDLE_MARGIN + BAND_UNITS * boxSize,
        panelWidth,
    };
}

/**
 * Where a pointer inside the graph lands in the curve's own units.
 *
 * Unclamped on purpose: the caller normalises, and doing it here as well made a
 * third copy of the same band. What matters is that this divides by exactly the
 * number the drawing multiplies by — when the two drifted, the value went on
 * moving after the handle had stopped, and re-grabbing the handle jumped it by
 * everything that had accumulated out of sight.
 */
export function pointerToEasingPoint(
    layout: EasingGraphLayout,
    px: number,
    py: number,
): { x: number; y: number } {
    return {
        x: (px - layout.boxX0) / layout.boxSize,
        // Inverted: the band's zero is `boxY0`, and progress grows upwards.
        y: (layout.boxY0 - py) / layout.boxSize,
    };
}

/**
 * A control point in SVG user units, wherever it is.
 *
 * Never clamped, because this draws the curve: a stored value outside the band
 * is drawn where it actually is, off the top of the plot and clipped by the
 * frame, rather than tidied into a shape the document does not hold.
 */
export function easingPointToSvg(
    layout: EasingGraphLayout,
    x: number,
    y: number,
): { x: number; y: number } {
    return {
        x: layout.boxX0 + x * layout.boxSize,
        y: layout.boxY0 - y * layout.boxSize,
    };
}

/**
 * Where the grabbable circle goes: inside the band it can be dragged in.
 *
 * The invariant this exists for, and the one nothing checked. A handle is drawn
 * at the band's edge and a value is accepted up to the band's edge, and those
 * are two separate equations — `boxY0` and `graphHeight`, both written in terms
 * of `HANDLE_MARGIN`. They once disagreed: the editor accepted values far wider
 * than the plot could draw, so past the edge the handle pinned while the value
 * kept moving, and picking the handle up again jumped it by the whole invisible
 * excess. The equations still have to agree, and now something says so.
 */
export function easingHandleToSvg(
    layout: EasingGraphLayout,
    x: number,
    y: number,
): { x: number; y: number } {
    const held = Math.max(MIN_POINT_Y, Math.min(MAX_POINT_Y, y));
    return easingPointToSvg(layout, Math.max(0, Math.min(1, x)), held);
}

/**
 * Whether letting go here changed the curve at all.
 *
 * By value rather than by pointer travel: a handle dragged away and brought
 * back is not an edit, and neither is a click that grabbed a handle and moved
 * nothing. Both used to write an undo entry — and a handle already at the edge
 * of the band could be pushed for as long as you liked and record one for every
 * press.
 */
export function shouldCommitEasingDrag(
    grabbed: readonly number[],
    final: readonly number[],
): boolean {
    if (grabbed.length !== final.length) return true;
    return grabbed.some((value, index) => value !== final[index]);
}
