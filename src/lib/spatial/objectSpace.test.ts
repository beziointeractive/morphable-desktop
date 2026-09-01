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
import { ancestorGroupProps, liveObjectSpace, objectSpace, placeDraggedMember } from './objectSpace';
import { getSceneSnapBounds } from '../interaction/snapping';
import type { ObjectProps, SceneObject } from '@/engine/Types';

const obj = (
    id: string,
    type: SceneObject['type'],
    props: Partial<ObjectProps>,
    parent?: string,
): SceneObject => ({
    id,
    type,
    props: { ...props, groupId: parent } as ObjectProps,
});

/** A group that has been moved 100 to the right since it was created. */
const moved = { x: 150, y: 80, pivotX: 50, pivotY: 80 };

describe('objectSpace', () => {
    it('leaves a loose object exactly where it stored itself', () => {
        const scene = [obj('a', 'box', { x: 30, y: 40 })];
        expect(objectSpace(scene, 'a').toScene({ x: 30, y: 40 })).toEqual({ x: 30, y: 40 });
    });

    it('draws a member where its group put it', () => {
        // The bug this exists for: without the group's transform the member is
        // drawn at 30, which is where it sat before the group was moved.
        const scene = [obj('g', 'group', moved), obj('a', 'box', { x: 30, y: 40 }, 'g')];
        expect(objectSpace(scene, 'a').toScene({ x: 30, y: 40 })).toEqual({ x: 130, y: 40 });
    });

    it('takes a point picked on the stage back to what the member stores', () => {
        const scene = [obj('g', 'group', moved), obj('a', 'box', { x: 30, y: 40 }, 'g')];
        expect(objectSpace(scene, 'a').toLocal({ x: 130, y: 40 })).toEqual({ x: 30, y: 40 });
    });

    it('turns a member with its group', () => {
        const scene = [
            obj('g', 'group', { x: 0, y: 0, pivotX: 0, pivotY: 0, rotate: 90 }),
            obj('a', 'box', { x: 10, y: 0 }, 'g'),
        ];
        const at = objectSpace(scene, 'a').toScene({ x: 10, y: 0 });
        expect(at.x).toBeCloseTo(0);
        expect(at.y).toBeCloseTo(10);
    });

    it('round-trips through a rotation and a scale', () => {
        const scene = [
            obj('g', 'group', { x: 40, y: 20, pivotX: 10, pivotY: 5, rotate: 33, scale: 2.5 }),
            obj('a', 'box', { x: 7, y: -3 }, 'g'),
        ];
        const space = objectSpace(scene, 'a');
        const back = space.toLocal(space.toScene({ x: 7, y: -3 }));
        expect(back.x).toBeCloseTo(7);
        expect(back.y).toBeCloseTo(-3);
    });

    it('composes a chain of groups from the outside in', () => {
        const scene = [
            obj('outer', 'group', { x: 100, y: 0, pivotX: 0, pivotY: 0 }),
            obj('inner', 'group', { x: 0, y: 10, pivotX: 0, pivotY: 0 }, 'outer'),
            obj('a', 'box', { x: 0, y: 0 }, 'inner'),
        ];
        expect(objectSpace(scene, 'a').toScene({ x: 0, y: 0 })).toEqual({ x: 100, y: 10 });
    });

    it('carries a displacement without the group\u2019s position', () => {
        // A drag is measured off the node, so it arrives as a distance in the
        // member's frame; adding the group's own translation would move the
        // path by the group's position on top of the drag.
        const scene = [obj('g', 'group', moved), obj('a', 'box', { x: 0, y: 0 }, 'g')];
        expect(objectSpace(scene, 'a').sceneDelta({ x: 5, y: 5 })).toEqual({ x: 5, y: 5 });
    });

    it('scales a displacement the way the group scales everything else', () => {
        const scene = [
            obj('g', 'group', { x: 0, y: 0, pivotX: 0, pivotY: 0, scale: 3 }),
            obj('a', 'box', { x: 0, y: 0 }, 'g'),
        ];
        expect(objectSpace(scene, 'a').sceneDelta({ x: 5, y: 5 })).toEqual({ x: 15, y: 15 });
    });

    it('turns a displacement without carrying the group position into it', () => {
        // Rotation alone is covered where the drag overlay reads this, and
        // translation alone is covered above — but only together do they tell
        // the right implementation from the plausible wrong one. Subtracting
        // the group's stored position instead of the mapped origin gives
        // {75,-45} here, so a drag overlay leaps by the group's own offset the
        // moment the group is both moved and turned.
        const scene = [
            obj('g', 'group', { x: 150, y: 80, pivotX: 50, pivotY: 80, rotate: 90 }),
            obj('a', 'box', { x: 0, y: 0 }, 'g'),
        ];

        const turned = objectSpace(scene, 'a').sceneDelta({ x: 5, y: 5 });

        expect(turned.x).toBeCloseTo(-5, 9);
        expect(turned.y).toBeCloseTo(5, 9);
    });

    it('leaves a point alone rather than returning NaN for a collapsed group', () => {
        const scene = [
            obj('g', 'group', { x: 0, y: 0, pivotX: 0, pivotY: 0, scale: 0 }),
            obj('a', 'box', { x: 4, y: 4 }, 'g'),
        ];
        expect(objectSpace(scene, 'a').toLocal({ x: 4, y: 4 })).toEqual({ x: 4, y: 4 });
    });

    it('reads the group as authored, not as the playhead has it', () => {
        // An overlay following the evaluated frame would slide about while the
        // timeline was scrubbed, which is the drift motion paths were fixed for.
        const group = obj('g', 'group', { x: 500, y: 0, pivotX: 0, pivotY: 0 });
        group.baseProps = { x: 0, y: 0, pivotX: 0, pivotY: 0 } as ObjectProps;
        const scene = [group, obj('a', 'box', { x: 30, y: 0 }, 'g')];
        expect(objectSpace(scene, 'a').toScene({ x: 30, y: 0 })).toEqual({ x: 30, y: 0 });
    });

    it('has no chain at all for an object outside every group', () => {
        expect(ancestorGroupProps([obj('a', 'box', {})], 'a')).toEqual([]);
    });
});

describe('liveObjectSpace', () => {
    /** A group drawn 400 to the right of where it was authored, mid-animation. */
    const animated = () => ([
        {
            id: 'g',
            type: 'group',
            props: { x: 400, y: 0, pivotX: 0, pivotY: 0, scale: 1, scaleX: 1, scaleY: 1 },
            baseProps: { x: 0, y: 0, pivotX: 0, pivotY: 0, scale: 1, scaleX: 1, scaleY: 1 },
        },
        { id: 'm', type: 'rect', props: { x: 10, y: 20, width: 40, height: 40, groupId: 'g' } },
    ] as unknown as SceneObject[]);

    it('places a member where it is drawn, which is what a gesture is aimed at', () => {
        expect(liveObjectSpace(animated(), 'm').toScene({ x: 10, y: 20 }))
            .toEqual({ x: 410, y: 20 });
    });

    it('agrees with the box a snap target is measured by', () => {
        // The defect this exists to close. The drag carried the cursor to scene
        // space through the *authored* chain while every box it was matched
        // against was placed by the *drawn* one, so a member of an animated
        // group was snapped against targets the whole animation offset away —
        // 400 units here — and the correction was written back through the
        // wrong inverse. A static group hid it: the two matrices are equal
        // until an animation parts them.
        const objects = animated();
        const drawn = liveObjectSpace(objects, 'm').toScene({ x: 10, y: 20 });
        const target = getSceneSnapBounds(objects, objects[1]);

        expect(drawn.x).toBeCloseTo(target.x, 9);
        expect(drawn.y).toBeCloseTo(target.y, 9);

        // And the authored frame — still right for an overlay drawn from the
        // document — is the one that disagrees.
        expect(objectSpace(objects, 'm').toScene({ x: 10, y: 20 }).x).toBeCloseTo(10, 9);
    });

    it('round-trips a point through a moved and unevenly scaled group', () => {
        const objects = [
            { id: 'g', type: 'group', props: { x: 300, y: 120, pivotX: 0, pivotY: 0, scaleX: 2, scaleY: 3 } },
            { id: 'm', type: 'rect', props: { x: 10, y: 20, width: 40, height: 40, groupId: 'g' } },
        ] as unknown as SceneObject[];

        const space = liveObjectSpace(objects, 'm');
        const back = space.toLocal(space.toScene({ x: 10, y: 20 }));

        expect(back.x).toBeCloseTo(10, 9);
        expect(back.y).toBeCloseTo(20, 9);
    });

    it('is the authored frame for an object with no group above it', () => {
        const objects = [{ id: 'a', type: 'rect', props: { x: 5, y: 6 } }] as unknown as SceneObject[];

        expect(liveObjectSpace(objects, 'a').toScene({ x: 5, y: 6 }))
            .toEqual(objectSpace(objects, 'a').toScene({ x: 5, y: 6 }));
    });
});

describe('placeDraggedMember', () => {
    /** A 2x group at the origin, one member inside it, one object outside. */
    const mixedSelection = () => ([
        { id: 'g', type: 'group', props: { x: 0, y: 0, pivotX: 0, pivotY: 0, scale: 2, scaleX: 2, scaleY: 2 } },
        { id: 'inside', type: 'rect', props: { x: 10, y: 10, width: 20, height: 20, groupId: 'g' } },
        { id: 'outside', type: 'rect', props: { x: 100, y: 100, width: 20, height: 20 } },
    ] as unknown as SceneObject[]);

    it('moves a member in another frame by the same distance on screen', () => {
        // Drag the top-level object 100 to the right. The member of the 2x
        // group has to move 50 in its own coordinates to travel the same 100
        // on screen. Adding the raw 100 to it moved it 200 — twice the pointer
        // — and it flew away from the object it was selected with.
        const objects = mixedSelection();

        expect(placeDraggedMember(objects, 'outside', 'inside', { x: 10, y: 10 }, { x: 100, y: 0 }))
            .toEqual({ x: 60, y: 10 });
    });

    it('moves the grabbed node by exactly what the pointer did', () => {
        const objects = mixedSelection();

        expect(placeDraggedMember(objects, 'outside', 'outside', { x: 100, y: 100 }, { x: 100, y: 0 }))
            .toEqual({ x: 200, y: 100 });
    });

    it('carries a delta out of a group as well as into one', () => {
        // The reverse: the member is grabbed, and the top-level object has to
        // travel the 2x distance on screen that the member did.
        const objects = mixedSelection();

        expect(placeDraggedMember(objects, 'inside', 'outside', { x: 100, y: 100 }, { x: 25, y: 0 }))
            .toEqual({ x: 150, y: 100 });
    });

    it('turns the delta into the member axes under a rotated group', () => {
        // A quarter turn: dragging right on screen moves a member of the group
        // along its own -y. Applying the raw delta sent it sideways.
        const objects = [
            { id: 'g', type: 'group', props: { x: 0, y: 0, pivotX: 0, pivotY: 0, rotate: 90, scale: 1, scaleX: 1, scaleY: 1 } },
            { id: 'inside', type: 'rect', props: { x: 0, y: 0, groupId: 'g' } },
            { id: 'outside', type: 'rect', props: { x: 0, y: 0 } },
        ] as unknown as SceneObject[];

        const placed = placeDraggedMember(objects, 'outside', 'inside', { x: 0, y: 0 }, { x: 100, y: 0 });

        expect(placed.x).toBeCloseTo(0, 9);
        expect(placed.y).toBeCloseTo(-100, 9);
    });

    it('adds a scene-space correction in the member own frame too', () => {
        // What a snap decides is a displacement on screen, and it has to reach
        // each member the same way the drag does.
        const objects = mixedSelection();

        expect(placeDraggedMember(
            objects, 'outside', 'inside', { x: 10, y: 10 }, { x: 100, y: 0 }, { x: -20, y: 0 },
        )).toEqual({ x: 50, y: 10 });
    });

    it('is the plain sum when everything shares one frame', () => {
        const objects = [
            { id: 'a', type: 'rect', props: { x: 0, y: 0 } },
            { id: 'b', type: 'rect', props: { x: 50, y: 50 } },
        ] as unknown as SceneObject[];

        expect(placeDraggedMember(objects, 'a', 'b', { x: 50, y: 50 }, { x: 7, y: -3 }))
            .toEqual({ x: 57, y: 47 });
    });
});
