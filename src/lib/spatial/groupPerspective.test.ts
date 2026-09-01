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
import { groupTiltPivot, groupWarp, hasTiltedAncestor } from './groupPerspective';
import { applyHomography } from './perspective3d';

const obj = (id: string, type: SceneObject['type'], props: Partial<ObjectProps>): SceneObject =>
    ({ id, type, props: { x: 0, y: 0, ...props } as ObjectProps });

/** A group holding two boxes, whose content centre is (150, 100). */
const SCENE: SceneObject[] = [
    obj('g', 'group', { x: 150, y: 100, pivotX: 150, pivotY: 100 }),
    obj('a', 'box', { x: 100, y: 100, width: 100, height: 100, groupId: 'g' }),
    obj('b', 'box', { x: 200, y: 100, width: 100, height: 100, groupId: 'g' }),
];

const tilted = (over: Partial<ObjectProps> = {}) => SCENE.map(o =>
    o.id === 'g'
        ? { ...o, props: { ...o.props, perspectiveEnabled: true, rotateX: 40, ...over } }
        : o);

describe('groupTiltPivot', () => {
    it('is the centre of what the group holds', () => {
        // Two 100-wide boxes at x 100 and 200 span 50..250, centred on 150.
        expect(groupTiltPivot(SCENE, SCENE[0])).toEqual({ x: 150, y: 100 });
    });

    it('does not move when the group is dragged, rotated or resized', () => {
        // The vanishing point must not be re-aimed by an ordinary gesture. This
        // is why the pivot is measured from the members rather than read from
        // `pivotX`/`pivotY`, which `syncGroupToRuntime` rewrites on every one.
        const moved = SCENE.map(o => o.id === 'g'
            ? { ...o, props: { ...o.props, x: -900, y: 40, pivotX: -900, pivotY: 40, rotate: 33, scaleX: 2.5, scaleY: 0.4 } }
            : o);
        expect(groupTiltPivot(moved, moved[0])).toEqual({ x: 150, y: 100 });
    });

    it('is measured from resting props, so an animation cannot drag it', () => {
        // `props` is the evaluated frame; `baseProps` is what was authored. A
        // pivot taken from the frame would wander for the length of every
        // animation and take the perspective with it.
        const animating = SCENE.map(o => o.id === 'a'
            ? { ...o, baseProps: o.props, props: { ...o.props, x: -4000 } as ObjectProps }
            : o);
        expect(groupTiltPivot(animating, animating[0])).toEqual({ x: 150, y: 100 });
    });
});

describe('groupWarp', () => {
    it('is null for a group with no tilt', () => {
        expect(groupWarp(SCENE, SCENE[0])).toBeNull();
    });

    it('is null for anything that is not a group', () => {
        const box = { ...SCENE[1], props: { ...SCENE[1].props, perspectiveEnabled: true, rotateX: 40 } };
        expect(groupWarp(SCENE, box)).toBeNull();
    });

    it('turns about the content centre, holding it still', () => {
        const scene = tilted();
        const warp = groupWarp(scene, scene[0])!;
        expect(warp).not.toBeNull();
        const held = applyHomography(warp, { x: 150, y: 100 })!;
        expect(held.x).toBeCloseTo(150, 9);
        expect(held.y).toBeCloseTo(100, 9);
    });

    it('foreshortens: the far edge of the group comes out shorter', () => {
        const scene = tilted();
        const warp = groupWarp(scene, scene[0])!;
        // The group spans y 50..150 about a centre of 100. A positive rotateX
        // tips the top away, so the top edge must be drawn narrower.
        const topLeft = applyHomography(warp, { x: 50, y: 50 })!;
        const topRight = applyHomography(warp, { x: 250, y: 50 })!;
        const bottomLeft = applyHomography(warp, { x: 50, y: 150 })!;
        const bottomRight = applyHomography(warp, { x: 250, y: 150 })!;
        expect(topRight.x - topLeft.x).toBeLessThan(200);
        expect(bottomRight.x - bottomLeft.x).toBeGreaterThan(200);
    });
});

describe('hasTiltedAncestor', () => {
    it('is false when nothing above the object is tilted', () => {
        expect(hasTiltedAncestor(SCENE, 'a')).toBe(false);
    });

    it('is true for a member of a tilted group', () => {
        expect(hasTiltedAncestor(tilted(), 'a')).toBe(true);
    });

    it('ignores a tilt the object carries itself, which its own draw handles', () => {
        const own = SCENE.map(o => o.id === 'a'
            ? { ...o, props: { ...o.props, perspectiveEnabled: true, rotateX: 40 } as ObjectProps }
            : o);
        expect(hasTiltedAncestor(own, 'a')).toBe(false);
    });

    it('ignores a group whose 3D is switched off', () => {
        expect(hasTiltedAncestor(tilted({ perspectiveEnabled: false }), 'a')).toBe(false);
    });

    it('reaches through a nest of groups', () => {
        const nested: SceneObject[] = [
            obj('outer', 'group', { x: 0, y: 0, pivotX: 0, pivotY: 0, perspectiveEnabled: true, rotateY: 30 }),
            obj('inner', 'group', { x: 0, y: 0, pivotX: 0, pivotY: 0, groupId: 'outer' }),
            obj('leaf', 'box', { x: 10, y: 10, width: 20, height: 20, groupId: 'inner' }),
        ];
        expect(hasTiltedAncestor(nested, 'leaf')).toBe(true);
    });
});

describe('groupTiltPivot with an anchor', () => {
    const anchored = (anchor: string) => SCENE.map(o => o.id === 'g'
        ? { ...o, props: { ...o.props, perspectiveEnabled: true, rotateX: 40, anchor: anchor } as ObjectProps }
        : o);

    it('is the content centre when no anchor was chosen', () => {
        expect(groupTiltPivot(SCENE, SCENE[0])).toEqual({ x: 150, y: 100 });
    });

    it('is bit-exactly the content centre for a centre anchor', () => {
        // The expression is `pivotX + (boundsCorner - pivotX)`, and at centre the
        // corner is the centre — so this must be the very same number the
        // unanchored path produces, not merely near it.
        const scene = anchored('center');
        const pivot = groupTiltPivot(scene, scene[0]);
        expect(pivot.x).toBe(150);
        expect(pivot.y).toBe(100);
    });

    it('reaches the corners of what the group holds', () => {
        // Members span 50..250 across and 50..150 down.
        const at = (anchor: string) => {
            const scene = anchored(anchor);
            return groupTiltPivot(scene, scene[0]);
        };
        expect(at('top-left')).toEqual({ x: 50, y: 50 });
        expect(at('bottom-right')).toEqual({ x: 250, y: 150 });
        expect(at('bottom')).toEqual({ x: 150, y: 150 });
    });

    it('does not follow the stored pivot, which every gesture rewrites', () => {
        // The stored pivot cancels out of the expression. If it did not, a plain
        // resize would silently re-aim the vanishing point.
        const scene = anchored('top-left').map(o => o.id === 'g'
            ? { ...o, props: { ...o.props, x: -900, y: 40, pivotX: -900, pivotY: 40, rotate: 33, scaleX: 2.5 } as ObjectProps }
            : o);
        expect(groupTiltPivot(scene, scene[0])).toEqual({ x: 50, y: 50 });
    });

    it('holds the anchored corner still under the tilt', () => {
        const scene = anchored('bottom');
        const warp = groupWarp(scene, scene[0])!;
        const held = applyHomography(warp, { x: 150, y: 150 })!;
        expect(held.x).toBeCloseTo(150, 9);
        expect(held.y).toBeCloseTo(150, 9);
    });
});
