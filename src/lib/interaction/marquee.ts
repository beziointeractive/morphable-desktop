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
 * How far, in screen pixels, the pointer must travel before a press on empty
 * canvas becomes a marquee rather than a click that clears the selection.
 */
export const MARQUEE_START_THRESHOLD_PX = 3;

export interface Point2D {
    x: number;
    y: number;
}

export interface MarqueeRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** A candidate the marquee can pick, with the box it occupies on the canvas. */
export interface MarqueeCandidate {
    id: string;
    bounds: MarqueeRect;
}

/**
 * The rectangle spanned by two corners, with a positive width and height.
 *
 * A marquee is dragged in whichever direction the user chooses, so the raw
 * corners routinely describe a negative box. Every consumer downstream — the
 * overlay, the intersection test — assumes the normalised form.
 */
export function normalizeMarquee(start: Point2D, current: Point2D): MarqueeRect {
    return {
        x: Math.min(start.x, current.x),
        y: Math.min(start.y, current.y),
        width: Math.abs(current.x - start.x),
        height: Math.abs(current.y - start.y),
    };
}

/**
 * Whether two normalised rectangles overlap at all.
 *
 * Touching counts, matching how every layout tool's marquee behaves: dragging
 * across part of an object picks it up rather than requiring the whole thing to
 * be enclosed, which would make anything larger than the viewport unselectable.
 */
export function rectsIntersect(a: MarqueeRect, b: MarqueeRect): boolean {
    return !(
        b.x > a.x + a.width ||
        b.x + b.width < a.x ||
        b.y > a.y + a.height ||
        b.y + b.height < a.y
    );
}

/** Ids of every candidate the marquee touches, in the order supplied. */
export function selectMarqueeTargets(
    candidates: readonly MarqueeCandidate[],
    marquee: MarqueeRect,
): string[] {
    return candidates
        .filter(candidate => rectsIntersect(marquee, candidate.bounds))
        .map(candidate => candidate.id);
}

/**
 * Whether the pointer has travelled far enough to mean a marquee.
 *
 * Measured in screen pixels rather than canvas units so the gesture needs the
 * same hand movement at every zoom level; a few canvas units at 20x zoom is a
 * distance no one can avoid crossing while clicking.
 */
export function isMarqueeGesture(start: Point2D, current: Point2D, stageScale: number): boolean {
    const scale = Number.isFinite(stageScale) && stageScale > 0 ? stageScale : 1;
    const travelled = Math.hypot(current.x - start.x, current.y - start.y) * scale;
    return travelled >= MARQUEE_START_THRESHOLD_PX;
}
