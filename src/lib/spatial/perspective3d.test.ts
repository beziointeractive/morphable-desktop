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
    DEFAULT_PERSPECTIVE,
    makePerspective,
    planTilt,
    temperHomography,
    tiltHomography,
    applyHomography,
    conjugateHomography,
    homographyFromAffine,
    invertHomography,
    isIdentityHomography,
    multiplyHomography,
    IDENTITY_HOMOGRAPHY,
    type Homography,
    projectWith,
    projectedBounds,
    readPerspective,
    subdivisionCount,
    type Perspective3D,
    type Rect,
} from './perspective3d';

/** A 200x100 box centred on its own origin, which is what a node offset gives. */
const BOX: Rect = { x: -100, y: -50, width: 200, height: 100 };
const CENTRE = { x: 0, y: 0 };

const tilt = (rotateX: number, rotateY: number, perspective = DEFAULT_PERSPECTIVE): Perspective3D =>
    makePerspective(rotateX, rotateY, perspective)!;

/** Corner order is clockwise from top-left, which several tests read positionally. */
const TOP_LEFT = 0;
const TOP_RIGHT = 1;
const BOTTOM_RIGHT = 2;
const BOTTOM_LEFT = 3;

const widthOfTopEdge = (plan: ReturnType<typeof planTilt>) =>
    plan.quad[TOP_RIGHT].x - plan.quad[TOP_LEFT].x;
const widthOfBottomEdge = (plan: ReturnType<typeof planTilt>) =>
    plan.quad[BOTTOM_RIGHT].x - plan.quad[BOTTOM_LEFT].x;

describe('makePerspective', () => {
    it('refuses a tilt nobody can see, so the flat path stays free', () => {
        expect(makePerspective(0, 0, 800)).toBeNull();
        expect(makePerspective(undefined, undefined, undefined)).toBeNull();
        // Float dust left by a slider, an animation fold or a drag.
        expect(makePerspective(1e-15, -1e-15, 800)).toBeNull();
    });

    it('takes a real tilt on either axis alone', () => {
        expect(makePerspective(20, 0, 800)).toEqual({ rotateX: 20, rotateY: 0, perspective: 800 });
        expect(makePerspective(0, -20, 800)).toEqual({ rotateX: 0, rotateY: -20, perspective: 800 });
    });

    it('substitutes the default for a focal distance the projection cannot use', () => {
        // At or below zero the eye sits on the plane it is looking at, and there
        // is no projection at all — not a nearer one.
        expect(makePerspective(20, 0, 0)?.perspective).toBe(DEFAULT_PERSPECTIVE);
        expect(makePerspective(20, 0, -500)?.perspective).toBe(DEFAULT_PERSPECTIVE);
        expect(makePerspective(20, 0, undefined)?.perspective).toBe(DEFAULT_PERSPECTIVE);
    });

    it('does not let a non-finite value reach the arithmetic', () => {
        expect(makePerspective(NaN, NaN, NaN)).toBeNull();
        expect(makePerspective(Infinity, 0, 800)).toBeNull();
        expect(makePerspective(20, 0, Infinity)?.perspective).toBe(DEFAULT_PERSPECTIVE);
    });
});

describe('readPerspective', () => {
    it('is null until 3D is switched on, whatever the angles say', () => {
        expect(readPerspective({ rotateX: 30, rotateY: 10 })).toBeNull();
        expect(readPerspective({ rotateX: 30, perspectiveEnabled: false })).toBeNull();
    });

    it('reads the angles once 3D is on', () => {
        expect(readPerspective({ rotateX: 30, perspectiveEnabled: true }))
            .toEqual({ rotateX: 30, rotateY: 0, perspective: DEFAULT_PERSPECTIVE });
    });

    it('is null for an object that has 3D on but is not turned', () => {
        // The panel is open and the gizmo is showing; there is still nothing to warp.
        expect(readPerspective({ perspectiveEnabled: true })).toBeNull();
    });
});

describe('planProjection', () => {
    it('holds the horizontal midline when the tilt is about Y alone', () => {
        // A turn about Y still moves the corners in y, because the near edge is
        // magnified by the divide and the far one shrunk. What it cannot move is
        // the line through the pivot, which lies on the axis of the turn.
        const plan = planTilt(tilt(0, 30), BOX, CENTRE);
        expect(projectWith(plan, { x: -100, y: 0 }).y).toBeCloseTo(0, 9);
        expect(projectWith(plan, { x: 100, y: 0 }).y).toBeCloseTo(0, 9);
        // And the near (left) edge stands taller than the far one.
        const leftEdge = plan.quad[BOTTOM_LEFT].y - plan.quad[TOP_LEFT].y;
        const rightEdge = plan.quad[BOTTOM_RIGHT].y - plan.quad[TOP_RIGHT].y;
        expect(leftEdge).toBeGreaterThan(rightEdge);
    });

    it('makes the far edge shorter than the near one, which is the whole point', () => {
        // An affine can only squash: both edges would stay 200 wide. A positive
        // rotateX tips the top away, so the top edge must come out narrower.
        const plan = planTilt(tilt(40, 0), BOX, CENTRE);
        expect(widthOfTopEdge(plan)).toBeLessThan(200);
        expect(widthOfBottomEdge(plan)).toBeGreaterThan(200);
        expect(widthOfTopEdge(plan)).toBeLessThan(widthOfBottomEdge(plan));
    });

    it('tips the top away for a positive rotateX, matching CSS', () => {
        const plan = planTilt(tilt(40, 0), BOX, CENTRE);
        // The turn shortens both halves by cos(40), so neither reaches the 50 it
        // was authored at. What says which way it tipped is that the top half is
        // shortened further than the bottom: it is the one that went away.
        expect(Math.abs(plan.quad[TOP_LEFT].y))
            .toBeLessThan(Math.abs(plan.quad[BOTTOM_LEFT].y));
    });

    it('turns the right edge away for a positive rotateY, matching CSS', () => {
        const plan = planTilt(tilt(0, 40), BOX, CENTRE);
        const rightEdge = plan.quad[BOTTOM_RIGHT].y - plan.quad[TOP_RIGHT].y;
        const leftEdge = plan.quad[BOTTOM_LEFT].y - plan.quad[TOP_LEFT].y;
        expect(rightEdge).toBeLessThan(leftEdge);
    });

    it('mirrors an angle about zero', () => {
        const forward = planTilt(tilt(0, 35), BOX, CENTRE);
        const back = planTilt(tilt(0, -35), BOX, CENTRE);
        // The left corner of one is the right corner of the other, reflected.
        expect(forward.quad[TOP_LEFT].x).toBeCloseTo(-back.quad[TOP_RIGHT].x, 6);
        expect(forward.quad[TOP_LEFT].y).toBeCloseTo(back.quad[TOP_RIGHT].y, 6);
    });

    it('foreshortens harder as the focal distance shortens', () => {
        const wide = planTilt(tilt(45, 0), BOX, CENTRE);
        const wider = planTilt(tilt(45, 0, 200), BOX, CENTRE);
        expect(widthOfTopEdge(wider)).toBeLessThan(widthOfTopEdge(wide));
        expect(wider.spread).toBeGreaterThan(wide.spread);
    });

    it('turns about the pivot it is given, not about the origin', () => {
        // A pivot at the top-left corner has to hold that corner still: it is on
        // the axis of both turns.
        const corner = { x: BOX.x, y: BOX.y };
        const plan = planTilt(tilt(35, 25), BOX, corner);
        expect(plan.quad[TOP_LEFT].x).toBeCloseTo(corner.x, 6);
        expect(plan.quad[TOP_LEFT].y).toBeCloseTo(corner.y, 6);
    });

    it('reports no spread for a tilt that is very nearly flat', () => {
        expect(planTilt(tilt(0.01, 0), BOX, CENTRE).spread).toBeCloseTo(1, 3);
    });
});

describe('planProjection magnification', () => {
    it('is as good as one for a tilt too slight to blow anything up', () => {
        // Half a degree does magnify, by five parts in ten thousand. The claim
        // is that it rounds away, not that it is absent.
        expect(planTilt(tilt(0.5, 0), BOX, CENTRE).magnify).toBeCloseTo(1, 2);
    });

    it('reports how far the near edge is blown up', () => {
        // What the renderer sizes the flat buffer from. Rasterise a glyph at the
        // object's own size and stretch it by this, and the edge is a staircase.
        const plan = planTilt(tilt(60, 0), BOX, CENTRE);
        expect(plan.magnify).toBeGreaterThan(1);
        // It is the largest divisor over the quad, so no corner exceeds it.
        for (const corner of plan.quad) {
            expect(Math.abs(corner.y)).toBeLessThanOrEqual(50 * plan.magnify + 1e-9);
        }
    });

    it('grows as the tilt steepens and as the lens widens', () => {
        const gentle = planTilt(tilt(20, 0), BOX, CENTRE).magnify;
        const steep = planTilt(tilt(70, 0), BOX, CENTRE).magnify;
        const wide = planTilt(tilt(70, 0, 200), BOX, CENTRE).magnify;
        expect(steep).toBeGreaterThan(gentle);
        expect(wide).toBeGreaterThan(steep);
    });

    it('never asks for less resolution than the object already has', () => {
        // Pivoted at the top edge and tipped forward, every point of the object
        // recedes. Asking for less than one would be sharpening nothing while
        // throwing detail away, so one is the floor.
        //
        // Not *exactly* one: this measures the local stretch of the map, and a
        // projective map's divisor varies even where it only ever shrinks, so
        // some corner is a fraction above. That fraction is the honest answer —
        // the old divisor-only measure simply could not see it — and a buffer
        // one per cent larger is not worth pretending otherwise for.
        const topEdge = { x: 0, y: BOX.y };
        const plan = planTilt(tilt(-50, 0), BOX, topEdge);
        expect(plan.magnify).toBeGreaterThanOrEqual(1);
        expect(plan.magnify).toBeLessThan(1.05);
    });

    it('is never below one, whatever the map does', () => {
        for (let a = -180; a <= 180; a += 11) {
            for (let b = -180; b <= 180; b += 23) {
                const p = makePerspective(a, b, 800);
                if (!p) continue;
                expect(planTilt(p, BOX, CENTRE).magnify).toBeGreaterThanOrEqual(1);
            }
        }
    });

    it('stays finite where the near guard has had to step in', () => {
        const huge: Rect = { x: -1600, y: -900, width: 3200, height: 1800 };
        const plan = planTilt(tilt(0, 85), huge, CENTRE);
        expect(Number.isFinite(plan.magnify)).toBe(true);
        expect(plan.magnify).toBeGreaterThan(1);
    });
});

describe('planProjection near-plane guard', () => {
    /** Wide enough that its near corner reaches past an 800-unit eye at a steep angle. */
    const HUGE: Rect = { x: -1600, y: -900, width: 3200, height: 1800 };

    it('keeps every corner finite at any angle and any size', () => {
        for (const rect of [BOX, HUGE]) {
            for (let a = -180; a <= 180; a += 5) {
                for (let b = -180; b <= 180; b += 15) {
                    const p = makePerspective(a, b, 800);
                    if (!p) continue;
                    const plan = planTilt(p, rect, CENTRE);
                    for (const corner of plan.quad) {
                        expect(Number.isFinite(corner.x)).toBe(true);
                        expect(Number.isFinite(corner.y)).toBe(true);
                    }
                }
            }
        }
    });

    it('eases the projective row rather than dividing through zero', () => {
        // The guard used to raise the focal distance. A map composed out of a
        // group's tilt and a child's has no single focal distance left to
        // raise, so it now scales the projective row back instead.
        const raw = tiltHomography(tilt(0, 80), CENTRE);
        const eased = temperHomography(raw, HUGE);
        expect(Math.abs(eased[6])).toBeLessThan(Math.abs(raw[6]));
        // Eased exactly far enough to bound the magnification, and no further.
        expect(planTilt(tilt(0, 80), HUGE, CENTRE).spread).toBeLessThan(50);
    });

    it('leaves an ordinary object alone, to the last bit', () => {
        const raw = tiltHomography(tilt(30, 20), CENTRE);
        expect(temperHomography(raw, BOX)).toEqual(raw);
    });

    it('leaves a map flat rather than inverted when it cannot be eased at all', () => {
        // Every corner past the eye: the row goes to nought and what is left is
        // the same tilt drawn without a divide, which is still a picture.
        const raw = tiltHomography(tilt(0, 89.9), { x: 0, y: 0 }, );
        const eased = temperHomography(raw, { x: -40000, y: -50, width: 80000, height: 100 });
        expect(Number.isFinite(eased[6])).toBe(true);
        for (const corner of planTilt(tilt(0, 89.9), { x: -40000, y: -50, width: 80000, height: 100 }, CENTRE).quad) {
            expect(Number.isFinite(corner.x)).toBe(true);
            expect(Number.isFinite(corner.y)).toBe(true);
        }
    });

    it('never turns an object inside out', () => {
        // Past the eye the divisor changes sign and the corners swap over. The
        // top edge must stay above the bottom one however far the tilt goes.
        const plan = planTilt(tilt(0, 85), HUGE, CENTRE);
        expect(plan.quad[TOP_LEFT].y).toBeLessThan(plan.quad[BOTTOM_LEFT].y);
    });
});

describe('projectWith', () => {
    it('agrees with the corners the plan already worked out', () => {
        const plan = planTilt(tilt(30, 20), BOX, CENTRE);
        const topLeft = projectWith(plan, { x: BOX.x, y: BOX.y });
        expect(topLeft.x).toBeCloseTo(plan.quad[TOP_LEFT].x, 9);
        expect(topLeft.y).toBeCloseTo(plan.quad[TOP_LEFT].y, 9);
    });

    it('holds the pivot still', () => {
        const plan = planTilt(tilt(50, -30), BOX, CENTRE);
        const held = projectWith(plan, CENTRE);
        expect(held.x).toBeCloseTo(0, 9);
        expect(held.y).toBeCloseTo(0, 9);
    });

    it('carries a mesh node through the same focal distance as the corners', () => {
        // The guard settles the distance once per draw. A point sampled through
        // its own would not lie on the same surface as the corners around it.
        const plan = planTilt(tilt(0, 80), { x: -1600, y: -900, width: 3200, height: 1800 }, CENTRE);
        const mid = projectWith(plan, { x: 0, y: -900 });
        expect(Number.isFinite(mid.x)).toBe(true);
        expect(mid.x).toBeCloseTo(0, 6);
    });
});

describe('subdivisionCount', () => {
    it('draws a near-flat tilt in one cell', () => {
        expect(subdivisionCount(planTilt(tilt(0.5, 0), BOX, CENTRE), 400)).toBe(1);
    });

    it('cuts a strong tilt more finely than a weak one', () => {
        const weak = subdivisionCount(planTilt(tilt(15, 0), BOX, CENTRE), 4000);
        const strong = subdivisionCount(planTilt(tilt(70, 0), BOX, CENTRE), 4000);
        expect(strong).toBeGreaterThan(weak);
    });

    it('refuses to cut finer than the screen can show', () => {
        // The same tilt on an object drawn 20 device pixels across.
        const plan = planTilt(tilt(70, 0), BOX, CENTRE);
        expect(subdivisionCount(plan, 20)).toBeLessThanOrEqual(5);
        expect(subdivisionCount(plan, 0)).toBe(1);
    });

    it('thins the mesh out as the object shrinks on screen', () => {
        // The bug this replaced: the count came from the spread alone, which
        // does not change with the zoom, so the same cells were packed into
        // whatever the zoom left of the object. The seam bleed is a fixed
        // fraction of a device pixel, so as the cells shrank it grew to a fifth
        // of one, and the overlaps read as a staircase along the silhouette.
        const plan = planTilt(tilt(45, 0), BOX, CENTRE);
        const wide = subdivisionCount(plan, 1600);
        const narrow = subdivisionCount(plan, 100);
        expect(narrow).toBeLessThan(wide);
    });

    it('holds the seam overlap to about the same share of a cell at any zoom', () => {
        // What the previous rule could not do. The bleed is 0.75 device pixels
        // whatever the zoom, so what matters is how big a cell is on screen.
        const plan = planTilt(tilt(45, 0), BOX, CENTRE);
        const share = (span: number) => 0.75 / (span / subdivisionCount(plan, span));
        const shares = [1600, 800, 400, 200, 100].map(share);
        // Across a sixteen-fold zoom range, no more than an eightfold spread —
        // where the fixed count gave twenty-five.
        expect(Math.max(...shares) / Math.min(...shares)).toBeLessThan(8);
        // And never enough of a cell to show.
        for (const s of shares) expect(s).toBeLessThan(0.12);
    });

    it('cuts a large object more finely, where the error per pixel was worst', () => {
        const plan = planTilt(tilt(45, 0), BOX, CENTRE);
        expect(subdivisionCount(plan, 1600)).toBeGreaterThan(subdivisionCount(plan, 400));
    });

    it('stays inside its cap however extreme the projection', () => {
        const plan = planTilt(tilt(89, 89, 100), BOX, CENTRE);
        const n = subdivisionCount(plan, 100000);
        expect(n).toBeGreaterThanOrEqual(1);
        expect(n).toBeLessThanOrEqual(32);
    });
});

describe('projectedBounds', () => {
    it('covers every corner of the projected quad', () => {
        const plan = planTilt(tilt(40, 25), BOX, CENTRE);
        const bounds = projectedBounds(plan);
        // The far edges are compared with a hair of slack: `x + width` rebuilds
        // the maximum as `min + (max - min)`, which is a subtraction and an
        // addition away from the number it started as. The bounds are exact; the
        // reconstruction in this assertion is what is not.
        const SLACK = 1e-9;
        for (const corner of plan.quad) {
            expect(corner.x).toBeGreaterThanOrEqual(bounds.x - SLACK);
            expect(corner.x).toBeLessThanOrEqual(bounds.x + bounds.width + SLACK);
            expect(corner.y).toBeGreaterThanOrEqual(bounds.y - SLACK);
            expect(corner.y).toBeLessThanOrEqual(bounds.y + bounds.height + SLACK);
        }
    });

    it('reaches wider than the object where the near edge has grown', () => {
        const bounds = projectedBounds(planTilt(tilt(45, 0), BOX, CENTRE));
        expect(bounds.width).toBeGreaterThan(BOX.width);
    });
});

describe('homography algebra', () => {
    const SAMPLE: Homography = [1.3, -0.4, 12, 0.25, 0.9, -7, 0.0011, -0.0004, 1];
    const POINTS = [{ x: 0, y: 0 }, { x: 137, y: -62 }, { x: -88, y: 41 }, { x: 5, y: 5 }];

    it('leaves a point alone under the identity', () => {
        for (const p of POINTS) {
            expect(applyHomography(IDENTITY_HOMOGRAPHY, p)).toEqual(p);
        }
    });

    it('composes so that multiplying maps is applying them in turn', () => {
        const other: Homography = [0.8, 0.2, -3, -0.1, 1.1, 9, -0.0006, 0.0009, 1];
        const combined = multiplyHomography(SAMPLE, other);
        for (const p of POINTS) {
            const stepwise = applyHomography(SAMPLE, applyHomography(other, p)!)!;
            const atOnce = applyHomography(combined, p)!;
            expect(atOnce.x).toBeCloseTo(stepwise.x, 9);
            expect(atOnce.y).toBeCloseTo(stepwise.y, 9);
        }
    });

    it('inverts, and the inverse undoes it', () => {
        const back = invertHomography(SAMPLE)!;
        expect(back).not.toBeNull();
        for (const p of POINTS) {
            const round = applyHomography(back, applyHomography(SAMPLE, p)!)!;
            expect(round.x).toBeCloseTo(p.x, 6);
            expect(round.y).toBeCloseTo(p.y, 6);
        }
    });

    it('refuses to invert a map that has collapsed', () => {
        expect(invertHomography([1, 2, 3, 2, 4, 6, 0, 0, 1])).toBeNull();
    });

    it('carries a 2x3 affine across unchanged', () => {
        // Matrix2D is Konva's column-major [a, b, c, d, e, f].
        const affine = [2, 0.5, -0.25, 1.5, 30, -12] as const;
        const h = homographyFromAffine(affine);
        for (const p of POINTS) {
            const direct = {
                x: affine[0] * p.x + affine[2] * p.y + affine[4],
                y: affine[1] * p.x + affine[3] * p.y + affine[5],
            };
            const viaH = applyHomography(h, p)!;
            expect(viaH.x).toBeCloseTo(direct.x, 9);
            expect(viaH.y).toBeCloseTo(direct.y, 9);
        }
    });

    it('recognises the identity however the matrix is scaled', () => {
        expect(isIdentityHomography(IDENTITY_HOMOGRAPHY)).toBe(true);
        // A homography and any multiple of it are the same map.
        expect(isIdentityHomography([7, 0, 0, 0, 7, 0, 0, 0, 7])).toBe(true);
        expect(isIdentityHomography(SAMPLE)).toBe(false);
        expect(isIdentityHomography([1, 0, 0, 0, 1, 0, 0, 0, 0])).toBe(false);
    });
});

describe('tiltHomography', () => {
    /**
     * The parameterised form, transcribed independently: rotate about X then Y
     * on the z = 0 plane, then divide by `d - z`, about a pivot. This is the
     * shape the feature was built and shipped in, and it is the oracle the
     * matrix has to agree with — the matrix is an optimisation of it, not a new
     * definition of what a tilt means.
     */
    const byHand = (a: number, b: number, d: number, pivot: { x: number; y: number }, p: { x: number; y: number }) => {
        const r = Math.PI / 180;
        const qx = p.x - pivot.x;
        const qy = p.y - pivot.y;
        const ca = Math.cos(a * r);
        const sa = Math.sin(a * r);
        const cb = Math.cos(b * r);
        const sb = Math.sin(b * r);
        const X = qx * cb;
        const Y = qy * ca + qx * sb * sa;
        const Z = qy * sa - qx * sb * ca;
        const s = d / (d - Z);
        return { x: pivot.x + X * s, y: pivot.y + Y * s };
    };

    it('agrees with the parameterised form the feature shipped with', () => {
        const pivots = [{ x: 0, y: 0 }, { x: -100, y: -50 }, { x: 37, y: -12 }];
        const points = [{ x: -100, y: -50 }, { x: 100, y: -50 }, { x: 100, y: 50 }, { x: 13, y: -7 }];
        for (const [a, b, d] of [[20, 0, 800], [0, 35, 800], [45, -30, 400], [70, 60, 250], [-55, 15, 1200]]) {
            for (const pivot of pivots) {
                const h = tiltHomography(makePerspective(a, b, d)!, pivot);
                for (const p of points) {
                    const expected = byHand(a, b, d, pivot, p);
                    const actual = applyHomography(h, p)!;
                    expect(actual.x).toBeCloseTo(expected.x, 9);
                    expect(actual.y).toBeCloseTo(expected.y, 9);
                }
            }
        }
    });

    it('holds the pivot still', () => {
        const pivot = { x: 41, y: -19 };
        const at = applyHomography(tiltHomography(tilt(50, -30), pivot), pivot)!;
        expect(at.x).toBeCloseTo(pivot.x, 9);
        expect(at.y).toBeCloseTo(pivot.y, 9);
    });
});

describe('conjugateHomography', () => {
    /**
     * The claim the whole of group support rests on: a group's tilt, pushed into
     * a child's own frame, draws the same picture as warping the group whole.
     *
     * Konva has already put the child's affine on the context, so a child that
     * draws at `A^-1 H A (p)` is drawn by Konva at `H(A(p))`. If that identity
     * did not hold exactly, every child of a tilted group would drift.
     */
    it('reproduces a group-space map from inside a child that is rotated, scaled and skewed', () => {
        const r = Math.PI / 180;
        const c = Math.cos(25 * r);
        const s = Math.sin(25 * r);
        const k = Math.tan(18 * r);
        // translate(80,-40) . rotate(25) . scale(1.4) . skewX(18), in Matrix2D order.
        const A = [
            1.4 * c, 1.4 * s,
            1.4 * (c * k - s), 1.4 * (s * k + c),
            80, -40,
        ] as const;
        const H = tiltHomography(tilt(42, -28, 700), { x: 15, y: 30 });
        const M = conjugateHomography(A, H);

        for (let i = 0; i < 200; i += 1) {
            const p = { x: ((i * 37) % 211) - 105, y: ((i * 53) % 157) - 78 };
            const throughA = applyHomography(homographyFromAffine(A), p)!;
            const truth = applyHomography(H, throughA)!;
            // What Konva ends up drawing: our map, then the child's own affine.
            const ours = applyHomography(homographyFromAffine(A), applyHomography(M, p)!)!;
            expect(ours.x).toBeCloseTo(truth.x, 6);
            expect(ours.y).toBeCloseTo(truth.y, 6);
        }
    });

    it('is the identity through the identity', () => {
        const H = tiltHomography(tilt(30, 20), { x: 0, y: 0 });
        const same = conjugateHomography([1, 0, 0, 1, 0, 0], H);
        for (let i = 0; i < 9; i += 1) expect(same[i]).toBeCloseTo(H[i], 9);
    });

    it('hands the map back untouched when the frame has collapsed', () => {
        const H = tiltHomography(tilt(30, 20), { x: 0, y: 0 });
        expect(conjugateHomography([0, 0, 0, 0, 0, 0], H)).toBe(H);
    });
});
