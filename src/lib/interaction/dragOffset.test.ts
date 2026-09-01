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
import { isCarriedByDrag, sceneDragDelta, type DragOffset } from './dragOffset';
import type { SceneObject } from '@/engine/Types';

const box = (id: string, groupId?: string): SceneObject =>
    ({ id, type: 'box', props: { x: 0, y: 0, groupId } } as SceneObject);

const group = (id: string, props: Record<string, number>, groupId?: string): SceneObject =>
    ({ id, type: 'group', props: { ...props, groupId } } as SceneObject);

/** A group at the origin holding one box, plus a loose box beside it. */
const scene: SceneObject[] = [
    group('g', { x: 0, y: 0, pivotX: 0, pivotY: 0 }),
    box('inside', 'g'),
    box('loose'),
];

const drag = (over: Partial<DragOffset> = {}): DragOffset => ({
    nodeId: 'loose',
    movedIds: ['loose'],
    delta: { x: 400, y: 0 },
    ...over,
});

describe('isCarriedByDrag', () => {
    it('carries the object that was grabbed', () => {
        expect(isCarriedByDrag(scene, ['loose'], 'loose')).toBe(true);
    });

    it('does not carry an object the drag does not name', () => {
        expect(isCarriedByDrag(scene, ['loose'], 'inside')).toBe(false);
    });

    it('carries everything inside a dragged group', () => {
        // A group drag names only the group: moving its members as well would
        // move them twice, which is why the transform exists.
        expect(isCarriedByDrag(scene, ['g'], 'inside')).toBe(true);
    });

    it('carries a descendant several levels down', () => {
        const deep = [...scene, group('inner', { x: 0, y: 0 }, 'g'), box('leaf', 'inner')];

        expect(isCarriedByDrag(deep, ['g'], 'leaf')).toBe(true);
    });

    it('does not carry the group of an object being dragged out of it', () => {
        expect(isCarriedByDrag(scene, ['inside'], 'g')).toBe(false);
    });
});

describe('sceneDragDelta', () => {
    it('gives an uncarried object nothing', () => {
        // The failure this exists for: select a box with a motion path, then
        // press directly on an unrelated group and drag. The box stays put
        // while its path, its handles and its anchor all slide across the
        // canvas after the group, ending over empty space.
        expect(sceneDragDelta(scene, drag(), 'inside')).toEqual({ x: 0, y: 0 });
    });

    it('gives the grabbed object the distance it has travelled', () => {
        expect(sceneDragDelta(scene, drag(), 'loose')).toEqual({ x: 400, y: 0 });
    });

    it('gives nothing when no drag is in flight', () => {
        expect(sceneDragDelta(scene, null, 'loose')).toEqual({ x: 0, y: 0 });
    });

    it('gives nothing when there is no object to ask about', () => {
        expect(sceneDragDelta(scene, drag(), undefined)).toEqual({ x: 0, y: 0 });
    });

    it('carries a member by the group frame the drag was measured in', () => {
        // Not by the member's own frame. A dragged group's displacement is a
        // translation of the whole subtree, and a member sitting inside a
        // rotated group would otherwise have that displacement turned by an
        // angle nobody applied to it.
        const rotated = [
            group('g', { x: 0, y: 0, pivotX: 0, pivotY: 0, rotate: 90 }),
            box('inside', 'g'),
        ];

        const carried = sceneDragDelta(rotated, drag({ nodeId: 'g', movedIds: ['g'] }), 'inside');

        expect(carried.x).toBeCloseTo(400, 10);
        expect(carried.y).toBeCloseTo(0, 10);
    });

    it('lifts a member drag out of its group frame', () => {
        // The member's own delta is measured in the group's frame, so a member
        // dragged inside a rotated group has to be turned into scene space.
        const rotated = [
            group('g', { x: 0, y: 0, pivotX: 0, pivotY: 0, rotate: 90 }),
            box('inside', 'g'),
        ];

        const carried = sceneDragDelta(rotated, drag({ nodeId: 'inside', movedIds: ['inside'] }), 'inside');

        expect(carried.x).toBeCloseTo(0, 10);
        expect(carried.y).toBeCloseTo(400, 10);
    });
});
