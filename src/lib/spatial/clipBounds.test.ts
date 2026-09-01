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
import { clampClipEnd, clampClipStart, MIN_CLIP_MS, resolveClipEdge } from './clipBounds';

describe('clampClipStart', () => {
    it('stops an ordinary clip at the minimum length', () => {
        const span = { start: 1000, end: 5000 };
        expect(clampClipStart(span, 4950)).toBe(5000 - MIN_CLIP_MS);
        expect(clampClipStart(span, 2000)).toBe(2000);
    });

    it('leaves an already-short clip where the pointer put it', () => {
        // B-58: the bound used to be `end - 100` outright, so for this clip it
        // was 3950 whatever the pointer did — grabbing the left edge threw the
        // clip 50ms leftwards and stretched it, without the user dragging.
        const span = { start: 4000, end: 4050 };

        // The edge stays where it is rather than jumping to 3950, which is what
        // it used to do. Dragging right cannot shrink a clip that is already
        // under the floor — but it no longer moves the clip the user did not
        // drag, and it no longer stretches it.
        expect(clampClipStart(span, 4000)).toBe(4000);
        expect(clampClipStart(span, 4020)).toBe(4000);
        expect(clampClipStart(span, 3900)).toBe(3900);
    });

    it('does not snap a short clip near the origin to zero', () => {
        // The same fault, at the other end: `end - 100` was negative here, so
        // the clamp collapsed the clip onto the start of the timeline.
        const span = { start: 40, end: 90 };

        expect(clampClipStart(span, 60)).toBe(40);
        expect(clampClipStart(span, 40)).toBe(40);
        expect(clampClipStart(span, 10)).toBe(10);
    });

    it('never lets a clip start before the timeline does', () => {
        expect(clampClipStart({ start: 500, end: 5000 }, -200)).toBe(0);
    });
});

describe('clampClipEnd', () => {
    it('stops an ordinary clip at the minimum length', () => {
        const span = { start: 1000, end: 5000 };
        expect(clampClipEnd(span, 1050)).toBe(1000 + MIN_CLIP_MS);
        expect(clampClipEnd(span, 4000)).toBe(4000);
    });

    it('lets an already-short clip keep its own length', () => {
        const span = { start: 4000, end: 4050 };

        // Symmetric with the left edge: it can be lengthened freely and cannot
        // be shortened past what it already is.
        expect(clampClipEnd(span, 4050)).toBe(4050);
        expect(clampClipEnd(span, 4030)).toBe(4050);
        expect(clampClipEnd(span, 9000)).toBe(9000);
    });
});

describe('resolveClipEdge', () => {
    /** No snapping, so the clamp is the only thing acting on the position. */
    const noSnap = () => 0;

    it('moves a clip shorter than the floor by what the pointer moved', () => {
        // The panel had its own copy of this rule and bounded the dragged edge
        // a fixed 100ms from the other one, so a one-pixel touch on the left
        // handle of a 50ms clip threw it 50ms and doubled its length. A pointer
        // that moved one millisecond must move the edge one millisecond.
        expect(resolveClipEdge({ start: 4000, end: 4050 }, 'start', 3999, noSnap)).toBe(3999);
        expect(resolveClipEdge({ start: 4000, end: 4050 }, 'end', 4051, noSnap)).toBe(4051);
    });

    it('refuses to shorten a clip that is already under the floor', () => {
        // Inwards is the direction that has to be refused: the clip is already
        // shorter than the floor, so there is nothing left to give.
        expect(resolveClipEdge({ start: 4000, end: 4050 }, 'start', 4020, noSnap)).toBe(4000);
        expect(resolveClipEdge({ start: 4000, end: 4050 }, 'end', 4030, noSnap)).toBe(4050);
    });

    it('does not throw a short clip near the origin onto it', () => {
        expect(resolveClipEdge({ start: 40, end: 90 }, 'start', 39, noSnap)).toBe(39);
        expect(resolveClipEdge({ start: 40, end: 90 }, 'start', 45, noSnap)).toBe(40);
    });

    it('holds a normal clip to the floor', () => {
        expect(resolveClipEdge({ start: 1000, end: 3000 }, 'start', 2950, noSnap)).toBe(2900);
        expect(resolveClipEdge({ start: 1000, end: 3000 }, 'end', 1050, noSnap)).toBe(1100);
    });

    it('offers the snapper a position that is already legal', () => {
        // Offered the raw pointer position instead, the snapper latches onto
        // targets on the far side of a bound the edge can never reach.
        const seen: number[] = [];
        resolveClipEdge({ start: 1000, end: 3000 }, 'start', 9999, position => {
            seen.push(position);
            return 0;
        });

        expect(seen).toEqual([2900]);
    });

    it('re-clamps a snap that pulled the edge back out', () => {
        // The snapper latches onto a target, and a target may sit past the
        // bound the edge is allowed to reach.
        const latchForward = () => 200;

        expect(resolveClipEdge({ start: 1000, end: 3000 }, 'start', 2850, latchForward)).toBe(2900);
    });

    it('never lets an edge cross zero', () => {
        expect(resolveClipEdge({ start: 500, end: 2000 }, 'start', -900, noSnap)).toBe(0);
    });
});
