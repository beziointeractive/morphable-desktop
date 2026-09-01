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
import { bakeGroupTransform } from '../spatial/groupTransform';
import {
    groupRebase,
    rebaseChangesAnything,
    rebasePoints,
    rebaseTarget,
} from './ungroupRebase';

/**
 * A group dragged 200 to the right.
 *
 * The pivot is what makes this a *move*: a group is created with its position
 * and its pivot at the same point, so it starts as the identity, and dragging
 * it changes the position while the pivot stays where the group was made. A
 * group whose pivot is left to default to its own x imposes nothing at all,
 * which is why one written that way is not a moved group.
 */
const MOVED = { x: 200, y: 0, pivotX: 0, pivotY: 0 };

describe('rebaseTarget', () => {
    it('moves a target by the frame the group was imposing', () => {
        // The failure this exists for: a box at group-local x=0 with a move to
        // x=400, in a group dragged 200 right, travels 200 to 600 on screen.
        // Ungrouped, its baseline was rebased to 200 and its target was left at
        // 400 — so the same move travelled 200 to 400. Half the distance, and
        // the end in the wrong place.
        const rebase = groupRebase(MOVED);

        expect(rebaseTarget(rebase, { x: 400 }).x).toBe(600);
    });

    it('says the same thing about a target as the bake says about a baseline', () => {
        // The two have to agree, or ungrouping moves the object relative to
        // where its animation is trying to take it.
        const group = { x: 120, y: -40, rotate: 30, scale: 1.5, opacity: 0.5 };
        const rebase = groupRebase(group);
        const child = { x: 60, y: 25, rotate: 10, scale: 2, opacity: 0.8 };

        const baked = bakeGroupTransform(group, child);
        const rebased = rebaseTarget(rebase, child);

        expect(rebased.x).toBeCloseTo(baked.x as number, 9);
        expect(rebased.y).toBeCloseTo(baked.y as number, 9);
        expect(rebased.rotate).toBeCloseTo(baked.rotate as number, 9);
        expect(rebased.scale).toBeCloseTo(baked.scale as number, 9);
        expect(rebased.opacity).toBeCloseTo(baked.opacity as number, 9);
    });

    it('turns a horizontal move into a diagonal one inside a rotated group', () => {
        // Why x and y travel together. A quarter turn sends the x axis onto the
        // y axis, so rebasing each axis on its own cannot express the result.
        const rebase = groupRebase({ rotate: 90 });

        const moved = rebaseTarget(rebase, { x: 100, y: 0 });

        expect(moved.x).toBeCloseTo(0, 9);
        expect(moved.y).toBeCloseTo(100, 9);
    });

    it('does not give a target an axis it deliberately left free', () => {
        // A target naming x alone must not acquire a y: that would pin an axis
        // the animation left to whatever else was driving it.
        const rebase = groupRebase(MOVED);

        expect('y' in rebaseTarget(rebase, { x: 400 })).toBe(false);
    });

    it('resolves the axis a target does not name, so a rotation has both', () => {
        // Rebasing x alone against an implicit y of zero would send it from an
        // origin the object was never at.
        const rebase = groupRebase({ rotate: 90 });

        const moved = rebaseTarget(rebase, { x: 100 }, { x: 0, y: 50 });

        expect(moved.x).toBeCloseTo(-50, 9);
        expect('y' in moved).toBe(false);
    });

    it('leaves everything the group does not impose', () => {
        const rebase = groupRebase({ x: 200, rotate: 45, scale: 2 });
        const target = { skewX: 12, skewY: -3, width: 80, height: 40, size: 100, cornerRadius: 6 };

        expect(rebaseTarget(rebase, target)).toEqual(target);
    });

    it('carries a key it has no rule for through untouched', () => {
        const rebase = groupRebase(MOVED);

        expect(rebaseTarget(rebase, { color: '#ff0000' } as Partial<typeof MOVED> & { color: string }))
            .toMatchObject({ color: '#ff0000' });
    });
});

describe('rebasePoints', () => {
    it('moves every point of a path', () => {
        // A curve drawn around a logo inside a moved group ran beside it after
        // ungrouping, because the points stayed where they were authored.
        const rebase = groupRebase(MOVED);

        expect(rebasePoints(rebase, [{ x: 0, y: 0 }, { x: 50, y: 25 }]))
            .toEqual([{ x: 200, y: 0 }, { x: 250, y: 25 }]);
    });

    it('maps a Bézier control polygon, which maps the curve exactly', () => {
        // An affine transform of the control points is an affine transform of
        // the curve, so four points are the whole answer.
        const rebase = groupRebase({ scale: 2 });
        const control = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 10 }, { x: 30, y: 10 }];

        expect(rebasePoints(rebase, control))
            .toEqual([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 40, y: 20 }, { x: 60, y: 20 }]);
    });
});

describe('rebaseChangesAnything', () => {
    it('says a group that was never moved imposes nothing', () => {
        // The common case, and saying so keeps every animation in an untouched
        // document byte-identical through a group and an ungroup.
        expect(rebaseChangesAnything(groupRebase({}))).toBe(false);
    });

    it('sees each kind of change', () => {
        const moves = [
            { x: 1, pivotX: 0 }, { y: 1, pivotY: 0 },
            { rotate: 5 }, { scale: 2 }, { opacity: 0.5 },
        ];
        for (const group of moves) {
            expect(rebaseChangesAnything(groupRebase(group))).toBe(true);
        }
    });
});
