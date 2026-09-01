/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
// @vitest-environment jsdom
//
// For `document.createElement('canvas')` alone. jsdom has no 2D context to give
// — `getContext` answers null — so the buffer is stubbed below rather than
// rasterised for real. What is under test here is the wiring: which branch a
// draw takes, what it hands the scene function underneath it, and what it puts
// back afterwards. The projection those pixels land on is `perspective3d`, and
// it is tested against numbers next door.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type Konva from 'konva';
import { HitCanvas } from 'konva/lib/Canvas';
import {
    PERSPECTIVE_ATTR,
    ROTATE_X_ATTR,
    ROTATE_Y_ATTR,
    grow,
    localBleed,
    TILT_ANCHOR_ATTR,
    WARP_ATTR,
    withPerspective,
} from './perspectiveRender';
import type { Point } from '@/engine/Types';
import {
    applyHomography,
    conjugateHomography,
    makePerspective,
    multiplyHomography,
    planProjection,
    planTilt,
    tiltHomography,
    IDENTITY_HOMOGRAPHY,
} from './perspective3d';
import { groupWarp } from './groupPerspective';
import type { ObjectProps, SceneObject } from '@/engine/Types';

/** A 2D context that records what was asked of it and nothing more. */
function fakeNativeContext() {
    return {
        shadowColor: '#000',
        shadowBlur: 4,
        shadowOffsetX: 2,
        shadowOffsetY: 3,
        // Deliberately not 1 and not source-over, so a test that asserts the
        // code set them is asserting something.
        globalAlpha: 0.37,
        globalCompositeOperation: 'multiply',
        imageSmoothingEnabled: false,
        imageSmoothingQuality: 'low',
        filter: 'none',
        drawn: 0,
        clips: 0,
        setTransform: vi.fn(),
        // The translation puts the object's origin at the canvas centre: a
        // shape is drawn about its own origin, and a viewport anchored at
        // device (0, 0) would otherwise cut every default object in half.
        getTransform: () => ({ a: 2, b: 0, c: 0, d: 2, e: 2000, f: 2000 }),
        // Generous, so a test that says nothing about the viewport keeps the
        // whole object visible and reads exactly as it did before culling.
        canvas: { width: 4000, height: 4000 },
        clearRect: vi.fn(),
        scale: vi.fn(),
        translate: vi.fn(),
        transform: vi.fn(),
        save: vi.fn(),
        restore: vi.fn(),
        path: [] as number[][],
        beginPath(this: { path: number[][] }) { this.path = []; },
        moveTo(this: { path: number[][] }, x: number, y: number) { this.path.push([x, y]); },
        lineTo(this: { path: number[][] }, x: number, y: number) { this.path.push([x, y]); },
        closePath: vi.fn(),
        clipArea: 0,
        // The shoelace area of whatever path was last traced, accumulated. The
        // mesh's total clipped area against the quad it covers is what says
        // whether its cells overlap or tile exactly.
        clip(this: { clips: number; clipArea: number; path: number[][] }) {
            this.clips += 1;
            let sum = 0;
            for (let i = 0; i < this.path.length; i += 1) {
                const [x1, y1] = this.path[i];
                const [x2, y2] = this.path[(i + 1) % this.path.length];
                sum += x1 * y2 - x2 * y1;
            }
            this.clipArea += Math.abs(sum) / 2;
        },
        // The filter at each draw, because when a blur applies is the whole
        // question: once at the blit is the feature, per cell is the bug.
        filters: [] as string[],
        drawImage(this: { drawn: number; filters: string[]; filter: string }) {
            this.drawn += 1;
            this.filters.push(this.filter);
        },
    };
}

interface ContextOptions {
    hit?: boolean;
    /** What Konva has already put on the context before the scene function runs. */
    alpha?: number;
    composite?: string;
}

/** The Konva context wrapper, of which only `_context` and the path calls matter here. */
function fakeKonvaContext({ hit = false, alpha = 1, composite = 'source-over' }: ContextOptions = {}) {
    const traced: Array<[number, number]> = [];
    const native = fakeNativeContext();
    native.globalAlpha = alpha;
    native.globalCompositeOperation = composite;
    return {
        _context: native,
        // `isHitContext` tests the canvas, so a hit pass needs a real one.
        canvas: hit ? Object.create(HitCanvas.prototype) : {},
        traced,
        filled: 0,
        beginPath: vi.fn(),
        closePath: vi.fn(),
        moveTo(x: number, y: number) { traced.push([x, y]); },
        lineTo(x: number, y: number) { traced.push([x, y]); },
        fillStrokeShape(this: { filled: number }) { this.filled += 1; },
    };
}

/**
 * Konva's `Transform`, to the three methods `ancestorWarp` uses.
 *
 * Real arithmetic rather than a stub returning the identity: the whole point of
 * the ancestor walk is the conjugation through this matrix, and a fake that
 * handed back the identity would let a wrong composition pass.
 */
function fakeTransform(m: readonly number[]) {
    const self = {
        getMatrix: () => m,
        copy: () => fakeTransform([...m]),
        invert: () => {
            const d = 1 / (m[0] * m[3] - m[1] * m[2]);
            return fakeTransform([
                m[3] * d, -m[1] * d, -m[2] * d, m[0] * d,
                d * (m[2] * m[5] - m[3] * m[4]),
                d * (m[1] * m[4] - m[0] * m[5]),
            ]);
        },
        // Konva's semantics: `this` composed with `n`, i.e. n applied first.
        multiply: (n: { getMatrix: () => readonly number[] }) => {
            const o = n.getMatrix();
            return fakeTransform([
                m[0] * o[0] + m[2] * o[1], m[1] * o[0] + m[3] * o[1],
                m[0] * o[2] + m[2] * o[3], m[1] * o[2] + m[3] * o[3],
                m[0] * o[4] + m[2] * o[5] + m[4], m[1] * o[4] + m[3] * o[5] + m[5],
            ]);
        },
    };
    return self;
}

interface ShapeOptions {
    rotateX?: number;
    rotateY?: number;
    perspective?: number;
    backdropBlur?: number;
    /** The shape's own local-to-absolute affine, in Matrix2D order. */
    absolute?: readonly number[];
    /** A parent group carrying a `_warp`, and its own absolute affine. */
    parent?: { warp?: unknown; absolute?: readonly number[] };
    /** The paint, which decides whether cells overlap or abut. */
    fill?: string;
    shadow?: boolean;
    blur?: number;
}

/** Just enough Konva.Shape for the wrapper to read. */
function fakeShape(options: ShapeOptions = {}) {
    const attrs: Record<string, unknown> = {
        [ROTATE_X_ATTR]: options.rotateX ?? 0,
        [ROTATE_Y_ATTR]: options.rotateY ?? 0,
        [PERSPECTIVE_ATTR]: options.perspective ?? 800,
        _backdropBlur: options.backdropBlur ?? 0,
        _blur: options.blur ?? 0,
    };
    const parentAttrs: Record<string, unknown> = {};
    if (options.parent?.warp !== undefined) parentAttrs[WARP_ATTR] = options.parent.warp;
    const parent = options.parent
        ? {
            getAttr: (key: string) => parentAttrs[key],
            getAbsoluteTransform: () => fakeTransform(options.parent!.absolute ?? [1, 0, 0, 1, 0, 0]),
            getParent: () => null,
        }
        : null;

    return {
        attrs,
        getAttr: (key: string) => attrs[key],
        setAttr: (key: string, value: unknown) => { attrs[key] = value; },
        getParent: () => parent,
        getAbsoluteTransform: () => fakeTransform(options.absolute ?? [1, 0, 0, 1, 0, 0]),
        getSelfRect: () => ({ x: -100, y: -50, width: 200, height: 100 }),
        offsetX: () => 0,
        offsetY: () => 0,
        hasStroke: () => false,
        hasShadow: () => options.shadow ?? false,
        // Opaque unless a test says otherwise, so cells overlap by default and
        // the seam assertions read against the case that has one.
        fill: () => options.fill ?? '#ffffff',
        fillLinearGradientColorStops: () => [],
        fillRadialGradientColorStops: () => [],
        strokeWidth: () => 0,
        shadowBlur: () => 0,
        shadowOffsetX: () => 0,
        shadowOffsetY: () => 0,
    };
}

/**
 * jsdom gives no 2D context, so the buffer is supplied here.
 *
 * Recorded when the context is asked for rather than when the canvas is made:
 * the module keeps one scratch canvas for the life of the process, so a canvas
 * built by the first test that needs one is the canvas every later test gets,
 * and counting creations would see nothing after that. Which is the point of the
 * scratch canvas, and is asserted at the end.
 */
let buffers: ReturnType<typeof fakeNativeContext>[];
let sizes: Array<{ width: number; height: number }>;
let canvasesMade: number;

beforeEach(() => {
    buffers = [];
    sizes = [];
    canvasesMade = 0;
    const original = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
        const element = original(tag) as HTMLElement;
        if (tag !== 'canvas') return element;
        canvasesMade += 1;
        const context = fakeNativeContext();
        (element as unknown as { getContext: () => unknown }).getContext = () => {
            buffers.push(context);
            const canvas = element as HTMLCanvasElement;
            sizes.push({ width: canvas.width, height: canvas.height });
            return context;
        };
        return element;
    }) as typeof document.createElement);
});

afterEach(() => {
    vi.restoreAllMocks();
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const run = (wrapped: (c: any, s: any) => void, ctx: unknown, shape: unknown) =>
    wrapped(ctx as Konva.Context, shape as Konva.Shape);

describe('withPerspective', () => {
    it('hands an untilted object straight through, on its own context', () => {
        // The fast path every object in an ordinary scene takes on every frame.
        const seen: unknown[] = [];
        const wrapped = withPerspective(ctx => { seen.push(ctx._context); });
        const ctx = fakeKonvaContext();
        const before = ctx._context;

        run(wrapped, ctx, fakeShape());

        expect(seen).toEqual([before]);
        expect(before.drawn).toBe(0);
    });

    it('is not fooled by float dust into rasterising a flat object', () => {
        const seen: unknown[] = [];
        const wrapped = withPerspective(ctx => { seen.push(ctx._context); });
        const ctx = fakeKonvaContext();

        run(wrapped, ctx, fakeShape({ rotateX: 1e-15, rotateY: -1e-15 }));

        expect(seen).toEqual([ctx._context]);
    });

    it('rasterises a tilted object into a buffer and draws it back', () => {
        let drawnInto: unknown = null;
        const wrapped = withPerspective(ctx => { drawnInto = ctx._context; });
        const ctx = fakeKonvaContext();
        const real = ctx._context;

        run(wrapped, ctx, fakeShape({ rotateX: 35 }));

        // The scene function drew into the flat buffer, not onto the canvas.
        expect(drawnInto).not.toBe(real);
        expect(drawnInto).toBe(buffers[0]);
        // The mesh was assembled on the second scratch, as clipped pieces...
        expect(buffers).toHaveLength(2);
        expect(buffers[1].drawn).toBeGreaterThan(0);
        // ...and the layer received the finished picture exactly once, whole.
        expect(real.drawn).toBe(1);
        expect(real.clips).toBe(0);
    });

    it('puts the real context back when the rasterise is done', () => {
        const wrapped = withPerspective(() => { });
        const ctx = fakeKonvaContext();
        const real = ctx._context;

        run(wrapped, ctx, fakeShape({ rotateY: 40 }));

        expect(ctx._context).toBe(real);
    });

    it('puts the real context back even when the scene function throws', () => {
        // Left swapped, every later draw on this layer would land in the buffer
        // and the canvas would simply stop updating.
        const wrapped = withPerspective(() => { throw new Error('boom'); });
        const ctx = fakeKonvaContext();
        const real = ctx._context;

        expect(() => run(wrapped, ctx, fakeShape({ rotateY: 40 }))).toThrow('boom');
        expect(ctx._context).toBe(real);
    });

    it('stands the backdrop blur down for the rasterise, and restores it', () => {
        let duringDraw: unknown = 'unset';
        const wrapped = withPerspective((_ctx, shape) => {
            duringDraw = shape.getAttr('_backdropBlur');
        });
        const shape = fakeShape({ rotateX: 30, backdropBlur: 24 });

        run(wrapped, fakeKonvaContext(), shape);

        // It samples the layer canvas through the live transform, and inside the
        // buffer both of those describe somewhere else entirely.
        expect(duringDraw).toBe(0);
        expect(shape.getAttr('_backdropBlur')).toBe(24);
    });

    it('carries the shadow into the buffer and off the canvas', () => {
        const wrapped = withPerspective(() => { });
        const ctx = fakeKonvaContext();
        const real = ctx._context;
        const shadow = real.shadowColor;

        run(wrapped, ctx, fakeShape({ rotateX: 30 }));

        // Drawn once, into the buffer...
        expect(buffers[0].shadowColor).toBe(shadow);
        expect(buffers[0].shadowBlur).toBe(4);
        // ...and not again from the buffer's own silhouette.
        expect(real.shadowColor).toBe('rgba(0,0,0,0)');
        expect(real.shadowBlur).toBe(0);
    });

    it('rasterises opaque, so the object composites once as a whole', () => {
        const wrapped = withPerspective(() => { });
        run(wrapped, fakeKonvaContext(), fakeShape({ rotateY: 30 }));
        expect(buffers[0].globalAlpha).toBe(1);
    });

    it('assembles the mesh off the layer for an ordinary opaque object too', () => {
        // Staging used to be reserved for alpha and blend modes; it is now the
        // only path, because it is also what keeps the seams sub-pixel and
        // antialiases the silhouette once at the blit.
        const ctx = fakeKonvaContext({ alpha: 1, composite: 'source-over' });
        run(withPerspective(() => { }), ctx, fakeShape({ rotateX: 40 }));

        expect(buffers).toHaveLength(2);
        expect(ctx._context.drawn).toBe(1);
        expect(ctx._context.clips).toBe(0);
    });

    it('assembles the mesh at full opacity when the object is transparent', () => {
        // Konva puts the node's alpha on the context BEFORE calling the scene
        // function, so cells composited on the layer would each carry it; on
        // the scratch it is applied exactly once, at the blit.
        const ctx = fakeKonvaContext({ alpha: 0.5 });
        run(withPerspective(() => { }), ctx, fakeShape({ rotateX: 40 }));

        expect(buffers).toHaveLength(2);
        const [flat, mesh] = buffers;
        expect(mesh.globalAlpha).toBe(1);
        expect(mesh.globalCompositeOperation).toBe('source-over');
        expect(flat.drawn).toBe(0);
        expect(ctx._context.drawn).toBe(1);
        expect(ctx._context.clips).toBe(0);
    });

    it('assembles the mesh off the layer when a blend mode is in play', () => {
        // A `multiply` object would darken wherever two cells met.
        const ctx = fakeKonvaContext({ alpha: 1, composite: 'multiply' });
        run(withPerspective(() => { }), ctx, fakeShape({ rotateY: 40 }));

        expect(buffers).toHaveLength(2);
        expect(ctx._context.drawn).toBe(1);
    });

    it('leaves the layer to apply the alpha and blend mode itself', () => {
        // The single blit has to carry them, so they must still be set.
        const ctx = fakeKonvaContext({ alpha: 0.5, composite: 'screen' });
        run(withPerspective(() => { }), ctx, fakeShape({ rotateX: 40 }));

        expect(ctx._context.globalAlpha).toBe(0.5);
        expect(ctx._context.globalCompositeOperation).toBe('screen');
    });

    it('answers a hit pass with the projected outline instead of the mesh', () => {
        const inner = vi.fn();
        const wrapped = withPerspective(inner);
        const ctx = fakeKonvaContext({ hit: true });

        run(wrapped, ctx, fakeShape({ rotateX: 45 }));

        // A hit colour is matched exactly and at full alpha; the mesh feathers
        // its edges, so it must not be what answers a click.
        expect(inner).not.toHaveBeenCalled();
        expect(ctx.filled).toBe(1);
        expect(ctx.traced).toHaveLength(4);
        expect(buffers).toHaveLength(0);
    });

    it('traces a hit outline that is actually warped, not the plain box', () => {
        const wrapped = withPerspective(() => { });
        const ctx = fakeKonvaContext({ hit: true });

        run(wrapped, ctx, fakeShape({ rotateX: 45 }));

        const [topLeft, topRight, bottomRight, bottomLeft] = ctx.traced;
        // The top edge has receded, so it is shorter than the bottom one.
        expect(topRight[0] - topLeft[0]).toBeLessThan(bottomRight[0] - bottomLeft[0]);
    });

    it('cuts a stronger tilt into more pieces than a weaker one', () => {
        // The pieces land on the mesh scratch now, and that context is one
        // module-level object whose counters accumulate across runs — so the
        // comparison is between per-run deltas, not totals.
        const wrapped = withPerspective(() => { });
        const meshDrawn = () => buffers[buffers.length - 1].drawn;

        run(wrapped, fakeKonvaContext(), fakeShape({ rotateX: 10 }));
        const afterWeak = meshDrawn();
        run(wrapped, fakeKonvaContext(), fakeShape({ rotateX: 10 }));
        const weakDelta = meshDrawn() - afterWeak;
        run(wrapped, fakeKonvaContext(), fakeShape({ rotateX: 70 }));
        const strongDelta = meshDrawn() - afterWeak - weakDelta;

        expect(strongDelta).toBeGreaterThan(weakDelta);
    });

    it('rasterises the flat object finer when the projection magnifies it', () => {
        // Text and path shapes are rasterised INTO the buffer, so whatever
        // resolution it is given is the resolution their edges are drawn at,
        // once, before being stretched. A buffer cut to the object's own size
        // hands a three-times-magnified near edge a third of the pixels it is
        // drawn with, and a glyph edge becomes a staircase.
        const wrapped = withPerspective(() => { });

        // Two scratches answer per run now — the flat buffer first, then the
        // mesh — so the flat one is every even entry.
        run(wrapped, fakeKonvaContext(), fakeShape({ rotateX: 5 }));
        const gentle = sizes[0];

        run(wrapped, fakeKonvaContext(), fakeShape({ rotateX: 75 }));
        const steep = sizes[2];

        expect(steep.width).toBeGreaterThan(gentle.width);
        expect(steep.height).toBeGreaterThan(gentle.height);
    });

    it('does not blow the buffer up beyond what the boost is allowed', () => {
        // The area grows with the square of the boost, so it is held to a
        // ceiling however extreme the tilt.
        const wrapped = withPerspective(() => { });
        run(wrapped, fakeKonvaContext(), fakeShape({ rotateX: 89, rotateY: 89, perspective: 100 }));
        const buffer = sizes[0];

        // Four times the flat draw on a side at the very most. The flat draw is
        // the 200 x 100 self rect padded a unit each side by `drawnRect`, at a
        // context scale of 2, and the ceiling can add one more pixel.
        expect(buffer.width).toBeLessThanOrEqual((200 + 2) * 2 * 4 + 1);
        expect(buffer.height).toBeLessThanOrEqual((100 + 2) * 2 * 4 + 1);
        expect(buffer.width * buffer.height).toBeLessThanOrEqual(8_000_000);
    });

    it('asks for no extra resolution when nothing is magnified', () => {
        // Pivoted clear above the object and tipped forward, every point of it
        // recedes and the projection only ever shrinks. Sharpening nothing at
        // the price of a nine-times-larger buffer is not a trade.
        const wrapped = withPerspective(() => { });
        const shape = fakeShape({ rotateX: -50 });
        // Clear of the padded rect, not merely on its edge: a pivot level with
        // the top leaves the one unit of padding above it magnifying, and the
        // buffer does grow by that much.
        shape.offsetY = () => -60;
        run(wrapped, fakeKonvaContext(), shape);

        // The flat size: a 200 x 100 self rect, padded a unit each side by
        // `drawnRect`, at a context scale of 2.
        expect(sizes[0]).toEqual({ width: 404, height: 204 });
    });

    it('reuses one scratch canvas across draws rather than allocating per frame', () => {
        // By now an earlier test has already made the one canvas this module
        // will ever make. Three more draws must not make another.
        const wrapped = withPerspective(() => { });
        run(wrapped, fakeKonvaContext(), fakeShape({ rotateX: 30 }));
        run(wrapped, fakeKonvaContext(), fakeShape({ rotateX: 31 }));
        run(wrapped, fakeKonvaContext(), fakeShape({ rotateX: 32 }));

        // Two contexts asked for per run — flat and mesh — from zero canvases made.
        expect(buffers).toHaveLength(6);
        expect(canvasesMade).toBe(0);
    });
});

/** Perpendicular distance each edge of a triangle moved outward. */
function edgeMovement(
    before: readonly [Point, Point, Point],
    after: readonly [Point, Point, Point],
): number[] {
    const moved: number[] = [];
    for (let i = 0; i < 3; i += 1) {
        const a = before[i];
        const b = before[(i + 1) % 3];
        const opposite = before[(i + 2) % 3];
        const ex = b.x - a.x;
        const ey = b.y - a.y;
        const len = Math.hypot(ex, ey);
        let nx = ey / len;
        let ny = -ex / len;
        // The normal has to point away from the triangle.
        if ((opposite.x - a.x) * nx + (opposite.y - a.y) * ny > 0) { nx = -nx; ny = -ny; }
        const first = (after[i].x - a.x) * nx + (after[i].y - a.y) * ny;
        const second = (after[(i + 1) % 3].x - a.x) * nx + (after[(i + 1) % 3].y - a.y) * ny;
        // Both endpoints of an edge move by the same perpendicular amount under
        // a correct offset, so either would do; the mean catches it if they do not.
        expect(first).toBeCloseTo(second, 9);
        moved.push((first + second) / 2);
    }
    return moved;
}

describe('grow', () => {
    // Shapes a mesh cell actually takes: half of a wide cell, half of a tall one,
    // and the sliver a steep tilt squeezes a row into.
    const TRIANGLES: Record<string, [Point, Point, Point]> = {
        'cell half': [{ x: 0, y: 0 }, { x: 12.5, y: 0 }, { x: 12.5, y: 6.25 }],
        'wide half': [{ x: 0, y: 0 }, { x: 25, y: 0 }, { x: 25, y: 3 }],
        sliver: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 1 }],
        equilateral: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 5, y: 8.66 }],
    };

    it('moves every edge outward by exactly the amount asked for', () => {
        // The property the seam fix rests on. A radial push from the centroid —
        // which this replaced — delivers only `amount * r / R`: half on an
        // equilateral, about a third on a cell half, and 0.006 of it on the
        // sliver. That shortfall is what let the background through.
        for (const [name, tri] of Object.entries(TRIANGLES)) {
            const grown = grow(tri[0], tri[1], tri[2], 0.75);
            for (const moved of edgeMovement(tri, grown)) {
                expect(moved, name).toBeCloseTo(0.75, 9);
            }
        }
    });

    it('holds regardless of winding', () => {
        const [a, b, c] = TRIANGLES['cell half'];
        const reversed: [Point, Point, Point] = [c, b, a];
        for (const moved of edgeMovement(reversed, grow(c, b, a, 0.5))) {
            expect(moved).toBeCloseTo(0.5, 9);
        }
    });

    it('makes neighbouring cells overlap rather than merely meet', () => {
        // Two triangles sharing the edge x = 10, grown towards each other.
        const left = grow({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 8 }, 0.75);
        const right = grow({ x: 10, y: 0 }, { x: 20, y: 0 }, { x: 10, y: 8 }, 0.75);
        const leftReach = Math.max(...left.map(p => p.x));
        const rightReach = Math.min(...right.map(p => p.x));
        expect(leftReach - rightReach).toBeGreaterThan(1);
    });

    it('grows, never shrinks', () => {
        for (const tri of Object.values(TRIANGLES)) {
            const grown = grow(tri[0], tri[1], tri[2], 0.75);
            const areaOf = (t: readonly Point[]) =>
                Math.abs((t[1].x - t[0].x) * (t[2].y - t[0].y) - (t[2].x - t[0].x) * (t[1].y - t[0].y)) / 2;
            expect(areaOf(grown)).toBeGreaterThan(areaOf(tri));
        }
    });

    it('hands back a collapsed triangle untouched rather than scaling by infinity', () => {
        // No interior means no incircle to grow, and the factor would divide by
        // nought. The mesh refuses such a cell anyway; this keeps the arithmetic
        // from producing a number that looks like one.
        const flat: [Point, Point, Point] = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }];
        expect(grow(flat[0], flat[1], flat[2], 0.75)).toEqual(flat);

        const point: [Point, Point, Point] = [{ x: 3, y: 3 }, { x: 3, y: 3 }, { x: 3, y: 3 }];
        expect(grow(point[0], point[1], point[2], 0.75)).toEqual(point);
    });
});

describe('localBleed', () => {
    /**
     * A device pixel is worth `1 / sigmaMin` local units in the direction the
     * transform squeezes hardest, so this is the whole promise of the
     * conversion: whatever the transform, the bleed lands as at least
     * CELL_BLEED_PX on screen.
     */
    const CELL_BLEED_PX = 0.75;

    /** The smallest singular value of a 2x2, in canvas [a, b, c, d] order. */
    const sigmaMin = (a: number, b: number, c: number, d: number) =>
        Math.abs(Math.hypot((a + d) / 2, (b - c) / 2) - Math.hypot((a - d) / 2, (b + c) / 2));

    const MATRICES: Record<string, [number, number, number, number]> = {
        identity: [1, 0, 0, 1],
        'zoomed out': [0.25, 0, 0, 0.25],
        'zoomed in': [4, 0, 0, 4],
        'rotated 30': [Math.cos(0.5236), Math.sin(0.5236), -Math.sin(0.5236), Math.cos(0.5236)],
        'uneven scale': [3, 0, 0, 0.5],
        // The ones the old formula got wrong: both column norms stay at 1 while
        // the transform genuinely squeezes one direction right down.
        'skewX 45': [1, 0, 1, 1],
        'skewX 60': [1, 0, Math.tan(1.0472), 1],
        'skewX 75': [1, 0, Math.tan(1.309), 1],
        'skewed and rotated': [0.9, 0.6, 1.4, 1.1],
        mirrored: [-2, 0, 0, 2],
    };

    it('always converts to at least the bleed it was asked for', () => {
        for (const [name, [a, b, c, d]] of Object.entries(MATRICES)) {
            const s = sigmaMin(a, b, c, d);
            expect(localBleed(s) * s, name).toBeGreaterThanOrEqual(CELL_BLEED_PX - 1e-12);
        }
    });

    it('is what the column-norm form failed to do under skew', () => {
        // The formula this replaced divided by the smaller column norm. Under a
        // 75 degree skew that norm is still 1 while the true squeeze is 0.251,
        // so the overlap landed at a third of what the seam needs and the
        // lattice came back.
        const [a, b, c, d] = MATRICES['skewX 75'];
        const columnNorm = Math.min(Math.hypot(a, b), Math.hypot(c, d));
        const s = sigmaMin(a, b, c, d);

        expect(columnNorm).toBeCloseTo(1, 6);
        expect(s).toBeLessThan(0.3);
        // What the old formula would have delivered on screen:
        expect((CELL_BLEED_PX / columnNorm) * s).toBeLessThan(CELL_BLEED_PX / 2);
        // What this one delivers:
        expect(localBleed(s) * s).toBeGreaterThanOrEqual(CELL_BLEED_PX - 1e-12);
    });

    it('answers finitely for a transform that has collapsed', () => {
        expect(Number.isFinite(localBleed(0))).toBe(true);
        expect(Number.isFinite(localBleed(-1))).toBe(true);
    });
});

describe('withPerspective through a tilted group', () => {
    /** A group's map, stated in the group's own child space. */
    const GROUP_WARP = tiltHomography(makePerspective(35, -20, 800)!, { x: 0, y: 0 });
    /** The child's own local-to-absolute affine: moved, turned and scaled. */
    const CHILD: readonly number[] = [
        1.4 * Math.cos(0.4), 1.4 * Math.sin(0.4),
        -1.4 * Math.sin(0.4), 1.4 * Math.cos(0.4),
        80, -40,
    ];

    it('warps a child that has no tilt of its own', () => {
        // This is the whole feature: a group has no scene function, so the group
        // never warps anything. Its children do, on its behalf.
        const ctx = fakeKonvaContext();
        run(withPerspective(() => { }), ctx, fakeShape({
            parent: { warp: GROUP_WARP },
        }));

        // Warped like any tilted draw: assembled on the scratches, one blit.
        expect(ctx._context.drawn).toBe(1);
        expect(buffers).toHaveLength(2);
    });

    it('leaves a child flat under a group whose map does nothing', () => {
        const ctx = fakeKonvaContext();
        const inner = vi.fn();
        run(withPerspective(inner), ctx, fakeShape({
            parent: { warp: IDENTITY_HOMOGRAPHY },
        }));

        expect(inner).toHaveBeenCalledOnce();
        expect(ctx._context.drawn).toBe(0);
    });

    it('leaves a child flat when no ancestor states a map at all', () => {
        const ctx = fakeKonvaContext();
        const inner = vi.fn();
        run(withPerspective(inner), ctx, fakeShape({ parent: {} }));

        expect(inner).toHaveBeenCalledOnce();
        expect(ctx._context.drawn).toBe(0);
    });

    it('carries the group map into the child frame by conjugation', () => {
        // The hit pass traces the projected outline, so it reports exactly which
        // map the draw settled on. It must be the group's map conjugated through
        // the child's own transform -- anything else and every child of a tilted
        // group lands somewhere the group did not put it.
        const ctx = fakeKonvaContext({ hit: true });
        run(withPerspective(() => { }), ctx, fakeShape({
            absolute: CHILD,
            parent: { warp: GROUP_WARP },
        }));

        const expected = planProjection(
            conjugateHomography(CHILD as unknown as Parameters<typeof conjugateHomography>[0], GROUP_WARP),
            { x: -100, y: -50, width: 200, height: 100 },
        ).quad;

        expect(ctx.traced).toHaveLength(4);
        ctx.traced.forEach(([x, y], i) => {
            expect(x).toBeCloseTo(expected[i].x, 9);
            expect(y).toBeCloseTo(expected[i].y, 9);
        });
    });

    it('composes a child tilt with its group tilt rather than choosing one', () => {
        const ctx = fakeKonvaContext({ hit: true });
        run(withPerspective(() => { }), ctx, fakeShape({
            rotateX: 25,
            parent: { warp: GROUP_WARP },
        }));

        const ownMap = tiltHomography(makePerspective(25, 0, 800)!, { x: 0, y: 0 });
        const expected = planProjection(
            multiplyHomography(
                conjugateHomography([1, 0, 0, 1, 0, 0], GROUP_WARP),
                ownMap,
            ),
            { x: -100, y: -50, width: 200, height: 100 },
        ).quad;

        ctx.traced.forEach(([x, y], i) => {
            expect(x).toBeCloseTo(expected[i].x, 9);
            expect(y).toBeCloseTo(expected[i].y, 9);
        });

        // And it is genuinely both: neither tilt alone lands here.
        const groupOnly = planProjection(GROUP_WARP, { x: -100, y: -50, width: 200, height: 100 }).quad;
        expect(Math.abs(ctx.traced[0][0] - groupOnly[0].x)).toBeGreaterThan(1e-6);
    });
});

describe('a child of a tilted group lands where the group would have put it', () => {
    /**
     * The property the whole design turns on, stated as an observable.
     *
     * A group never warps anything — it has no scene function. If this holds,
     * that does not matter: a corner of the child, drawn through the child's own
     * map and then through the transform Konva puts on the context, arrives at
     * the point the group's own map would have sent it to. If it did not hold,
     * every child of a tilted group would sit somewhere the group did not put it.
     */
    it('agrees with warping the group whole, corner for corner', () => {
        const scene: SceneObject[] = [
            { id: 'g', type: 'group', props: { x: 150, y: 100, pivotX: 150, pivotY: 100, perspectiveEnabled: true, rotateX: 38, rotateY: -22 } as ObjectProps },
            { id: 'a', type: 'box', props: { x: 100, y: 100, width: 100, height: 100, groupId: 'g' } as ObjectProps },
            { id: 'b', type: 'box', props: { x: 200, y: 100, width: 100, height: 100, groupId: 'g' } as ObjectProps },
        ];
        // The map the group publishes, built exactly as the app builds it.
        const warp = groupWarp(scene, scene[0])!;
        expect(warp).not.toBeNull();

        // A child moved, turned and scaled inside that group.
        const angle = 0.33;
        const child: readonly number[] = [
            1.25 * Math.cos(angle), 1.25 * Math.sin(angle),
            -1.25 * Math.sin(angle), 1.25 * Math.cos(angle),
            120, 60,
        ];
        const throughChild = (p: { x: number; y: number }) => ({
            x: child[0] * p.x + child[2] * p.y + child[4],
            y: child[1] * p.x + child[3] * p.y + child[5],
        });

        const ctx = fakeKonvaContext({ hit: true });
        run(withPerspective(() => { }), ctx, fakeShape({ absolute: child, parent: { warp } }));

        // The corners of the child's own box, in its own coordinates.
        const own = [
            { x: -100, y: -50 }, { x: 100, y: -50 }, { x: 100, y: 50 }, { x: -100, y: 50 },
        ];
        expect(ctx.traced).toHaveLength(4);

        own.forEach((corner, i) => {
            // Where the group's map puts that corner, working in group space.
            const truth = applyHomography(warp, throughChild(corner))!;
            // Where this draw actually puts it: our map, then Konva's transform.
            const drawn = throughChild({ x: ctx.traced[i][0], y: ctx.traced[i][1] });
            expect(drawn.x).toBeCloseTo(truth.x, 6);
            expect(drawn.y).toBeCloseTo(truth.y, 6);
        });
    });
});

describe('withPerspective turning about an anchor', () => {
    it('turns about the node origin when no anchor is stated', () => {
        // The pivot every existing document has. The hit pass reports the map
        // the draw settled on, so the projected outline names it.
        const ctx = fakeKonvaContext({ hit: true });
        run(withPerspective(() => { }), ctx, fakeShape({ rotateX: 45 }));

        const expected = planTilt(
            makePerspective(45, 0, 800)!,
            { x: -100, y: -50, width: 200, height: 100 },
            { x: 0, y: 0 },
        ).quad;
        ctx.traced.forEach(([x, y], i) => {
            expect(x).toBeCloseTo(expected[i].x, 9);
            expect(y).toBeCloseTo(expected[i].y, 9);
        });
    });

    it('adds the anchor to the node origin rather than replacing it', () => {
        // The attribute carries a displacement, not a finished pivot: the node
        // keeps the last word on where its own origin is.
        const ctx = fakeKonvaContext({ hit: true });
        const shape = fakeShape({ rotateX: 45 });
        shape.offsetX = () => 30;
        shape.offsetY = () => -20;
        shape.attrs[TILT_ANCHOR_ATTR] = { x: 10, y: 5 };
        run(withPerspective(() => { }), ctx, shape);

        const expected = planTilt(
            makePerspective(45, 0, 800)!,
            { x: -100, y: -50, width: 200, height: 100 },
            { x: 40, y: -15 },
        ).quad;
        ctx.traced.forEach(([x, y], i) => {
            expect(x).toBeCloseTo(expected[i].x, 9);
            expect(y).toBeCloseTo(expected[i].y, 9);
        });
    });

    it('holds the anchored point still while the angle changes', () => {
        // The whole of anchored 3D: no position is compensated, the chosen point
        // simply is not moved by the map.
        const anchor = { x: 0, y: 50 };
        for (const angle of [10, 40, 70]) {
            const ctx = fakeKonvaContext({ hit: true });
            const shape = fakeShape({ rotateX: angle });
            shape.attrs[TILT_ANCHOR_ATTR] = anchor;
            run(withPerspective(() => { }), ctx, shape);

            // The bottom edge is the anchored one, so its two corners keep their
            // authored y whatever the tilt does.
            expect(ctx.traced[2][1]).toBeCloseTo(50, 6);
            expect(ctx.traced[3][1]).toBeCloseTo(50, 6);
        }
    });
});

describe('the supersampled mesh assembly', () => {
    /** The quad's area in the object's own units, read off the hit-pass trace. */
    const quadArea = (options: Parameters<typeof fakeShape>[0]) => {
        const ctx = fakeKonvaContext({ hit: true });
        run(withPerspective(() => { }), ctx, fakeShape(options));
        let sum = 0;
        for (let i = 0; i < ctx.traced.length; i += 1) {
            const [x1, y1] = ctx.traced[i];
            const [x2, y2] = ctx.traced[(i + 1) % ctx.traced.length];
            sum += x1 * y2 - x2 * y1;
        }
        return Math.abs(sum) / 2;
    };

    it('assembles finer than the screen, so the seams land sub-pixel', () => {
        // The context scale is 2, so the object's ~202-unit padded span is ~404
        // device pixels. A screen-resolution assembly would be about that wide;
        // a supersampled one is a multiple of it.
        run(withPerspective(() => { }), fakeKonvaContext(), fakeShape({ rotateX: 40 }));
        const mesh = sizes[1];
        expect(mesh.width).toBeGreaterThan(404 * 2);
        expect(mesh.height).toBeGreaterThan(204 * 1.5);
    });

    it('holds the assembly to the pixel budget however large the object', () => {
        // The budget is meant to bite the supersample, not the picture: a large
        // object drops towards screen resolution rather than losing area.
        const huge = fakeKonvaContext();
        // Context scale 2 over a 200x100 self rect is modest; the boosted flat
        // buffer plus 3x mesh on a steep tilt is what pushes towards the cap.
        run(withPerspective(() => { }), huge, fakeShape({ rotateX: 75, perspective: 200 }));
        const mesh = sizes[sizes.length - 1];
        expect(mesh.width * mesh.height).toBeLessThanOrEqual(8_000_000);
        expect(mesh.width).toBeLessThanOrEqual(4096);
        expect(mesh.height).toBeLessThanOrEqual(4096);
    });

    it('still overlaps its cells, which is what closes the hairline seam', () => {
        // The bleed did not go away — it moved onto the scratch, where a
        // supersampled pixel is a third of a device one. The clipped area of
        // the cells therefore still exceeds the quad they tile.
        //
        // As a per-run delta: the scratch context is one module-level object
        // whose counters accumulate, and against the running total any single
        // quad would pass without saying anything.
        run(withPerspective(() => { }), fakeKonvaContext(), fakeShape({ rotateX: 45 }));
        const mesh = buffers[buffers.length - 1];
        const before = mesh.clipArea;
        run(withPerspective(() => { }), fakeKonvaContext(), fakeShape({ rotateX: 45 }));
        expect(mesh.clipArea - before).toBeGreaterThan(quadArea({ rotateX: 45 }));
    });
});

describe('the object blur rides the blit, not the mesh', () => {
    it('is held back from the rasterise and restored afterwards', () => {
        // Inside the buffer the blur's filter radius does not survive the
        // pipeline's resolution changes, and its feathered pixels are what the
        // seams chew on — so the scene function must see no blur there.
        let duringDraw: unknown = 'unset';
        const shape = fakeShape({ rotateX: 40, blur: 12 });
        run(withPerspective((_ctx, s) => { duringDraw = s.getAttr('_blur'); }),
            fakeKonvaContext(), shape);

        expect(duringDraw).toBe(0);
        expect(shape.getAttr('_blur')).toBe(12);
    });

    it('applies the blur exactly once, to the finished picture', () => {
        const ctx = fakeKonvaContext();
        run(withPerspective(() => { }), ctx, fakeShape({ rotateX: 40, blur: 12 }));

        // The layer's one blit carried the filter...
        expect(ctx._context.filters).toHaveLength(1);
        expect(ctx._context.filters[0]).toContain('blur(');
        // ...and was restored, so the next thing Konva draws is not blurred.
        expect(ctx._context.filter).toBe('none');
    });

    it('draws the mesh cells sharp — the blur is not per cell', () => {
        // A filter on the scratch would blur each cell separately and turn
        // every boundary into a soft-edged seam of its own.
        const before = buffers.length && buffers[buffers.length - 1].filters
            ? buffers[buffers.length - 1].filters.length : 0;
        run(withPerspective(() => { }), fakeKonvaContext(), fakeShape({ rotateX: 40, blur: 12 }));
        const mesh = buffers[buffers.length - 1];
        for (const filter of mesh.filters.slice(before)) {
            expect(filter).toBe('none');
        }
        expect(mesh.filters.length).toBeGreaterThan(before);
    });

    it('leaves an unblurred object exactly as it was', () => {
        const ctx = fakeKonvaContext();
        run(withPerspective(() => { }), ctx, fakeShape({ rotateX: 40 }));
        expect(ctx._context.filters).toEqual(['none']);
    });
});

describe('viewport culling', () => {
    it('draws nothing at all for an object entirely off screen', () => {
        // The cheapest frame there is: no rasterise, no mesh, no blit.
        const ctx = fakeKonvaContext();
        ctx._context.canvas = { width: 60, height: 60 };
        ctx._context.getTransform = () => ({ a: 2, b: 0, c: 0, d: 2, e: -5000, f: 0 });
        const inner = vi.fn();

        run(withPerspective(inner), ctx, fakeShape({ rotateX: 40 }));

        expect(inner).not.toHaveBeenCalled();
        expect(ctx._context.drawn).toBe(0);
        expect(buffers).toHaveLength(0);
    });

    it('rasterises only the slice a deep zoom leaves on screen', () => {
        // Zoomed to 20x with a 200-pixel canvas, a sliver of the object's
        // 202-unit span is visible. The buffer used to cover all of it at the
        // per-side cap — sixteen million pixels a frame; now it covers the
        // window round the sliver.
        const ctx = fakeKonvaContext();
        ctx._context.canvas = { width: 200, height: 200 };
        ctx._context.getTransform = () => ({ a: 20, b: 0, c: 0, d: 20, e: 1000, f: 500 });

        run(withPerspective(() => { }), ctx, fakeShape({ rotateX: 40 }));

        expect(ctx._context.drawn).toBe(1);
        const flat = sizes[0];
        // The full object at this zoom would hit the 4096 per-side cap.
        expect(flat.width).toBeLessThan(2000);
        expect(flat.width).toBeGreaterThan(0);
    });

    it('spends its mesh cells on the visible part, not the whole object', () => {
        const meshDrawn = () => (buffers.length ? buffers[buffers.length - 1].drawn : 0);
        const wrapped = withPerspective(() => { });

        // Fully visible at ordinary zoom, measured as a delta.
        run(wrapped, fakeKonvaContext(), fakeShape({ rotateX: 55 }));
        const afterFull = meshDrawn();
        run(wrapped, fakeKonvaContext(), fakeShape({ rotateX: 55 }));
        const fullDelta = meshDrawn() - afterFull;

        // The same object, mostly off a small canvas at deep zoom.
        const sliver = fakeKonvaContext();
        sliver._context.canvas = { width: 200, height: 200 };
        sliver._context.getTransform = () => ({ a: 20, b: 0, c: 0, d: 20, e: 1000, f: 500 });
        const before = meshDrawn();
        run(wrapped, sliver, fakeShape({ rotateX: 55 }));
        const sliverDelta = meshDrawn() - before;

        expect(sliverDelta).toBeGreaterThan(0);
        expect(sliverDelta).toBeLessThan(fullDelta);
    });

    it('keeps the whole object when all of it is on screen', () => {
        // The generous default viewport: the window is the source, bit for bit,
        // so nothing about a fully visible draw changes.
        const ctx = fakeKonvaContext();
        run(withPerspective(() => { }), ctx, fakeShape({ rotateX: 5 }));
        // The padded 202 x 102 source at context scale 2 is the floor; the
        // gentle tilt's own detail boost may sit a hair above it. What culling
        // must never do is come in under it.
        expect(sizes[0].width).toBeGreaterThanOrEqual(404);
        expect(sizes[0].height).toBeGreaterThanOrEqual(204);
    });
});
