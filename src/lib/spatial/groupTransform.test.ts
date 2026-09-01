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
import {
    applyMatrix,
    bakeGroupTransform,
    bakeGroupIntoGroup,
    bakedChildProps,
    composeGroupMatrix,
    composeWorldMatrix,
    createGroupTransform,
    IDENTITY_MATRIX,
    invertMatrix,
    isIdentityGroupTransform,
    isIdentityMatrix,
    isWholeTurn,
    multiplyMatrix,
    renormalisePivot,
    toGroupSpace,
    type Matrix2D,
} from './groupTransform';

const pivot = { x: 300, y: 200 };

const closeTo = (actual: { x: number; y: number }, expected: { x: number; y: number }) => {
    expect(actual.x).toBeCloseTo(expected.x, 9);
    expect(actual.y).toBeCloseTo(expected.y, 9);
};

describe('composeGroupMatrix — the identity guarantee', () => {
    it('is exactly the identity for a freshly created group', () => {
        // toEqual, not toBeCloseTo: introducing a group into an existing scene
        // must not move a single pixel, and "almost identity" would accumulate
        // across nesting levels.
        expect(composeGroupMatrix(createGroupTransform(pivot))).toEqual(IDENTITY_MATRIX);
    });

    it('is exactly the identity at a pivot with an awkward fractional centre', () => {
        expect(composeGroupMatrix(createGroupTransform({ x: 933.7, y: -41.13 })))
            .toEqual(IDENTITY_MATRIX);
    });

    it('reports a fresh group as untransformed', () => {
        expect(isIdentityGroupTransform(createGroupTransform(pivot))).toBe(true);
    });

    it('stops reporting it once anything is applied', () => {
        const base = createGroupTransform(pivot);
        expect(isIdentityGroupTransform({ ...base, rotate: 1 })).toBe(false);
        expect(isIdentityGroupTransform({ ...base, scaleX: 2 })).toBe(false);
        expect(isIdentityGroupTransform({ ...base, opacity: 0.5 })).toBe(false);
        expect(isIdentityGroupTransform({ ...base, x: base.x! + 10 })).toBe(false);
    });
});

describe('composeGroupMatrix — motion', () => {
    it('holds the pivot still under rotation', () => {
        const m = composeGroupMatrix({ ...createGroupTransform(pivot), rotate: 90 });
        closeTo(applyMatrix(m, pivot), pivot);
    });

    it('swings a member a quarter turn about the shared centre', () => {
        // The whole point of a parent transform: a member to the right of the
        // pivot ends up below it, rather than spinning where it stands.
        const m = composeGroupMatrix({ ...createGroupTransform(pivot), rotate: 90 });
        closeTo(applyMatrix(m, { x: pivot.x + 100, y: pivot.y }), { x: pivot.x, y: pivot.y + 100 });
    });

    it('translates every point equally regardless of pivot', () => {
        const m = composeGroupMatrix({ ...createGroupTransform(pivot), x: pivot.x + 40, y: pivot.y - 15 });
        closeTo(applyMatrix(m, { x: 0, y: 0 }), { x: 40, y: -15 });
        closeTo(applyMatrix(m, pivot), { x: pivot.x + 40, y: pivot.y - 15 });
    });

    it('scales about the pivot, leaving it fixed', () => {
        const m = composeGroupMatrix({ ...createGroupTransform(pivot), scale: 2, scaleX: 2, scaleY: 2 });
        closeTo(applyMatrix(m, pivot), pivot);
        closeTo(applyMatrix(m, { x: pivot.x + 50, y: pivot.y + 10 }), { x: pivot.x + 100, y: pivot.y + 20 });
    });

    it('scales each axis independently when they differ', () => {
        const m = composeGroupMatrix({ ...createGroupTransform(pivot), scaleX: 3, scaleY: 0.5 });
        closeTo(applyMatrix(m, { x: pivot.x + 10, y: pivot.y + 10 }), { x: pivot.x + 30, y: pivot.y + 5 });
    });
});

describe('matrix algebra', () => {
    const rotated: Matrix2D = composeGroupMatrix({ ...createGroupTransform(pivot), rotate: 37, scale: 1.4, scaleX: 1.4, scaleY: 1.4 });

    it('applies the right-hand matrix first', () => {
        const shiftThenDouble = multiplyMatrix([2, 0, 0, 2, 0, 0], [1, 0, 0, 1, 5, 0]);
        closeTo(applyMatrix(shiftThenDouble, { x: 0, y: 0 }), { x: 10, y: 0 });
    });

    it('round-trips a point through a matrix and its inverse', () => {
        const inverse = invertMatrix(rotated)!;
        closeTo(applyMatrix(inverse, applyMatrix(rotated, { x: 17, y: -93 })), { x: 17, y: -93 });
    });

    it('refuses to invert a transform that collapses space', () => {
        expect(invertMatrix([0, 0, 0, 0, 0, 0])).toBeNull();
    });

    it('composes nested identity groups back to the identity', () => {
        const outer = createGroupTransform({ x: 10, y: 20 });
        const inner = createGroupTransform({ x: -400, y: 7 });
        expect(composeWorldMatrix([outer, inner])).toEqual(IDENTITY_MATRIX);
    });

    it('composes a nested chain outermost first', () => {
        const outer = { ...createGroupTransform({ x: 0, y: 0 }), x: 100 };
        const inner = { ...createGroupTransform({ x: 0, y: 0 }), y: 50 };
        closeTo(applyMatrix(composeWorldMatrix([outer, inner]), { x: 0, y: 0 }), { x: 100, y: 50 });
    });
});

describe('toGroupSpace', () => {
    it('moves a scene point into a rotated group frame', () => {
        const props = { ...createGroupTransform(pivot), rotate: 90 };
        const world = composeWorldMatrix([props]);
        const scenePoint = applyMatrix(world, { x: pivot.x + 100, y: pivot.y });
        closeTo(toGroupSpace(world, scenePoint)!, { x: pivot.x + 100, y: pivot.y });
    });

    it('returns null rather than a wrong answer for a collapsed transform', () => {
        expect(toGroupSpace([0, 0, 0, 0, 0, 0], { x: 1, y: 1 })).toBeNull();
    });
});

describe('renormalisePivot', () => {
    it('keeps the rendered result unchanged when the pivot moves', () => {
        const props = { ...createGroupTransform(pivot), rotate: 30 };
        const local = composeGroupMatrix(props);
        const newPivot = { x: pivot.x + 60, y: pivot.y - 25 };
        const moved = renormalisePivot(local, newPivot);

        // Re-pivoting at the point that currently renders there leaves every
        // other point where it was.
        const renormalised = { ...props, pivotX: newPivot.x, pivotY: newPivot.y, x: moved.x, y: moved.y };
        const probe = { x: pivot.x + 100, y: pivot.y + 100 };
        closeTo(applyMatrix(composeGroupMatrix(renormalised), probe), applyMatrix(local, probe));
    });
});

describe('bakeGroupTransform', () => {
    it('leaves a child untouched when the group is the identity', () => {
        const child = { x: 120, y: 80, rotate: 15, scale: 2, opacity: 0.5 };
        const baked = bakeGroupTransform(createGroupTransform(pivot), child);
        closeTo(baked as { x: number; y: number }, { x: 120, y: 80 });
        expect(baked.rotate).toBe(15);
        expect(baked.scale).toBe(2);
        expect(baked.opacity).toBe(0.5);
    });

    it('carries a rotated group into the child exactly', () => {
        const props = { ...createGroupTransform(pivot), rotate: 90 };
        const child = { x: pivot.x + 100, y: pivot.y, rotate: 10, scale: 1 };
        const baked = bakeGroupTransform(props, child);

        closeTo(baked as { x: number; y: number }, { x: pivot.x, y: pivot.y + 100 });
        expect(baked.rotate).toBe(100);
    });

    it('multiplies a uniform group scale into the child', () => {
        const props = { ...createGroupTransform(pivot), scale: 3, scaleX: 3, scaleY: 3 };
        expect(bakeGroupTransform(props, { x: 0, y: 0, scale: 2 }).scale).toBe(6);
    });

    it('reconciles an unevenly scaled group to an area-preserving factor', () => {
        // A member carries one scale number, so an uneven group cannot be
        // dissolved exactly; this pins the approximation rather than leaving it
        // to whatever the code happens to do.
        const props = { ...createGroupTransform(pivot), scaleX: 4, scaleY: 1 };
        expect(bakeGroupTransform(props, { x: 0, y: 0, scale: 1 }).scale).toBeCloseTo(2, 9);
    });

    it('multiplies opacity down', () => {
        const props = { ...createGroupTransform(pivot), opacity: 0.5 };
        expect(bakeGroupTransform(props, { x: 0, y: 0, opacity: 0.4 }).opacity).toBeCloseTo(0.2, 9);
    });
});

describe('isIdentityMatrix and isWholeTurn', () => {
    it('accepts the residue a full turn leaves behind', () => {
        // B-27: a group rotated to 360 composes to sin(2*pi), about -2.4e-16,
        // and the exact comparison this replaces read that as "transformed" —
        // disabling snapping for that group from then on with no way back.
        const turned = composeWorldMatrix([
            { x: 0, y: 0, pivotX: 0, pivotY: 0, rotate: 360, scale: 1, scaleX: 1, scaleY: 1 },
        ]);

        expect(turned[1]).not.toBe(0);
        expect(isIdentityMatrix(turned)).toBe(true);
        expect(isWholeTurn(360)).toBe(true);
        expect(isWholeTurn(-720)).toBe(true);
    });

    it('still refuses a group that genuinely moves its contents', () => {
        expect(isIdentityMatrix(composeWorldMatrix([
            { x: 5, y: 0, pivotX: 0, pivotY: 0, scale: 1, scaleX: 1, scaleY: 1 },
        ]))).toBe(false);

        expect(isIdentityMatrix(composeWorldMatrix([
            { x: 0, y: 0, pivotX: 0, pivotY: 0, rotate: 0, scaleX: 2, scaleY: 2 },
        ]))).toBe(false);

        expect(isWholeTurn(0.001)).toBe(false);
        expect(isWholeTurn(90)).toBe(false);
    });
});

describe('bakedChildProps', () => {
    /** A group dragged 500 to the right since it was made. */
    const moved = { x: 500, y: 0, pivotX: 0, pivotY: 0 };

    it('bakes the group frame into a child the group was drawing', () => {
        const baked = bakedChildProps(moved, { type: 'box' }, { x: 10, y: 20 });

        expect(baked.x).toBe(510);
        expect(baked.y).toBe(20);
    });

    it('gives a child the group never drew nothing back', () => {
        // An audio icon is mounted outside the group container, so the group
        // matrix was never composed over it. Baking it in on the way out
        // applied a transform the object had never received: drag the group
        // 500 right so the shape moves and the icon does not, then ungroup, and
        // the icon jumps 500 right to a place it has never been.
        expect(bakedChildProps(moved, { type: 'audio' }, { x: 10, y: 20 })).toEqual({});
    });

    it('bakes into a nested group, which the container does draw', () => {
        // The first version of this guard asked `isRenderable`, which is a
        // question about pixels, and a nested group answers no to it while
        // being mounted inside its parent with its whole subtree under it. So
        // ungrouping an outer group snapped every object inside an inner one
        // back to where it had been before the outer group was ever moved.
        expect(bakedChildProps(moved, { type: 'group' }, { x: 10, y: 20 }).x).toBe(510);
    });

    it('carries the outer scale into a nested group per axis', () => {
        // `scale` alone is not merely lossy here, it is unread: every group the
        // editor builds carries an explicit `scaleX`/`scaleY`, which is what
        // `groupScaleX` prefers — so the outer group's scale vanished.
        const stretched = { x: 0, y: 0, pivotX: 0, pivotY: 0, scaleX: 3, scaleY: 2 };

        const baked = bakedChildProps(stretched, { type: 'group' }, { scaleX: 2, scaleY: 2 });

        expect(baked.scaleX).toBe(6);
        expect(baked.scaleY).toBe(4);
    });

    it('composes exactly, so the subtree does not move at all', () => {
        // The property that decides the whole question: dissolving the outer
        // group must leave the inner group's matrix where the two composed
        // matrices had it.
        const outer = { x: 120, y: -40, pivotX: 20, pivotY: 10, rotate: 25, scale: 1.5, scaleX: 1.5, scaleY: 1.5 };
        const inner = { x: 60, y: 90, pivotX: 5, pivotY: 5, rotate: -10, scale: 2, scaleX: 2, scaleY: 2 };

        const composed = multiplyMatrix(composeGroupMatrix(outer), composeGroupMatrix(inner));
        const baked = composeGroupMatrix({ ...inner, ...bakeGroupIntoGroup(outer, inner) });

        composed.forEach((term, i) => {
            expect(baked[i]).toBeCloseTo(term, 6);
        });
    });
});
