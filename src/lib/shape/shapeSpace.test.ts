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
import type { ObjectProps, SceneObject } from '@/engine/Types';
import { composeWorldMatrix } from '../spatial/groupTransform';
import { getShapePlacement, shapeLocalToStage } from './shapeTransform';
import { shapeSpace } from './shapeSpace';

function node(id: string, type: string, props: Partial<ObjectProps>, groupId?: string): SceneObject {
    return { id, type, props: { ...props, groupId } } as unknown as SceneObject;
}

/** A shape inside a group scaled 1x across and 4x down. */
function unevenlyScaled() {
    const objects = [
        node('g', 'group', { x: 100, y: 100, pivotX: 100, pivotY: 100, scaleX: 1, scaleY: 4 }),
        node('s', 'shape', { x: 100, y: 200, scale: 1, rotate: 0 }, 'g'),
    ];
    return { objects, props: objects[1].props };
}

describe('shapeSpace', () => {
    it('places a path point where Konva actually draws it', () => {
        // Against the matrix composition itself, which is what the renderer
        // does. A single folded `ShapePlacement` cannot match this for an
        // unevenly scaled group: it has one scale factor for two axes.
        const { objects, props } = unevenlyScaled();
        const local = { x: 50, y: 0 };

        const world = composeWorldMatrix([objects[0].props]);
        const inParent = shapeLocalToStage(getShapePlacement(props), local);
        const drawn = {
            x: world[0] * inParent.x + world[2] * inParent.y + world[4],
            y: world[1] * inParent.x + world[3] * inParent.y + world[5],
        };

        const mapped = shapeSpace(objects, 's', props).toScene(local);
        expect(mapped.x).toBeCloseTo(drawn.x, 9);
        expect(mapped.y).toBeCloseTo(drawn.y, 9);
    });

    it('round-trips, which is what a click and a drag both rely on', () => {
        // A dropped point is stored as `toLocal` of where it landed. If the two
        // directions are not inverses, what is committed is not what was shown.
        const { objects, props } = unevenlyScaled();
        const space = shapeSpace(objects, 's', props);

        for (const local of [{ x: 0, y: 0 }, { x: 37, y: -21 }, { x: -8, y: 64 }]) {
            const back = space.toLocal(space.toScene(local));
            expect(back.x).toBeCloseTo(local.x, 9);
            expect(back.y).toBeCloseTo(local.y, 9);
        }
    });

    it('round-trips through a rotated, unevenly scaled, nested chain', () => {
        const objects = [
            node('outer', 'group', { x: 30, y: -12, pivotX: 5, pivotY: 7, rotate: 35, scaleX: 2, scaleY: 0.5 }),
            node('inner', 'group', { x: 4, y: 9, pivotX: 0, pivotY: 0, rotate: -10, scale: 1.5, scaleX: 1.5, scaleY: 1.5 }, 'outer'),
            node('s', 'shape', { x: 8, y: 4, scale: 0.75, rotate: -20 }, 'inner'),
        ];
        const space = shapeSpace(objects, 's', objects[2].props);
        const local = { x: 13, y: -21 };

        const back = space.toLocal(space.toScene(local));
        expect(back.x).toBeCloseTo(local.x, 8);
        expect(back.y).toBeCloseTo(local.y, 8);
    });

    it('is the identity beyond the shape for an ungrouped object', () => {
        // The path that always worked, and must keep working.
        const objects = [node('s', 'shape', { x: 40, y: 60, scale: 2, rotate: 90 })];
        const space = shapeSpace(objects, 's', objects[0].props);

        const direct = shapeLocalToStage(getShapePlacement(objects[0].props), { x: 10, y: 0 });
        const mapped = space.toScene({ x: 10, y: 0 });

        expect(mapped.x).toBeCloseTo(direct.x, 10);
        expect(mapped.y).toBeCloseTo(direct.y, 10);
        expect(space.unitScale).toBeCloseTo(2, 10);
    });

    it('reports what one local unit measures, groups included', () => {
        const objects = [
            node('g', 'group', { x: 0, y: 0, pivotX: 0, pivotY: 0, scale: 3, scaleX: 3, scaleY: 3 }),
            node('s', 'shape', { x: 0, y: 0, scale: 2 }, 'g'),
        ];

        expect(shapeSpace(objects, 's', objects[1].props).unitScale).toBeCloseTo(6, 10);
    });
});
