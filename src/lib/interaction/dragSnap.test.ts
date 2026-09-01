/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { pointerPositionOf, snapDraggedBox, snapToGrid } from './dragSnap';
import { setSnapStageScale, type SnapBox } from './snapping';

const STAGE = { stageWidth: 1920, stageHeight: 1080 };

/** A box centred on (x, y). */
const box = (x: number, y: number, width = 100, height = 100): SnapBox => ({ x, y, width, height });

describe('snapDraggedBox', () => {
    beforeEach(() => setSnapStageScale(1));

    it('leaves a drag alone when there is nothing within reach', () => {
        const result = snapDraggedBox({
            origin: { x: 500, y: 400 },
            restOrigin: { x: 400, y: 400 },
            bounds: box(400, 400),
            ...STAGE,
            otherBoxes: [box(50, 50)],
        });

        expect(result.origin).toEqual({ x: 500, y: 400 });
        expect(result.guides).toHaveLength(0);
    });

    it('carries the box up to where the gesture has taken it', () => {
        // The document does not hear about a drag until it ends, so the box is
        // measured at the resting position. Snapping against it there would
        // offer the alignments the object had before the drag started.
        const result = snapDraggedBox({
            origin: { x: 803, y: 400 },
            restOrigin: { x: 400, y: 400 },
            bounds: box(400, 400),
            ...STAGE,
            // Reachable only once the box has been carried to x=803.
            otherBoxes: [box(800, 900)],
        });

        expect(result.origin.x).toBe(800);
    });

    it('applies the snap to the origin, which is not always the box centre', () => {
        // A group turns about its pivot, so its origin sits outside the box its
        // contents cover. The correction is a displacement of the box, and the
        // same displacement is what the node has to move by.
        const result = snapDraggedBox({
            // Pivot 300 to the left of the contents it covers.
            origin: { x: 503, y: 400 },
            restOrigin: { x: 100, y: 400 },
            bounds: box(400, 400),
            ...STAGE,
            otherBoxes: [box(800, 900)],
        });

        // Box wanted to move from 803 to 800; the origin moves by the same -3.
        expect(result.origin.x).toBe(500);
        expect(result.origin.y).toBe(400);
    });

    it('reports the guides the snap was taken on', () => {
        const result = snapDraggedBox({
            origin: { x: 802, y: 400 },
            restOrigin: { x: 400, y: 400 },
            bounds: box(400, 400),
            ...STAGE,
            otherBoxes: [box(800, 900)],
        });

        expect(result.guides.length).toBeGreaterThan(0);
    });

    it('snaps each axis on its own', () => {
        const result = snapDraggedBox({
            origin: { x: 802, y: 300 },
            restOrigin: { x: 400, y: 400 },
            bounds: box(400, 400),
            ...STAGE,
            // Aligned in x only; y is far away and must be left as dragged.
            otherBoxes: [box(800, 50)],
        });

        expect(result.origin.x).toBe(800);
        expect(result.origin.y).toBe(300);
    });
});

describe('snapToGrid', () => {
    it('rounds to the nearest multiple on each axis', () => {
        expect(snapToGrid({ x: 37, y: -12 }, 20)).toEqual({ x: 40, y: -20 });
        expect(snapToGrid({ x: 30, y: 0 }, 20)).toEqual({ x: 40, y: 0 });
    });

    it('leaves a point that is already on the grid alone', () => {
        expect(snapToGrid({ x: 80, y: 60 }, 20)).toEqual({ x: 80, y: 60 });
    });

    it('declines a grid size that describes no lattice', () => {
        // A size of nought divides by zero and a negative one mirrors the
        // lattice; both would put the object somewhere the grid is not drawn.
        for (const bad of [0, -20, NaN, Infinity]) {
            expect(snapToGrid({ x: 37, y: 12 }, bad)).toEqual({ x: 37, y: 12 });
        }
    });
});

describe('pointerPositionOf', () => {
    it('takes the node at face value before anything has been written', () => {
        expect(pointerPositionOf({ x: 40, y: 12 }, null)).toEqual({ x: 40, y: 12 });
    });

    it('recognises its own write and reports where the pointer had it', () => {
        // Konva skips `setAbsolutePosition` when the pointer-derived position
        // matches what it last intended, so a snap correction survives the frame
        // — and measuring the drag from it would fold the correction in and
        // apply it again.
        const write = { written: { x: 100, y: 100 }, pointer: { x: 97, y: 103 } };

        expect(pointerPositionOf({ x: 100, y: 100 }, write)).toEqual({ x: 97, y: 103 });
    });

    it('believes the node once the pointer has moved it again', () => {
        const write = { written: { x: 100, y: 100 }, pointer: { x: 97, y: 103 } };

        expect(pointerPositionOf({ x: 108, y: 100 }, write)).toEqual({ x: 108, y: 100 });
        expect(pointerPositionOf({ x: 100, y: 90 }, write)).toEqual({ x: 100, y: 90 });
    });

    it('does not drift when the same correction is applied frame after frame', () => {
        // The reported failure: hold the pointer still with a snap active and
        // every frame added the correction again, so the selection crept away
        // from the cursor and landed where it was never dropped.
        const start = { x: 0, y: 0 };
        let node = { x: 97, y: 0 };
        let write: { written: { x: number; y: number }; pointer: { x: number; y: number } } | null = null;

        for (let frame = 0; frame < 20; frame++) {
            const pointer = pointerPositionOf(node, write);
            const delta = { x: pointer.x - start.x, y: pointer.y - start.y };
            // A snap that pulls the selection three units on to a guide.
            const snapped = { x: start.x + delta.x + 3, y: start.y + delta.y };
            node = snapped;
            write = { written: snapped, pointer };
        }

        expect(node).toEqual({ x: 100, y: 0 });
    });
});
