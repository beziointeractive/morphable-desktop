/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { createDefaultShape } from '../shape/shape';
import { snapBoxesFrom } from './snapping';
import { findXGapRects, getXGapCandidates, getYGapCandidates } from './snapping';
import { getSceneSnapBounds, getSnapBounds, getSnapThreshold, setSnapStageScale, snapEdge, type SnapBox } from './snapping';
import type { SceneObject } from '@/engine/Types';

const STAGE_W = 1920;
const STAGE_H = 1080;

/** A 100x100 box centred at (500, 400): left 450, right 550, top 350, bottom 450. */
const box: SnapBox = { x: 500, y: 400, width: 100, height: 100 };

describe('snapEdge', () => {
    it('leaves an edge alone when nothing is within the threshold', () => {
        const { value, guide } = snapEdge('x', 300, 0, 100, STAGE_W, STAGE_H, [box]);
        expect(value).toBe(300);
        expect(guide).toBeNull();
    });

    it('snaps a dragged edge to another object edge as soon as it is near', () => {
        // 5px short of the box's left edge — the dragged box itself is nowhere near
        // lining up, only the one edge under the cursor is.
        const { value, guide } = snapEdge('x', 445, 0, 100, STAGE_W, STAGE_H, [box]);
        expect(value).toBe(450);
        expect(guide?.points).toEqual([450, 0, 450, 450]);
    });

    it('snaps to an object centre line', () => {
        expect(snapEdge('x', 503, 0, 100, STAGE_W, STAGE_H, [box]).value).toBe(500);
    });

    it('snaps to canvas edges and the canvas centre', () => {
        expect(snapEdge('x', 4, 0, 100, STAGE_W, STAGE_H).value).toBe(0);
        expect(snapEdge('x', 1917, 0, 100, STAGE_W, STAGE_H).value).toBe(1920);
        expect(snapEdge('x', 963, 0, 100, STAGE_W, STAGE_H).value).toBe(960);
        expect(snapEdge('y', 543, 0, 100, STAGE_W, STAGE_H).value).toBe(540);
    });

    it('prefers the nearest candidate when several are in range', () => {
        const near: SnapBox = { x: 100, y: 400, width: 100, height: 100 };
        // Candidates at 50 (left) and 100 (centre); 96 is closer to 100.
        expect(snapEdge('x', 96, 0, 100, STAGE_W, STAGE_H, [near]).value).toBe(100);
    });

    it('stretches the guide across both the dragged box and its partner', () => {
        const { guide } = snapEdge('y', 352, 900, 1000, STAGE_W, STAGE_H, [box]);
        // Snapped to the box top (350); the line spans the box (450..550 on x) and
        // the dragged span (900..1000).
        expect(guide?.points).toEqual([450, 350, 1000, 350]);
    });

    it('snaps the y axis against box top, centre and bottom', () => {
        expect(snapEdge('y', 347, 0, 100, STAGE_W, STAGE_H, [box]).value).toBe(350);
        expect(snapEdge('y', 402, 0, 100, STAGE_W, STAGE_H, [box]).value).toBe(400);
        expect(snapEdge('y', 453, 0, 100, STAGE_W, STAGE_H, [box]).value).toBe(450);
    });
});

describe('snap threshold at different zoom levels', () => {
    // The scale is module state shared with the editor, so each case puts it back.
    afterEach(() => setSnapStageScale(1));

    it('is 8 scene units at 1:1', () => {
        expect(getSnapThreshold()).toBe(8);
    });

    it('widens in scene units as the view zooms out, keeping the screen reach constant', () => {
        setSnapStageScale(0.25);
        expect(getSnapThreshold()).toBe(32);
    });

    it('narrows in scene units as the view zooms in', () => {
        setSnapStageScale(4);
        expect(getSnapThreshold()).toBe(2);
    });

    it('ignores a nonsensical scale rather than disabling snapping', () => {
        setSnapStageScale(0);
        expect(getSnapThreshold()).toBe(8);
        setSnapStageScale(NaN);
        expect(getSnapThreshold()).toBe(8);
    });

    it('lets an edge 20 units away reach a guide when zoomed out, but not at 1:1', () => {
        // 20 scene units is 5 screen pixels at 0.25x and 20 at 1:1, so only the
        // zoomed-out case is within the cursor's reach.
        expect(snapEdge('x', 470, 0, 100, STAGE_W, STAGE_H, [box]).guide).toBeNull();

        setSnapStageScale(0.25);
        expect(snapEdge('x', 470, 0, 100, STAGE_W, STAGE_H, [box]).value).toBe(450);
    });

    it('stops an edge 5 units away from grabbing a guide when zoomed right in', () => {
        setSnapStageScale(4);
        expect(snapEdge('x', 455, 0, 100, STAGE_W, STAGE_H, [box]).guide).toBeNull();
    });
});

describe('getSnapBounds', () => {
    it('returns the object box unchanged when it is upright', () => {
        expect(getSnapBounds('box', { x: 100, y: 50, width: 200, height: 80 }))
            .toEqual({ x: 100, y: 50, width: 200, height: 80 });
    });

    it('falls back to size for the types that carry one', () => {
        expect(getSnapBounds('box', { size: 60 })).toMatchObject({ width: 60, height: 60 });
    });

    it('applies the object scale', () => {
        expect(getSnapBounds('box', { width: 100, height: 40, scale: 2 }))
            .toMatchObject({ width: 200, height: 80 });
    });

    it('swaps the extents of a quarter-turned object', () => {
        // Guides are axis-aligned, so a rotated object has to be matched by the
        // upright box that contains it — not by its unrotated dimensions.
        const bounds = getSnapBounds('box', { width: 200, height: 80, rotate: 90 });
        expect(bounds.width).toBeCloseTo(80, 6);
        expect(bounds.height).toBeCloseTo(200, 6);
    });

    it('grows both extents at forty-five degrees', () => {
        const bounds = getSnapBounds('box', { width: 100, height: 100, rotate: 45 });
        expect(bounds.width).toBeCloseTo(Math.SQRT2 * 100, 6);
        expect(bounds.height).toBeCloseTo(Math.SQRT2 * 100, 6);
    });

    it('is unchanged by a half turn', () => {
        const bounds = getSnapBounds('box', { width: 200, height: 80, rotate: 180 });
        expect(bounds.width).toBeCloseTo(200, 6);
        expect(bounds.height).toBeCloseTo(80, 6);
    });

    it('leaves the centre alone, since every snappable type is centre-origin', () => {
        const bounds = getSnapBounds('box', { x: 300, y: 200, width: 200, height: 80, rotate: 37 });
        expect(bounds.x).toBe(300);
        expect(bounds.y).toBe(200);
    });

    it('never reports a negative extent for a mirrored object', () => {
        const bounds = getSnapBounds('box', { width: -200, height: 80, scale: -1 });
        expect(bounds.width).toBeGreaterThan(0);
        expect(bounds.height).toBeGreaterThan(0);
    });
});

describe('getSceneSnapBounds', () => {
    it('offers a grouped member at the place it is drawn, not the place it stores', () => {
        // The whole of B-21: guides are matched in scene space, and a member
        // stores itself in its group's frame. Identical until the group moves,
        // which is why this went unseen.
        const objects = [
            { id: 'g', type: 'group', props: { x: 400, y: 300, pivotX: 0, pivotY: 0, scale: 1, scaleX: 1, scaleY: 1 } },
            { id: 'a', type: 'rect', props: { x: 10, y: 20, width: 100, height: 60, groupId: 'g' } },
        ] as unknown as SceneObject[];

        expect(getSceneSnapBounds(objects, objects[1]))
            .toMatchObject({ x: 410, y: 320, width: 100, height: 60 });
    });

    it('takes the extents from the group scale as well as the object own', () => {
        const objects = [
            { id: 'g', type: 'group', props: { x: 0, y: 0, pivotX: 0, pivotY: 0, scale: 3, scaleX: 3, scaleY: 3 } },
            { id: 'a', type: 'rect', props: { x: 0, y: 0, width: 100, height: 40, scale: 2, groupId: 'g' } },
        ] as unknown as SceneObject[];

        expect(getSceneSnapBounds(objects, objects[1]))
            .toMatchObject({ width: 600, height: 240 });
    });

    it('agrees with the stored-frame box for an object at the top level', () => {
        const objects = [
            { id: 'a', type: 'rect', props: { x: 50, y: 60, width: 80, height: 20, rotate: 37 } },
        ] as unknown as SceneObject[];

        const scene = getSceneSnapBounds(objects, objects[0]);
        const stored = getSnapBounds('box', objects[0].props);
        expect(scene.x).toBeCloseTo(stored.x, 10);
        expect(scene.y).toBeCloseTo(stored.y, 10);
        expect(scene.width).toBeCloseTo(stored.width, 10);
        expect(scene.height).toBeCloseTo(stored.height, 10);
    });
});

describe('getSceneSnapBounds under a non-uniform group', () => {
    it('measures each axis by what the group actually does to it', () => {
        // The regression a first attempt at B-21 introduced: collapsing the
        // group to one scale factor made the axis that had been exact wrong by
        // half the difference between the two — for this 1x/4x group, 50 scene
        // units on each side, five times the snap threshold. Mapping the four
        // corners is exact for any affine transform.
        const objects = [
            { id: 'g', type: 'group', props: { x: 100, y: 100, pivotX: 100, pivotY: 100, scaleX: 1, scaleY: 4 } },
            { id: 'm', type: 'rect', props: { x: 100, y: 200, width: 100, height: 100, scale: 1, groupId: 'g' } },
        ] as unknown as SceneObject[];

        const bounds = getSceneSnapBounds(objects, objects[1]);

        expect(bounds.width).toBeCloseTo(100, 10);
        expect(bounds.height).toBeCloseTo(400, 10);
        expect(bounds.x).toBeCloseTo(100, 10);
        expect(bounds.y).toBeCloseTo(500, 10);
    });

    it('follows a group that is being animated, not the one that was authored', () => {
        // A snap target is a thing on screen the user is aiming at. Reading the
        // authored transform offered a box where the group is not.
        const objects = [
            {
                id: 'g',
                type: 'group',
                props: { x: 400, y: 0, pivotX: 0, pivotY: 0, scale: 1, scaleX: 1, scaleY: 1 },
                baseProps: { x: 0, y: 0, pivotX: 0, pivotY: 0, scale: 1, scaleX: 1, scaleY: 1 },
            },
            { id: 'm', type: 'rect', props: { x: 10, y: 20, width: 40, height: 40, groupId: 'g' } },
        ] as unknown as SceneObject[];

        expect(getSceneSnapBounds(objects, objects[1]).x).toBeCloseTo(410, 10);
    });
});

describe('a shape, whose extents live in its path and not in its props', () => {
    // The default hexagon the toolbar spawns: 138 wide and 160 tall, centred on
    // the object's own origin.
    const hexagon = { pathPoints: createDefaultShape('hexagon', 0, 0, 80) };

    it('measures the path rather than answering with a default box', () => {
        // A shape carries no width until a transform handle writes one, so the
        // `|| 100` this used to spell out was not a fallback but a different
        // object — and snapping believed it. The red guide was painted 19 units
        // inside the hexagon's outline, two and a half times the snap radius,
        // so no amount of careful dragging could make the line meet the art.
        const bounds = getSnapBounds('shape', { x: 300, y: 300, ...hexagon });

        expect(bounds.width).toBe(138);
        expect(bounds.height).toBe(160);
    });

    it('still lets an explicit width win, since a handle wrote it', () => {
        const bounds = getSnapBounds('shape', { width: 400, height: 50, ...hexagon });

        expect(bounds.width).toBe(400);
        expect(bounds.height).toBe(50);
    });

    it('centres the box on the drawing, not on the object origin', () => {
        // `recenterShapeObject` declines whenever a move or morph animation
        // would be disturbed by it, and editing points moves the centre again —
        // so a shape's path need not straddle its own origin.
        const offset = { pathPoints: createDefaultShape('square', 1000, 0, 50) };

        const bounds = getSnapBounds('shape', { x: 300, y: 300, ...offset });

        expect(bounds.x).toBe(1300);
        expect(bounds.y).toBe(300);
    });

    it('scales the measured box with the object', () => {
        const bounds = getSnapBounds('shape', { scale: 2, ...hexagon });

        expect(bounds.width).toBe(276);
    });

    it('leaves every other type centred on its own position', () => {
        expect(getSnapBounds('box', { x: 300, y: 300, width: 200, height: 80 }))
            .toMatchObject({ x: 300, y: 300 });
    });
});

describe('equal-gap candidates', () => {
    const box = (x: number, y = 300, width = 100, height = 100): SnapBox => ({ x, y, width, height });

    it('does not measure a gap through a box that sits inside it', () => {
        // Every pair used to be enumerated, so A and C were measured as though
        // B were not between them. The object was then offered a position
        // computed from a gap that does not exist — in the worst case landing
        // it directly on top of B, with no guide drawn and nothing said.
        const a = box(50);
        const b = box(400);
        const c = box(550);

        const candidates = getXGapCandidates(300, 50, 50, [a, b, c]);

        // The boxes span 0..100, 350..450 and 500..600, so the only two real
        // gaps are 250 and 50. Nothing may claim the 400 between A and C, and
        // nothing may offer the 150 that would centre the dragged box in it —
        // which is a position squarely on top of B.
        const claimed = [...new Set(candidates.map(cand => cand.gapSize))].sort((p, q) => p - q);

        expect(claimed).toEqual([50, 75, 250]);
    });

    it('offers the midpoint between two neighbours', () => {
        const candidates = getXGapCandidates(300, 50, 50, [box(0), box(400)]);

        // 0..50 and 350..450, so a 100-wide box centred at 200 leaves 100 each side.
        expect(candidates).toContainEqual({ candidateX: 200, gapSize: 100 });
    });

    it('offers the outside positions that repeat an existing gap', () => {
        const candidates = getXGapCandidates(300, 50, 50, [box(0), box(400)]);
        const positions = candidates.map(cand => cand.candidateX);

        // The A-to-B gap is 300, so the box goes 300 beyond either end.
        expect(positions).toContain(450 + 300 + 50);
        expect(positions).toContain(-50 - 300 - 50);
    });

    it('draws the guide around the gap the snap was actually taken on', () => {
        // The finder used to measure against the dragged object's leftmost gap
        // whatever it was, so an object placed to make two gaps of 50 was
        // checked against an unrelated gap of 100 and drew nothing at all.
        const others = [box(50), box(400), box(550)];

        // D placed at 250 spans 200..300: D-to-B is 50 and B-to-C is 50, while
        // A-to-D is 100.
        const withTaken = findXGapRects(250, 300, 50, 50, others, 50);
        const withoutTaken = findXGapRects(250, 300, 50, 50, others);

        expect(withTaken.length).toBeGreaterThan(0);
        expect(withoutTaken).toEqual([]);
    });

    it('answers with nothing when there is only one box', () => {
        expect(getXGapCandidates(300, 50, 50, [box(0)])).toEqual([]);
        expect(getYGapCandidates(300, 50, 50, [box(0)])).toEqual([]);
    });

    it('works the same way down the other axis', () => {
        const candidates = getYGapCandidates(300, 50, 50, [
            box(300, 0), box(300, 400),
        ]);

        expect(candidates).toContainEqual({ candidateY: 200, gapSize: 100 });
    });
});

describe('which objects are offered as snap targets', () => {
    const object = (id: string, type: SceneObject['type'], props = {}): SceneObject =>
        ({ id, type, props: { x: 0, y: 0, width: 10, height: 10, ...props } } as SceneObject);

    it('offers an ordinary object', () => {
        expect(snapBoxesFrom([object('a', 'box')])).toHaveLength(1);
    });

    it('does not offer the object being dragged', () => {
        // It would snap to itself, which pins it where it started.
        expect(snapBoxesFrom([object('a', 'box'), object('b', 'box')], ['a'])).toHaveLength(1);
    });

    it('does not offer a group', () => {
        // A group has no geometry of its own, so its box falls back to a
        // default-sized rectangle at its pivot — and its own members would then
        // snap to an outline their parent invented.
        expect(snapBoxesFrom([object('g', 'group')])).toEqual([]);
    });

    it('does not offer an audio track', () => {
        // What the editor draws for one is a handle to select it by, and a
        // handle is not part of the picture.
        expect(snapBoxesFrom([object('snd', 'audio')])).toEqual([]);
    });

    it('does not offer what the eye has taken off the canvas', () => {
        expect(snapBoxesFrom([object('a', 'box', { visible: false })])).toEqual([]);
    });

    it('does not offer what the display switch has taken off', () => {
        expect(snapBoxesFrom([object('a', 'box', { display: false })])).toEqual([]);
    });

    it('places a member where its group draws it', () => {
        // Through the ancestor chain, not the member's stored position: guides
        // are matched in scene space, so a member of a moved group offered at
        // its group-local place would attract objects to nothing.
        const objects: SceneObject[] = [
            { id: 'g', type: 'group', props: { x: 500, y: 0, pivotX: 0, pivotY: 0 } } as SceneObject,
            { id: 'a', type: 'box', props: { x: 10, y: 0, width: 10, height: 10, groupId: 'g' } } as SceneObject,
        ];

        expect(snapBoxesFrom(objects)[0].x).toBe(510);
    });
});

describe('a group, which has no size of its own', () => {
    it('is measured by what it holds, not by a default box at its pivot', () => {
        // A group carries no width, height or size, so measuring it the way
        // everything else is measured fell through to the 100x100 fallback — a
        // rectangle unrelated to anything on screen. Harmless while groups were
        // only ever excluded from the target list; wrong the moment one had to
        // be measured as the thing being dragged.
        const objects = [
            { id: 'g', type: 'group', props: { x: 0, y: 0, pivotX: 0, pivotY: 0, scale: 1, scaleX: 1, scaleY: 1 } },
            { id: 'a', type: 'rect', props: { x: 0, y: 0, width: 100, height: 100, groupId: 'g' } },
            { id: 'b', type: 'rect', props: { x: 400, y: 200, width: 100, height: 100, groupId: 'g' } },
        ] as unknown as SceneObject[];

        expect(getSceneSnapBounds(objects, objects[0]))
            .toMatchObject({ x: 200, y: 100, width: 500, height: 300 });
    });

    it('follows the group transform, so a scaled group covers more', () => {
        const objects = [
            { id: 'g', type: 'group', props: { x: 0, y: 0, pivotX: 0, pivotY: 0, scale: 2, scaleX: 2, scaleY: 2 } },
            { id: 'a', type: 'rect', props: { x: 0, y: 0, width: 100, height: 100, groupId: 'g' } },
        ] as unknown as SceneObject[];

        expect(getSceneSnapBounds(objects, objects[0]))
            .toMatchObject({ width: 200, height: 200 });
    });

    it('reaches through a nested group without composing anything twice', () => {
        const objects = [
            { id: 'outer', type: 'group', props: { x: 100, y: 0, pivotX: 0, pivotY: 0, scale: 1, scaleX: 1, scaleY: 1 } },
            { id: 'inner', type: 'group', props: { x: 50, y: 0, pivotX: 0, pivotY: 0, scale: 1, scaleX: 1, scaleY: 1, groupId: 'outer' } },
            { id: 'leaf', type: 'rect', props: { x: 10, y: 0, width: 20, height: 20, groupId: 'inner' } },
        ] as unknown as SceneObject[];

        // 100 + 50 + 10, once each.
        expect(getSceneSnapBounds(objects, objects[0]))
            .toMatchObject({ x: 160, y: 0, width: 20, height: 20 });
    });

    it('ignores members that draw nothing', () => {
        // Audio has no geometry to align to, and an empty inner group has none
        // of its own either.
        const objects = [
            { id: 'g', type: 'group', props: { x: 0, y: 0, pivotX: 0, pivotY: 0, scale: 1, scaleX: 1, scaleY: 1 } },
            { id: 'a', type: 'rect', props: { x: 0, y: 0, width: 40, height: 40, groupId: 'g' } },
            { id: 's', type: 'audio', props: { x: 900, y: 900, groupId: 'g' } },
        ] as unknown as SceneObject[];

        expect(getSceneSnapBounds(objects, objects[0]))
            .toMatchObject({ x: 0, y: 0, width: 40, height: 40 });
    });

    it('falls back to the stored box for a group holding nothing drawable', () => {
        const objects = [
            { id: 'g', type: 'group', props: { x: 30, y: 40, pivotX: 0, pivotY: 0, scale: 1, scaleX: 1, scaleY: 1 } },
        ] as unknown as SceneObject[];

        // No contents to measure, so there is nothing better than the default.
        expect(getSceneSnapBounds(objects, objects[0])).toMatchObject({ x: 30, y: 40 });
    });
});
