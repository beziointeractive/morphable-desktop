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
import { describeTransform, stretchKind, transformStartSnapshot } from './describeTransform';

/**
 * Reading a gesture's intent out of the two frames it spanned.
 *
 * The point of describing a gesture as a change rather than a destination is
 * that a destination read off the canvas carries whatever an animation was
 * contributing at that instant. A difference does not — it cancels — and these
 * cases pin that property down.
 */
describe('describeTransform', () => {
    const frame = (props: Record<string, number>) => ({ x: 0, y: 0, width: 100, height: 100, ...props });

    it('reports nothing when nothing moved', () => {
        expect(describeTransform(frame({}), frame({}))).toEqual([]);
    });

    it('reports a move as a displacement', () => {
        const ops = describeTransform(frame({ x: 10 }), frame({ x: 40, y: 15 }));
        expect(ops).toContainEqual({ key: 'x', delta: 30 });
        expect(ops).toContainEqual({ key: 'y', delta: 15 });
    });

    it('reports a rotation as a difference of angles', () => {
        const ops = describeTransform(frame({ rotate: 20 }), frame({ rotate: 95 }));
        expect(ops).toContainEqual({ key: 'rotate', delta: 75 });
    });

    it('reports a resize as a ratio', () => {
        const ops = describeTransform(frame({ width: 100 }), frame({ width: 150 }));
        expect(ops.find(op => op.key === 'width')?.factor).toBeCloseTo(1.5, 9);
    });

    it('sees through a transform that banks scale into the width', () => {
        // The transformer resets a node's scale and folds it into concrete
        // dimensions, so `width` alone tells only half the story: here the
        // object rendered at 200 and ends at 300, which is a half again, not
        // the threefold that the width numbers alone suggest.
        const before = frame({ width: 100, scale: 2 });
        const after = frame({ width: 300, scale: 1 });

        expect(describeTransform(before, after).find(op => op.key === 'width')?.factor)
            .toBeCloseTo(1.5, 9);
    });

    it('measures a group by its own scale factors', () => {
        // A group has no width to compare — it keeps the stretch as a factor
        // instead — so without this a group could be resized and nothing would
        // be recorded, leaving the gesture out of the undo history entirely.
        const ops = describeTransform(
            { x: 0, y: 0, scaleX: 1, scaleY: 1 },
            { x: 0, y: 0, scaleX: 2, scaleY: 1.5 },
            { stretch: 'perAxis' },
        );

        expect(ops).toContainEqual({ key: 'scaleX', factor: 2 });
        expect(ops.find(op => op.key === 'scaleY')?.factor).toBeCloseTo(1.5, 9);
    });

    it('does not measure a group by a size it does not have', () => {
        const ops = describeTransform(
            { x: 0, y: 0, scaleX: 1, scaleY: 1 },
            { x: 0, y: 0, scaleX: 2, scaleY: 2 },
            { stretch: 'perAxis' },
        );

        expect(ops.find(op => op.key === 'width')).toBeUndefined();
        expect(ops.find(op => op.key === 'height')).toBeUndefined();
    });

    it('still measures an ordinary object by its size, not its scale', () => {
        // The two must not both fire: a scale banked into the width and then
        // counted again as a factor would square the change.
        const ops = describeTransform(frame({ width: 100, scale: 1 }), frame({ width: 200, scale: 1 }));
        expect(ops.find(op => op.key === 'scaleX')).toBeUndefined();
        expect(ops.find(op => op.key === 'width')?.factor).toBeCloseTo(2, 9);
    });

    it('reads no size change off a shape, whose outline carries it instead', () => {
        const ops = describeTransform(
            { x: 0, y: 0, width: 100, height: 100 },
            { x: 0, y: 0, width: 150, height: 150 },
            { stretch: 'geometry' },
        );

        expect(ops.find(op => op.key === 'width')).toBeUndefined();
        expect(ops.find(op => op.key === 'height')).toBeUndefined();
    });

    it('still reads a move off a shape', () => {
        const ops = describeTransform(
            { x: 0, y: 0, width: 100 },
            { x: 25, y: 0, width: 100 },
            { stretch: 'geometry' },
        );
        expect(ops).toContainEqual({ key: 'x', delta: 25 });
    });

    it('ignores a change too small to be anything but pointer noise', () => {
        expect(describeTransform(frame({ x: 0 }), frame({ x: 1e-9 }))).toEqual([]);
    });

    it('says nothing about a size it cannot take a ratio of', () => {
        // Dividing by a collapsed dimension would produce a non-finite factor
        // and a position that never recovers.
        const ops = describeTransform(frame({ width: 0 }), frame({ width: 100 }));
        expect(ops.find(op => op.key === 'width')).toBeUndefined();
    });
});

describe('stretchKind', () => {
    it('matches how each type actually records a stretch', () => {
        // A group keeps factors because it has no dimensions; a shape moves its
        // own outline; everything else banks the stretch into width and height.
        expect(stretchKind('group')).toBe('perAxis');
        expect(stretchKind('shape')).toBe('geometry');
        for (const type of ['box', 'circle', 'text', 'image', 'svg', 'video'] as const) {
            expect(stretchKind(type)).toBe('size');
        }
    });
});

describe('transformStartSnapshot', () => {
    it('names the properties a resize would resolve, so a restore can unset them', () => {
        // B-26: the restore is a patch, and a patch cannot take back a key it
        // does not mention. A box sized only by `size` gains a concrete `width`
        // the moment it is dragged, and `width` wins over `size` everywhere the
        // object is measured — so Escape left it the size it was dragged to.
        const snapshot = transformStartSnapshot({ x: 10, y: 20, size: 80 });

        expect('width' in snapshot).toBe(true);
        expect(snapshot.width).toBeUndefined();
        expect('paths' in snapshot).toBe(true);
        expect(snapshot.size).toBe(80);
    });

    it('leaves the values an object does carry alone', () => {
        const snapshot = transformStartSnapshot({ width: 120, height: 40, rotate: 15 });

        expect(snapshot).toMatchObject({ width: 120, height: 40, rotate: 15 });
    });

    it('restores as a patch to exactly what it started from', () => {
        // The property that makes it a valid restore: spreading the snapshot
        // over the changed frame has to reproduce the start, key for key.
        const start = { x: 5, y: 5, size: 60 };
        const afterResize = { x: 5, y: 5, size: 60, width: 90, height: 90 };

        const restored = { ...afterResize, ...transformStartSnapshot(start) };

        expect(restored.width).toBeUndefined();
        expect(restored.height).toBeUndefined();
        expect(restored.size).toBe(60);
    });
});

describe('the size op', () => {
    const stretch = { stretch: 'size' as const };
    const keys = (ops: ReturnType<typeof describeTransform>) => ops.map(o => o.key).sort();

    it('is not emitted by a width-only stretch', () => {
        // An object spawned from the toolbar carries `size` and neither
        // `width` nor `height`. Widening it used to scale `size` by the width
        // factor, so `size` no longer described either axis — and the next
        // vertical drag measured its starting height through
        // `props.height ?? props.size` and stretched from a height the object
        // had never had.
        const ops = describeTransform({ size: 100 }, { width: 200, height: 100 }, stretch);

        expect(keys(ops)).toEqual(['width']);
    });

    it('is not emitted by a height-only stretch either', () => {
        const ops = describeTransform({ size: 100 }, { width: 100, height: 200 }, stretch);

        expect(keys(ops)).toEqual(['height']);
    });

    it('is emitted when both axes changed by the same factor', () => {
        // Then there is a single number to say, which is what `size` is.
        const ops = describeTransform({ size: 100 }, { width: 200, height: 200 }, stretch);

        expect(keys(ops)).toEqual(['height', 'size', 'width']);
        expect(ops.find(o => o.key === 'size')?.factor).toBeCloseTo(2, 9);
    });

    it('is not emitted when the two axes changed by different factors', () => {
        const ops = describeTransform({ size: 100 }, { width: 200, height: 150 }, stretch);

        expect(keys(ops)).toEqual(['height', 'width']);
    });
});
