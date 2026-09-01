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
import { getBoundsOfObjects, getGroupPivot, getObjectBounds, unionBounds } from './groupBounds';
import type { ObjectProps, SceneObject } from '@/engine/Types';

const obj = (
    id: string,
    type: SceneObject['type'],
    props: Partial<ObjectProps>,
    parent?: string,
): SceneObject => ({
    id,
    type,
    props: { x: 0, y: 0, ...props, groupId: parent } as ObjectProps,
    baseProps: { x: 0, y: 0, ...props, groupId: parent } as ObjectProps,
});

describe('getObjectBounds', () => {
    it('measures a centre-origin object outwards from its position', () => {
        expect(getObjectBounds(obj('a', 'box', { x: 100, y: 50, width: 40, height: 20 })))
            .toEqual({ minX: 80, minY: 40, maxX: 120, maxY: 60 });
    });

    it('takes scale into account', () => {
        expect(getObjectBounds(obj('a', 'box', { x: 0, y: 0, width: 40, height: 20, scale: 2 })))
            .toEqual({ minX: -40, minY: -20, maxX: 40, maxY: 20 });
    });

    it('measures a shape from its path, offset by its position', () => {
        // Shapes are the one type whose geometry hangs off a (0,0) origin
        // rather than off the object's centre.
        const shape = obj('s', 'shape', {
            x: 10,
            y: 20,
            pathPoints: [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 60 }],
        });
        expect(getObjectBounds(shape)).toEqual({ minX: 10, minY: 20, maxX: 40, maxY: 80 });
    });

    it('scales a shape the way it scales everything else', () => {
        // This branch measured the raw path while the branch beside it
        // multiplied by the scale, so a shape at 2x measured half the size it
        // is drawn — and the renderer, the snapper and `shapeTransform` all
        // agreed on the other answer. It is the extent a group hands
        // `anchorShift`, so a group holding a scaled shape anchored to an
        // outline nobody could see.
        const shape = obj('s', 'shape', {
            x: 0,
            y: 0,
            scale: 2,
            pathPoints: [{ x: 10, y: 20 }, { x: 110, y: 20 }, { x: 110, y: 80 }],
        });

        expect(getObjectBounds(shape)).toEqual({ minX: 20, minY: 40, maxX: 220, maxY: 160 });
    });

    it('measures a shape with no geometry as the placeholder box', () => {
        // `getCombinedShapeBounds` answers 100x100 hanging down-right of the
        // position for a shape with no points, which is deliberate and is what
        // `objectSize` produces too. Pinned because tidying it to a zero box
        // would silently move the pivot of every group holding an empty shape.
        const empty = obj('s', 'shape', { x: 10, y: 20 });

        expect(getObjectBounds(empty)).toEqual({ minX: 10, minY: 20, maxX: 110, maxY: 120 });
    });

    it('measures the authored position, not the animated one', () => {
        // Grouping while the playhead is parked mid-animation must not bake the
        // displaced position into the group's pivot forever.
        const moving: SceneObject = {
            id: 'a',
            type: 'box',
            props: { x: 900, y: 900, width: 10, height: 10 } as ObjectProps,
            baseProps: { x: 0, y: 0, width: 10, height: 10 } as ObjectProps,
        };
        expect(getObjectBounds(moving)).toEqual({ minX: -5, minY: -5, maxX: 5, maxY: 5 });
    });
});

describe('unionBounds', () => {
    it('spans every box', () => {
        expect(unionBounds([
            { minX: 0, minY: 0, maxX: 10, maxY: 10 },
            { minX: -5, minY: 4, maxX: 3, maxY: 40 },
        ])).toEqual({ minX: -5, minY: 0, maxX: 10, maxY: 40 });
    });

    it('returns a zero box for nothing, rather than an infinite one', () => {
        expect(unionBounds([])).toEqual({ minX: 0, minY: 0, maxX: 0, maxY: 0 });
    });
});

describe('getBoundsOfObjects', () => {
    const scene = [
        obj('g', 'group', { x: 0, y: 0 }),
        obj('a', 'box', { x: 0, y: 0, width: 20, height: 20 }, 'g'),
        obj('b', 'box', { x: 100, y: 0, width: 20, height: 20 }, 'g'),
        obj('loose', 'box', { x: -500, y: 0, width: 20, height: 20 }),
    ];

    it('follows a group down to what it contains', () => {
        expect(getBoundsOfObjects(scene, ['g']))
            .toEqual({ minX: -10, minY: -10, maxX: 110, maxY: 10 });
    });

    it('ignores objects that draw nothing', () => {
        // The group itself has no geometry; only its members contribute.
        expect(getBoundsOfObjects([obj('g', 'group', { x: 999, y: 999 })], ['g']))
            .toEqual({ minX: 0, minY: 0, maxX: 0, maxY: 0 });
    });

    it('excludes audio, which occupies no space on the canvas', () => {
        const withAudio = [...scene, obj('snd', 'audio', { x: 9000, y: 9000 })];
        expect(getBoundsOfObjects(withAudio, ['g', 'snd']))
            .toEqual({ minX: -10, minY: -10, maxX: 110, maxY: 10 });
    });
});

describe('getGroupPivot', () => {
    it('lands on the centre of the members it will hold', () => {
        const scene = [
            obj('a', 'box', { x: 0, y: 0, width: 20, height: 20 }),
            obj('b', 'box', { x: 100, y: 40, width: 20, height: 20 }),
        ];
        expect(getGroupPivot(scene, ['a', 'b'])).toEqual({ x: 50, y: 20 });
    });

    it('calculates the true visual center when grouping existing groups', () => {
        // Group A is moved to (100, 100) with child Box A at local (0,0) (size 40x40).
        // Group B is moved to (300, 300) with child Box B at local (0,0) (size 40x40).
        const scene = [
            obj('groupA', 'group', { x: 100, y: 100, pivotX: 0, pivotY: 0 }),
            obj('boxA', 'box', { x: 0, y: 0, width: 40, height: 40 }, 'groupA'),
            obj('groupB', 'group', { x: 300, y: 300, pivotX: 0, pivotY: 0 }),
            obj('boxB', 'box', { x: 0, y: 0, width: 40, height: 40 }, 'groupB'),
        ];
        // The bounds of boxA in scene space are (80..120, 80..120), center (100, 100).
        // The bounds of boxB in scene space are (280..320, 280..320), center (300, 300).
        // The parent group pivot should be (200, 200).
        const bounds = getBoundsOfObjects(scene, ['groupA', 'groupB']);
        expect(bounds).toEqual({ minX: 80, minY: 80, maxX: 320, maxY: 320 });
        expect(getGroupPivot(scene, ['groupA', 'groupB'])).toEqual({ x: 200, y: 200 });
    });

    it('sits at the origin for a selection with nothing measurable', () => {
        expect(getGroupPivot([], [])).toEqual({ x: 0, y: 0 });
    });
});
