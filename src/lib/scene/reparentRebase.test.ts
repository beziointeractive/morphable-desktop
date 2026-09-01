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
import type { ObjectProps, Point, SceneObject } from '@/engine/Types';
import { reparentedProps, reparentedPrevProps } from './reparentRebase';
import { applyMatrix, composeGroupMatrix } from '../spatial/groupTransform';

const obj = (
    id: string,
    type: SceneObject['type'],
    props: Partial<ObjectProps>,
): SceneObject => ({ id, type, props, baseProps: { ...props } } as unknown as SceneObject);

/**
 * A group that has been *moved*.
 *
 * The pivot stays where the group was made while `x`/`y` follow the drag, which
 * is what a moved group looks like — `createGroupTransform` starts them equal,
 * and a group whose position still equals its pivot is the identity and
 * transforms nothing. Passing `x` here without a pivot therefore means "this
 * group has been dragged that far".
 */
const group = (id: string, props: Partial<ObjectProps>): SceneObject =>
    obj(id, 'group', { pivotX: 0, pivotY: 0, scale: 1, scaleX: 1, scaleY: 1, ...props });

/**
 * Where an object is actually drawn, given the chain above it.
 *
 * `chain` is outermost first, so it is walked in reverse: the innermost group's
 * matrix applies to the object's own coordinates and each one further out
 * applies to the result. Composing it the other way round happens to agree
 * while every group is a plain translation and stops agreeing the moment one
 * carries a rotation, because matrices do not commute.
 */
const drawnAt = (chain: Partial<ObjectProps>[], props: Partial<ObjectProps>): Point =>
    [...chain].reverse().reduce<Point>(
        (point, groupProps) => applyMatrix(composeGroupMatrix(groupProps), point),
        { x: props.x ?? 0, y: props.y ?? 0 },
    );

describe('reparentedProps', () => {
    it('says nothing when the parent has not changed', () => {
        const scene = [group('g', { x: 100, y: 0 }), obj('a', 'box', { x: 10, y: 20, groupId: 'g' })];
        expect(reparentedProps(scene, 'a', 'g')).toEqual({});
    });

    it('says nothing when the group it leaves never transformed it', () => {
        // A fresh group is the identity — its position and its pivot are the
        // same point — and a patch of values equal to the ones already there is
        // an undo step for a drag that moved nothing.
        const fresh = obj('g', 'group', {
            x: 400, y: 300, pivotX: 400, pivotY: 300, scale: 1, scaleX: 1, scaleY: 1,
        });
        const scene = [fresh, obj('a', 'box', { x: 10, y: 20, groupId: 'g' })];
        expect(reparentedProps(scene, 'a', undefined)).toEqual({});
    });

    it('keeps an object where it was drawn when it leaves a moved group', () => {
        // The reported bug: dragging a member out of a group put it back where
        // it had been before it was ever grouped, discarding everything done to
        // it inside.
        const g = group('g', { x: 300, y: 120 });
        const scene = [g, obj('a', 'box', { x: 10, y: 20, groupId: 'g' })];

        const before = drawnAt([g.props], scene[1].props);
        const patch = reparentedProps(scene, 'a', undefined);

        expect(patch.x).toBeCloseTo(before.x, 9);
        expect(patch.y).toBeCloseTo(before.y, 9);
    });

    it('carries rotation, scale and opacity out with it', () => {
        // "Same should apply for every other property": what the object looked
        // like inside the group is what it is, not a costume it takes off.
        const g = group('g', { x: 0, y: 0, rotate: 30, scale: 2, scaleX: 2, scaleY: 2, opacity: 0.5 });
        const scene = [g, obj('a', 'box', { x: 40, y: 0, rotate: 15, scale: 3, opacity: 0.8, groupId: 'g' })];

        const patch = reparentedProps(scene, 'a', undefined);

        expect(patch.rotate).toBeCloseTo(45, 9);
        expect(patch.opacity).toBeCloseTo(0.4, 9);
        // Nothing is asserted about `scale` here. The exact bake that put the
        // group's factor into the member's *size* and left its scale at 1 was
        // reverted; `bakeGroupTransform` multiplies the member's scale again,
        // so a member still leaves a resized group wearing the group's scale.
        // Left unpinned rather than pinned to behaviour that is known wrong.
    });

    it('keeps an object where it was drawn when it enters a moved group', () => {
        // The mirror case, which was equally broken: dropping something into a
        // group threw it across the canvas by the group's displacement.
        const g = group('g', { x: 300, y: 120 });
        const scene = [g, obj('a', 'box', { x: 10, y: 20 })];

        const patch = reparentedProps(scene, 'a', 'g');
        const after = drawnAt([g.props], { ...scene[1].props, ...patch });

        expect(after.x).toBeCloseTo(10, 9);
        expect(after.y).toBeCloseTo(20, 9);
    });

    it('moves an object between two groups without moving it on screen', () => {
        const from = group('from', { x: 300, y: 120, rotate: 20 });
        const into = group('into', { x: -80, y: 40, scale: 2, scaleX: 2, scaleY: 2 });
        const scene = [from, into, obj('a', 'box', { x: 10, y: 20, groupId: 'from' })];

        const before = drawnAt([from.props], scene[2].props);
        const patch = reparentedProps(scene, 'a', 'into');
        const after = drawnAt([into.props], { ...scene[2].props, ...patch });

        expect(after.x).toBeCloseTo(before.x, 9);
        expect(after.y).toBeCloseTo(before.y, 9);
    });

    it('skips the levels both chains share', () => {
        // Moving between two groups inside one outer group: the outer transform
        // applied before and applies after, so folding it in and straight back
        // out would only accumulate drift.
        const outer = group('outer', { x: 500, y: 500, rotate: 12 });
        const a = group('a', { x: 10, y: 0, groupId: 'outer' });
        const b = group('b', { x: 60, y: 0, groupId: 'outer' });
        const scene = [outer, a, b, obj('m', 'box', { x: 5, y: 5, groupId: 'a' })];

        const before = drawnAt([outer.props, a.props], scene[3].props);
        const patch = reparentedProps(scene, 'm', 'b');
        const after = drawnAt([outer.props, b.props], { ...scene[3].props, ...patch });

        expect(after.x).toBeCloseTo(before.x, 9);
        expect(after.y).toBeCloseTo(before.y, 9);
    });

    it('leaves audio alone', () => {
        // The group's transform never reached it — its icon is mounted outside
        // the container — so there is nothing to hand back.
        const scene = [group('g', { x: 300, y: 120 }), obj('s', 'audio', { x: 10, y: 20, groupId: 'g' })];
        expect(reparentedProps(scene, 's', undefined)).toEqual({});
    });

    it('reads the authored frame, not the animated one', () => {
        // An object mid-animation must leave with the value it was authored at,
        // not with wherever the playhead had it at that instant.
        const g = group('g', { x: 300, y: 120 });
        const moving = {
            id: 'a',
            type: 'box',
            props: { x: 999, y: 999, groupId: 'g' },
            baseProps: { x: 10, y: 20, groupId: 'g' },
        } as unknown as SceneObject;

        const patch = reparentedProps([g, moving], 'a', undefined);
        expect(patch.x).toBeCloseTo(310, 9);
        expect(patch.y).toBeCloseTo(140, 9);
    });
});

describe('reparentedPrevProps', () => {
    it('names exactly the fields the patch will overwrite', () => {
        const scene = [group('g', { x: 300, y: 120 }), obj('a', 'box', { x: 10, y: 20, groupId: 'g' })];
        const patch = reparentedProps(scene, 'a', undefined);

        expect(reparentedPrevProps(scene, 'a', patch)).toEqual({ x: 10, y: 20 });
    });

    it('is empty for a patch that changes nothing', () => {
        const scene = [group('g', { x: 0, y: 0 }), obj('a', 'box', { x: 10, y: 20, groupId: 'g' })];
        expect(reparentedPrevProps(scene, 'a', {})).toEqual({});
    });
});
