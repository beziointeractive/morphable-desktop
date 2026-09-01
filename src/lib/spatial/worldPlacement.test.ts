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
import { composeWorldMatrix } from './groupTransform';
import { getShapePlacement, shapeLocalToStage, shapeStageToLocal } from '../shape/shapeTransform';
import { objectSpace } from './objectSpace';
import { decomposeSimilarity, worldPlacement } from './worldPlacement';

/**
 * A scene object carrying only what the placement maths reads.
 *
 * `groupId` goes inside `props` because that is where `resolveParentId` looks
 * for it — a fixture that puts it alongside `id` builds a scene with no
 * hierarchy at all, and every assertion then passes for the wrong reason.
 */
function obj(id: string, props: Partial<ObjectProps>, groupId?: string): SceneObject {
    return { id, type: 'shape', props: { ...props, groupId } } as unknown as SceneObject;
}

function group(id: string, props: Partial<ObjectProps>, groupId?: string): SceneObject {
    return { id, type: 'group', props: { ...props, groupId } } as unknown as SceneObject;
}

describe('decomposeSimilarity', () => {
    it('reads back the scale and rotation a group applies', () => {
        const world = composeWorldMatrix([
            { x: 0, y: 0, pivotX: 0, pivotY: 0, rotate: 30, scale: 2, scaleX: 2, scaleY: 2 },
        ]);

        const { scale, rotate } = decomposeSimilarity(world);
        expect(scale).toBeCloseTo(2, 10);
        expect(rotate).toBeCloseTo(30, 10);
    });

    it('multiplies through a chain rather than reading only the outermost', () => {
        const world = composeWorldMatrix([
            { x: 0, y: 0, pivotX: 0, pivotY: 0, rotate: 20, scale: 2, scaleX: 2, scaleY: 2 },
            { x: 0, y: 0, pivotX: 0, pivotY: 0, rotate: 25, scale: 3, scaleX: 3, scaleY: 3 },
        ]);

        const { scale, rotate } = decomposeSimilarity(world);
        expect(scale).toBeCloseTo(6, 10);
        expect(rotate).toBeCloseTo(45, 10);
    });

    it('takes the area-preserving factor for an unevenly scaled group', () => {
        // Not expressible as one number. The same compromise, for the same
        // reason, that `bakeGroupTransform` makes when it dissolves a group.
        const world = composeWorldMatrix([
            { x: 0, y: 0, pivotX: 0, pivotY: 0, rotate: 0, scaleX: 4, scaleY: 1 },
        ]);

        expect(decomposeSimilarity(world).scale).toBeCloseTo(2, 10);
    });

    it('reports a collapsed group as unscaled rather than as zero', () => {
        // Zero makes every inverse mapping NaN, which takes the overlay with it.
        const world = composeWorldMatrix([
            { x: 0, y: 0, pivotX: 0, pivotY: 0, scaleX: 0, scaleY: 0 },
        ]);

        expect(decomposeSimilarity(world).scale).toBe(1);
    });
});

describe('worldPlacement', () => {
    it('leaves a top-level object where it stores itself', () => {
        const objects = [obj('a', { x: 10, y: 20, scale: 2, rotate: 15 })];

        expect(worldPlacement(objects, 'a', objects[0].props))
            .toEqual({ x: 10, y: 20, scale: 2, rotate: 15 });
    });

    it('moves a member with the group that contains it', () => {
        // The failure this exists for: the member stores (10, 0) in the group's
        // frame, and the group has since been moved to (100, 50). Reading the
        // stored value as scene space draws it where it was before grouping.
        const objects = [
            group('g', { x: 100, y: 50, pivotX: 0, pivotY: 0, scale: 1, scaleX: 1, scaleY: 1 }),
            obj('a', { x: 10, y: 0, scale: 1, rotate: 0 }, 'g'),
        ];

        const placed = worldPlacement(objects, 'a', objects[1].props);
        expect(placed.x).toBeCloseTo(110, 10);
        expect(placed.y).toBeCloseTo(50, 10);
    });

    it('composes the group rotation and scale onto the object own', () => {
        const objects = [
            group('g', { x: 0, y: 0, pivotX: 0, pivotY: 0, rotate: 90, scale: 2, scaleX: 2, scaleY: 2 }),
            obj('a', { x: 10, y: 0, scale: 3, rotate: 10 }, 'g'),
        ];

        const placed = worldPlacement(objects, 'a', objects[1].props);
        expect(placed.scale).toBeCloseTo(6, 10);
        expect(placed.rotate).toBeCloseTo(100, 10);
        // (10, 0) rotated a quarter turn and doubled.
        expect(placed.x).toBeCloseTo(0, 10);
        expect(placed.y).toBeCloseTo(20, 10);
    });

    it('agrees with composing the matrices directly, for any point of the shape', () => {
        // The property that makes it safe to substitute for `getShapePlacement`
        // at a call site: mapping through the folded placement must land where
        // mapping through the group chain and then the object would.
        const objects = [
            group('g', { x: 30, y: -12, pivotX: 5, pivotY: 7, rotate: 35, scale: 1.5, scaleX: 1.5, scaleY: 1.5 }),
            obj('a', { x: 8, y: 4, scale: 0.75, rotate: -20 }, 'g'),
        ];
        const local = { x: 13, y: -21 };

        const viaFolded = shapeLocalToStage(worldPlacement(objects, 'a', objects[1].props), local);

        const world = composeWorldMatrix([objects[0].props]);
        const inParent = shapeLocalToStage(
            { x: 8, y: 4, scale: 0.75, rotate: -20 },
            local,
        );
        const viaChain = {
            x: world[0] * inParent.x + world[2] * inParent.y + world[4],
            y: world[1] * inParent.x + world[3] * inParent.y + world[5],
        };

        expect(viaFolded.x).toBeCloseTo(viaChain.x, 8);
        expect(viaFolded.y).toBeCloseTo(viaChain.y, 8);
    });
});

describe('the shape path editor composition', () => {
    /**
     * How `ShapePathEditor` maps a path point now: the shape's own placement
     * first, then the ancestor matrix. Two steps, because only the first is a
     * similarity — folding both into one `ShapePlacement` cannot express a
     * group scaled unevenly.
     */
    const compose = (objects: SceneObject[], id: string, props: Partial<ObjectProps>) => {
        const own = getShapePlacement(props);
        const space = objectSpace(objects, id);
        return {
            toScene: (p: { x: number; y: number }) => space.toScene(shapeLocalToStage(own, p)),
            toLocal: (p: { x: number; y: number }) => shapeStageToLocal(own, space.toLocal(p)),
        };
    };

    const unevenGroup = () => {
        const objects = [
            group('g', { x: 100, y: 100, pivotX: 100, pivotY: 100, scaleX: 1, scaleY: 4 }),
            obj('s', { x: 100, y: 200, scale: 1, rotate: 0 }, 'g'),
        ];
        return { objects, props: objects[1].props };
    };

    it('agrees with the real matrix for a group scaled unevenly', () => {
        // B-79: the single folded placement took the area-preserving factor —
        // 2 for this 1x/4x group — so the outline and every handle sat away
        // from the artwork, and a dragged anchor wrote geometry off by as much.
        const { objects, props } = unevenGroup();
        const local = { x: 50, y: 0 };

        const world = composeWorldMatrix([objects[0].props]);
        const inParent = shapeLocalToStage(getShapePlacement(props), local);
        const truth = {
            x: world[0] * inParent.x + world[2] * inParent.y + world[4],
            y: world[1] * inParent.x + world[3] * inParent.y + world[5],
        };

        const mapped = compose(objects, 's', props).toScene(local);
        expect(mapped.x).toBeCloseTo(truth.x, 9);
        expect(mapped.y).toBeCloseTo(truth.y, 9);
    });

    it('is exactly what the collapsed placement got wrong', () => {
        // The old answer, kept as the thing being fixed rather than described.
        const { objects, props } = unevenGroup();
        const local = { x: 50, y: 0 };

        const collapsed = shapeLocalToStage(worldPlacement(objects, 's', props), local);
        const exact = compose(objects, 's', props).toScene(local);

        expect(collapsed.x).not.toBeCloseTo(exact.x, 3);
    });

    it('round-trips a point back to itself, which is what a drag relies on', () => {
        // A dropped anchor is stored as `toLocal` of where it landed. If the
        // two maps are not inverses the point drifts on every drag.
        const { objects, props } = unevenGroup();
        const space = compose(objects, 's', props);

        for (const local of [{ x: 0, y: 0 }, { x: 37, y: -21 }, { x: -8, y: 64 }]) {
            const back = space.toLocal(space.toScene(local));
            expect(back.x).toBeCloseTo(local.x, 9);
            expect(back.y).toBeCloseTo(local.y, 9);
        }
    });

    it('round-trips under a rotated and unevenly scaled chain', () => {
        const objects = [
            group('outer', { x: 30, y: -12, pivotX: 5, pivotY: 7, rotate: 35, scaleX: 2, scaleY: 0.5 }),
            group('inner', { x: 4, y: 9, pivotX: 0, pivotY: 0, rotate: -10, scale: 1.5, scaleX: 1.5, scaleY: 1.5 }, 'outer'),
            obj('s', { x: 8, y: 4, scale: 0.75, rotate: -20 }, 'inner'),
        ];
        const space = compose(objects, 's', objects[2].props);
        const local = { x: 13, y: -21 };

        const back = space.toLocal(space.toScene(local));
        expect(back.x).toBeCloseTo(local.x, 8);
        expect(back.y).toBeCloseTo(local.y, 8);
    });
});
