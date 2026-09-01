/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type Konva from 'konva';
import type { Point } from '@/engine/Types';
import { getNativeContext, isHitContext } from '../interaction/konvaHelpers';
import {
    applyBestImageScaling,
    getContextMinScale,
    getContextScale,
    withBlur,
    BLUR_CSS_FACTOR,
} from '../shape/canvasPath';
import {
    applyHomography,
    conjugateHomography,
    invertHomography,
    isIdentityHomography,
    makePerspective,
    multiplyHomography,
    planProjection,
    projectWith,
    projectedBounds,
    subdivisionCount,
    tiltHomography,
    type Homography,
    type ProjectionPlan,
    type Rect,
} from './perspective3d';
import type { Matrix2D } from './groupTransform';

/**
 * Draws an object through a perspective tilt, one small piece at a time.
 *
 * `perspective3d` works out where the object's plane lands; this puts it there.
 * Canvas 2D offers no projective transform — `setTransform` is six numbers and
 * therefore affine — so the object is rasterised flat into a buffer and the
 * buffer is drawn back through a mesh. Each cell carries its own affine, and
 * across a cell small enough the difference between that affine and the true
 * projection is below a pixel. Two triangles alone is the version everyone
 * writes first, and it is where the diagonal crease comes from.
 *
 * A wrapper in the same shape as `withMotionStreak`, and composed outside it,
 * so a smeared object's whole trail tilts as one picture rather than each tap
 * being warped on its own.
 */

/**
 * Node attributes the tilt arrives on.
 *
 * Attributes rather than closed-over props, for the reason the motion smear
 * uses one: React does not re-render during playback, scrubbing or export, and
 * `EditorSyncManager` writes straight to the node on every tick. A scene
 * function reading its React props would draw the frame the panel last rendered
 * and hold it for the whole of an export.
 */
export const ROTATE_X_ATTR = '_rotateX';
export const ROTATE_Y_ATTR = '_rotateY';
export const PERSPECTIVE_ATTR = '_perspective';

/**
 * Attribute the tilt's anchor arrives on, as a displacement from the node origin.
 *
 * Resolved by the layer that has the props, because working it out needs the
 * object's measured size and the same `SizeMeasure` the anchor marker and the
 * panel use — a scene function asking `getSelfRect` would sometimes get a
 * different box, and "top-left" would mean two places at once.
 *
 * A displacement rather than the finished pivot so the origin stays the node's
 * own business: the scene function reads the real `offsetX`/`offsetY` and adds
 * them, instead of this side recomputing per type what Konva already knows.
 *
 * Absent, or nought, means the node's own origin — where an unanchored tilt
 * turns, and what every existing document gets.
 */
export const TILT_ANCHOR_ATTR = '_tiltAnchor';

/**
 * Attribute a *group* publishes its own tilt on, as a ready-made matrix.
 *
 * A group is a `Konva.Container` and has no scene function, so there is nothing
 * on it to wrap — `Container.drawScene` only iterates children. Rather than warp
 * the container, the group states its map here and each descendant picks it up
 * and folds it into its own draw. Which is not a workaround but the better of
 * the two: every child keeps its own resolution, so text inside a tilted group
 * stays sharp instead of being rasterised once with the group and blown up; and
 * hit testing follows, because a shape replays its scene function onto the hit
 * canvas while `Container.drawHit` is a path of its own that never would.
 *
 * A matrix rather than three angles because the pivot is the group's, not the
 * child's, and a child would have no way to know it.
 */
export const WARP_ATTR = '_warp';

/**
 * Attribute the object's own blur arrives on — held back from the rasterise and
 * applied once, to the finished mesh, at the blit.
 *
 * Two reasons, and either alone would do. Drawn into the flat buffer, the blur
 * runs through a canvas `filter` whose pixel radius does not survive this
 * pipeline's resolution changes — the buffer is rasterised at up to four times
 * the screen and minified into the scratch, which shrank the visible blur
 * towards nothing. And a blur's feathered pixels are exactly what the mesh's
 * seams chew on: part-covered content is the one thing a cell boundary cannot
 * composite exactly, so a blurred object wore its whole mesh as a lattice.
 *
 * Applied at the blit instead, it is the same `withBlur` call on the same layer
 * context that a flat object uses — identical look, identical units — and it
 * low-passes the assembled picture as a whole, seams included, while the mesh
 * itself works on sharp, opaque content where its overlap is exact.
 */
const BLUR_ATTR = '_blur';

/**
 * Attribute the backdrop blur arrives on, which is zeroed for the rasterise.
 *
 * `renderBackdropBlur` samples the *layer* canvas and works out where to crop it
 * from the live context transform. Both of those are wrong inside the buffer:
 * the transform there describes the buffer, not the stage, so it would crop some
 * unrelated corner of the scene and paste it into the object. Sampling the
 * scene correctly through a projective warp is a genuinely different feature —
 * the region behind a tilted object is a trapezoid — so backdrop blur stands
 * down while an object is in 3D, the way it already stands down on the hit pass.
 */
const BACKDROP_BLUR_ATTR = '_backdropBlur';

/** Upper bound on either side of the buffer, in device pixels. Matches the shadow path. */
const MAX_BUFFER_PX = 4096;

/**
 * The most extra resolution the flat buffer may carry for a magnified edge.
 *
 * A tilt does not draw the object at its own size: the near edge is blown up by
 * the perspective divide, and a buffer cut to the object's own size hands that
 * edge a fraction of the pixels it is drawn with. On a photograph nobody
 * notices, because a photograph is already pixels. On text and on path shapes
 * everybody does — those are rasterised *into* the buffer, so the glyph edges
 * and the curves are drawn once, at whatever resolution the buffer was given,
 * and then stretched. That is the whole of the difference between an image
 * looking soft when it is tilted and a letter looking like a staircase.
 *
 * A ceiling rather than the full magnification, because the cost is quadratic
 * in both memory and fill: at four the buffer is sixteen times the pixels, and
 * every one of them is rasterised again on every frame of a drag. Ordinary
 * tilts never reach it — a turn of forty degrees on a normal object magnifies
 * by well under two, and there the boost is exact and cheap. It bites only on
 * the near-edge-on tilts, which are also the ones most in need of it, so it is
 * set high enough to leave those legible rather than merely better.
 */
const MAX_DETAIL_BOOST = 4;

/**
 * How much finer than the screen the mesh is assembled before the one blit down.
 *
 * The mesh's seams cannot be composited exactly at any resolution: two cells
 * sharing an antialiased boundary either overlap — a pixel painted twice, exact
 * on opaque content and up to 85 per cent too bright on a blur's faint edge — or
 * abut, two part-coverage edges adding up short, exact on faint content and a
 * quarter dark on opaque. Both were tried, each traded one lattice for the
 * other, and there is no compositing operator that closes the gap: clearing
 * before painting just moves the same antialiased edge onto the clear.
 *
 * What resolution *can* do is shrink the seam rather than fix it. Assembled at
 * three times the screen and blitted down once, a seam one scratch pixel wide
 * lands as a third of a device pixel at a third of the amplitude — the size
 * class of ordinary antialiasing error, on either kind of content. The same
 * single blit is also what antialiases the object's silhouette: one resample of
 * the finished picture, instead of thirty clip edges each feathering their own
 * piece of it at screen resolution.
 *
 * Three, because the cost is quadratic — nine times the fill of the assembly —
 * and the pixel budget below scales it back down where nine times does not fit.
 */
const MESH_SUPERSAMPLE = 3;

/**
 * Pixels the flat buffer may hold, which the boost is held to as well as the
 * per-side bound above. Four bytes each, so this is a scratch of about 32MB —
 * far more than any one object needs and far less than a boost of three would
 * take on a large one unchecked.
 */
const MAX_BUFFER_PIXELS = 8_000_000;

/**
 * How far every mesh cell edge is pushed outward, in device pixels.
 *
 * Canvas antialiases a clip edge, and two antialiased edges that merely abut do
 * not add up to full coverage: source-over composites a half-covered pixel onto
 * a half-covered pixel as three quarters, not one. The quarter that is missing
 * is the background, and it shows as a hairline along every cell boundary and
 * every triangle diagonal — a lattice drawn over the whole object.
 *
 * Closing it needs the neighbours to overlap by more than the width of that
 * antialiased band, which is about a pixel. At 0.75 each side of a boundary is
 * pushed 0.75 past it, so the overlap is one and a half pixels and the seam
 * cannot show through. The cost is that content within the overlap is the
 * cell's own affine carried a fraction of a pixel past where it was fitted,
 * which is far below anything visible.
 */
const CELL_BLEED_PX = 0.75;

/** Below this a cell has collapsed and its affine cannot be solved. */
const CELL_EPSILON = 1e-9;

/**
 * The bleed in the object's own units, given what one device pixel is worth.
 *
 * Exported so a test can hold the whole conversion to its one promise: that
 * `localBleed(s) * s` is never less than `CELL_BLEED_PX`, whatever transform `s`
 * came from. Divided by the *smallest* singular value, not by a column norm —
 * see `getContextMinScale`, which is where a skewed object was losing most of
 * its overlap and getting the seam lattice back.
 */
export function localBleed(minScale: number): number {
    return CELL_BLEED_PX / Math.max(CELL_EPSILON, minScale);
}

/** What Konva hands a scene function, and what this returns. */
type SceneDraw = (ctx: Konva.Context, shape: Konva.Shape) => void;

/**
 * Two scratch canvases for every perspective draw on the page.
 *
 * Shared rather than allocated per draw, and safe to share because these draws
 * never nest: a scene function draws one object and does not recurse into
 * another. The shadow path next door allocates a fresh canvas every frame, so
 * this is the same trade already accepted here, taken one step further.
 *
 * Two, because the mesh cannot be assembled on the canvas it is reading from —
 * and both are now touched on every tilted draw, the flat rasterise first and
 * the supersampled assembly after it.
 */
const FLAT_SLOT = 0;
const MESH_SLOT = 1;
const scratches: (HTMLCanvasElement | null)[] = [null, null];

function scratchCanvas(slot: number, width: number, height: number): HTMLCanvasElement | null {
    if (typeof document === 'undefined') return null;
    const canvas = scratches[slot] ??= document.createElement('canvas');
    // Assigning either dimension clears the canvas, which is wanted; assigning
    // an unchanged one still costs a reallocation, which is not.
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    return canvas;
}

/** Buffer scale for one axis: device resolution, capped so deep zoom cannot blow up memory. */
function clampBufferScale(scale: number, size: number): number {
    if (size <= 0) return 1;
    return Math.min(scale, MAX_BUFFER_PX / size);
}

/**
 * How much finer than the screen the flat buffer is drawn.
 *
 * Enough for the most magnified part of the projection, held to
 * `MAX_DETAIL_BOOST` and then to what the pixel budget allows — the area grows
 * with the square, so the budget is applied through a square root.
 */
function detailBoost(plan: ProjectionPlan, deviceWidth: number, deviceHeight: number): number {
    const wanted = Math.min(plan.magnify, MAX_DETAIL_BOOST);
    if (!(wanted > 1)) return 1;

    const flatPixels = Math.max(1, deviceWidth * deviceHeight);
    const affordable = Math.sqrt(MAX_BUFFER_PIXELS / flatPixels);
    return Math.max(1, Math.min(wanted, affordable));
}

/**
 * The object's drawn extent, not merely the box it declares.
 *
 * A stroke straddles the edge and a shadow lands beyond it. Both are drawn by
 * the scene function into the buffer, so a buffer cut to the self rect would
 * clip them off — and unlike a flat draw, where they simply spill onto the
 * layer, here the buffer *is* the object. The object's own blur is not in this
 * list because it is not in the buffer: it is applied to the finished mesh at
 * the blit, where a canvas filter spills past the drawn rect on its own.
 */
function drawnRect(shape: Konva.Shape): Rect {
    const self = shape.getSelfRect();
    const stroke = shape.hasStroke() ? shape.strokeWidth() : 0;
    const shadowBlur = shape.hasShadow() ? shape.shadowBlur() : 0;
    const shadowReach = shape.hasShadow()
        ? Math.max(Math.abs(shape.shadowOffsetX()), Math.abs(shape.shadowOffsetY()))
        : 0;

    const pad = Math.ceil(stroke / 2 + shadowBlur + shadowReach) + 1;
    return {
        x: self.x - pad,
        y: self.y - pad,
        width: self.width + pad * 2,
        height: self.height + pad * 2,
    };
}

/** Traces a projected quad as the current path. */
function traceQuad(ctx: Konva.Context, quad: ProjectionPlan['quad']): void {
    ctx.beginPath();
    ctx.moveTo(quad[0].x, quad[0].y);
    ctx.lineTo(quad[1].x, quad[1].y);
    ctx.lineTo(quad[2].x, quad[2].y);
    ctx.lineTo(quad[3].x, quad[3].y);
    ctx.closePath();
}

/**
 * Rasterises the object flat, at device resolution, into the shared buffer.
 *
 * The scene function is handed the same `Konva.Context` it would normally get,
 * with the native context underneath it swapped for the buffer's. That is what
 * makes this wrapper work for every object type without knowing what any of
 * them draw: `getNativeContext`, `fillStrokeShape`, the blur filter and the
 * corner-radius clip all follow the swap, because all of them go through that
 * one field.
 *
 * The paint state Konva put on the real context before calling us does *not*
 * follow, so the parts that matter are copied across. Shadows are copied
 * because Konva has already scaled them into device pixels and the buffer is at
 * device resolution, so they carry over unchanged. Opacity and the blend mode
 * are deliberately not: the buffer is drawn opaque and composited once, as a
 * whole, which is both cheaper and more correct than compositing every
 * primitive the object is made of.
 */
function rasterise(
    ctx: Konva.Context,
    shape: Konva.Shape,
    draw: SceneDraw,
    source: Rect,
    scaleX: number,
    scaleY: number,
    width: number,
    height: number,
): HTMLCanvasElement | null {
    const buffer = scratchCanvas(FLAT_SLOT, width, height);
    const target = buffer?.getContext('2d');
    if (!buffer || !target) return null;

    const real = getNativeContext(ctx);

    target.setTransform(1, 0, 0, 1, 0, 0);
    target.clearRect(0, 0, width, height);
    applyBestImageScaling(target);
    target.globalAlpha = 1;
    target.shadowColor = real.shadowColor;
    target.shadowBlur = real.shadowBlur;
    target.shadowOffsetX = real.shadowOffsetX;
    target.shadowOffsetY = real.shadowOffsetY;
    // Device pixels, then the object's own units, so the scene function draws in
    // exactly the coordinates it would have drawn in on the stage.
    target.scale(scaleX, scaleY);
    target.translate(-source.x, -source.y);

    const backdrop = shape.getAttr(BACKDROP_BLUR_ATTR);
    const blur = shape.getAttr(BLUR_ATTR);
    shape.setAttr(BACKDROP_BLUR_ATTR, 0);
    // Zero, not undefined: `passObjectBlur` falls back to the props for a
    // missing attribute, and the props still say the object is blurred.
    shape.setAttr(BLUR_ATTR, 0);
    ctx._context = target;
    try {
        draw(ctx, shape);
    } finally {
        ctx._context = real;
        shape.setAttr(BACKDROP_BLUR_ATTR, backdrop);
        shape.setAttr(BLUR_ATTR, blur);
    }

    return buffer;
}

/**
 * A triangle whose every edge stands `amount` further out than it did.
 *
 * Grown about the **incentre**, which is the one point that makes this exact.
 * Every edge is tangent to the incircle, so scaling the triangle about that
 * centre by `(r + amount) / r` carries the incircle to radius `r + amount` and
 * every edge with it — outward by `amount`, whatever shape the triangle is.
 *
 * The obvious alternative, pushing each vertex away from the centroid, is what
 * this replaced, and it does not work: a vertex push of `d` moves an edge out by
 * only `d · r / R`, so on an equilateral triangle it delivers half, on a mesh
 * cell about a third, and on a sliver essentially nothing.
 *
 * It also explains the shape of what was seen. On a cell half of 12.5 by 6.25 a
 * push of half a pixel moved the upright edge 0.400, the flat edge 0.172 and the
 * hypotenuse 0.133 — so the diagonals leaked worst, the horizontals next, and the
 * verticals hardly at all. That is exactly the lattice a tilted object showed:
 * strong diagonal hatching, fainter horizontals, no verticals to speak of.
 */
export function grow(a: Point, b: Point, c: Point, amount: number): [Point, Point, Point] {
    const sideA = Math.hypot(b.x - c.x, b.y - c.y);
    const sideB = Math.hypot(c.x - a.x, c.y - a.y);
    const sideC = Math.hypot(a.x - b.x, a.y - b.y);
    const perimeter = sideA + sideB + sideC;
    if (perimeter < CELL_EPSILON) return [a, b, c];

    // Twice the area, from the cross product of two edges.
    const cross = Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y));
    const inradius = cross / perimeter;
    // A triangle with no interior has no incircle to grow, and the scale factor
    // would be infinite. The caller has already refused the degenerate ones.
    if (inradius < CELL_EPSILON) return [a, b, c];

    const centreX = (sideA * a.x + sideB * b.x + sideC * c.x) / perimeter;
    const centreY = (sideA * a.y + sideB * b.y + sideC * c.y) / perimeter;
    const factor = (inradius + amount) / inradius;

    const out = (p: Point): Point => ({
        x: centreX + (p.x - centreX) * factor,
        y: centreY + (p.y - centreY) * factor,
    });
    return [out(a), out(b), out(c)];
}

/**
 * Draws one triangle of the buffer onto the canvas.
 *
 * `transform` rather than `setTransform`: the destination points are in the
 * object's own space and the context already carries the node's position,
 * rotation, scale and skew. Replacing the matrix would drop all of it and draw
 * the object at the stage origin.
 */
function drawTriangle(
    raw: CanvasRenderingContext2D,
    buffer: HTMLCanvasElement,
    src: readonly [Point, Point, Point],
    dst: readonly [Point, Point, Point],
    amount: number,
): void {
    const x1 = src[1].x - src[0].x;
    const y1 = src[1].y - src[0].y;
    const x2 = src[2].x - src[0].x;
    const y2 = src[2].y - src[0].y;
    const det = x1 * y2 - x2 * y1;
    if (Math.abs(det) < CELL_EPSILON) return;

    const u1 = dst[1].x - dst[0].x;
    const v1 = dst[1].y - dst[0].y;
    const u2 = dst[2].x - dst[0].x;
    const v2 = dst[2].y - dst[0].y;

    const a = (u1 * y2 - u2 * y1) / det;
    const c = (x1 * u2 - x2 * u1) / det;
    const b = (v1 * y2 - v2 * y1) / det;
    const d = (x1 * v2 - x2 * v1) / det;
    const e = dst[0].x - a * src[0].x - c * src[0].y;
    const f = dst[0].y - b * src[0].x - d * src[0].y;

    const [p0, p1, p2] = grow(dst[0], dst[1], dst[2], amount);

    raw.save();
    raw.beginPath();
    raw.moveTo(p0.x, p0.y);
    raw.lineTo(p1.x, p1.y);
    raw.lineTo(p2.x, p2.y);
    raw.closePath();
    raw.clip();
    raw.transform(a, b, c, d, e, f);
    raw.drawImage(buffer, 0, 0);
    raw.restore();
}

/** Draws the rasterised buffer back through the projection. */
function drawMesh(
    raw: CanvasRenderingContext2D,
    buffer: HTMLCanvasElement,
    plan: ProjectionPlan,
    source: Rect,
    scaleX: number,
    scaleY: number,
    cells: number,
    amount: number,
): void {
    // Every grid node is shared by up to four cells, so projecting them once
    // both halves the arithmetic and guarantees neighbours agree on their
    // common corner to the last bit — which no amount of bleed would fix.
    const projected: Point[] = [];
    const inBuffer: Point[] = [];
    for (let row = 0; row <= cells; row += 1) {
        const v = source.y + (source.height * row) / cells;
        for (let col = 0; col <= cells; col += 1) {
            const u = source.x + (source.width * col) / cells;
            projected.push(projectWith(plan, { x: u, y: v }));
            inBuffer.push({ x: (u - source.x) * scaleX, y: (v - source.y) * scaleY });
        }
    }

    const at = (row: number, col: number) => row * (cells + 1) + col;

    for (let row = 0; row < cells; row += 1) {
        for (let col = 0; col < cells; col += 1) {
            const tl = at(row, col);
            const tr = at(row, col + 1);
            const br = at(row + 1, col + 1);
            const bl = at(row + 1, col);

            drawTriangle(raw, buffer,
                [inBuffer[tl], inBuffer[tr], inBuffer[br]],
                [projected[tl], projected[tr], projected[br]], amount);
            drawTriangle(raw, buffer,
                [inBuffer[tl], inBuffer[br], inBuffer[bl]],
                [projected[tl], projected[br], projected[bl]], amount);
        }
    }
}

/** The shape's own tilt, about its own origin, or null where it has none. */
function ownTilt(shape: Konva.Shape): Homography | null {
    const tilt = makePerspective(
        shape.getAttr(ROTATE_X_ATTR),
        shape.getAttr(ROTATE_Y_ATTR),
        shape.getAttr(PERSPECTIVE_ATTR),
    );
    if (!tilt) return null;
    // Where the node turns when nothing has said otherwise: Konva puts the
    // origin of a centre-origin type at its offset, a path shape keeps a (0, 0)
    // origin with its geometry hung off it, and an ellipse is natively centred
    // with no offset at all. In all three the offset is the point the object
    // rotates about, so this needs no per-type branch.
    const anchor = shape.getAttr(TILT_ANCHOR_ATTR) as Point | undefined;
    return tiltHomography(tilt, {
        x: shape.offsetX() + (anchor?.x ?? 0),
        y: shape.offsetY() + (anchor?.y ?? 0),
    });
}

/**
 * Every tilted group above this shape, folded into one map in the shape's frame.
 *
 * Each ancestor's map is stated in that ancestor's own child space, so it is
 * carried down by conjugation through `P` — the shape's transform composed up to
 * but not including that ancestor, which is exactly what Konva's
 * `getAbsoluteTransform(top)` returns and what it computes for its own caching.
 *
 * Walked innermost first and left-multiplied, so the outermost group ends up
 * outermost in the product, which is the order Konva would have applied them in.
 */
function ancestorWarp(shape: Konva.Shape): Homography | null {
    const absolute = shape.getAbsoluteTransform();
    let composed: Homography | null = null;

    for (let node: Konva.Node | null = shape.getParent(); node; node = node.getParent()) {
        const warp = node.getAttr(WARP_ATTR) as Homography | undefined;
        if (!warp) continue;

        const into = node.getAbsoluteTransform().copy().invert().multiply(absolute);
        const here = conjugateHomography(into.getMatrix() as unknown as Matrix2D, warp);
        composed = composed ? multiplyHomography(here, composed) : here;
    }

    return composed;
}

/**
 * The whole map this shape is drawn through, or null where it is drawn flat.
 *
 * Its own tilt innermost, then every tilted group above it. A child already
 * turned inside a group that is then turned carries both, which is one matrix
 * product and is what nested 3D means everywhere else.
 */
function warpFor(shape: Konva.Shape): Homography | null {
    const own = ownTilt(shape);
    const ancestors = ancestorWarp(shape);
    if (!own) return ancestors && !isIdentityHomography(ancestors) ? ancestors : null;
    if (!ancestors) return own;

    const composed = multiplyHomography(ancestors, own);
    return isIdentityHomography(composed) ? null : composed;
}

/** What the viewport leaves of a tilted draw: the part worth doing at all. */
interface ViewportWindow {
    /** The slice of the object's own space the visible cells sample. */
    window: Rect;
    /** The projected extent actually on screen, in the object's own units. */
    visible: Rect;
}

/** Pixels past the canvas edge still treated as visible, for safety margins. */
const VIEWPORT_MARGIN_PX = 8;

function intersectRect(a: Rect, b: Rect): Rect | null {
    const x = Math.max(a.x, b.x);
    const y = Math.max(a.y, b.y);
    const right = Math.min(a.x + a.width, b.x + b.width);
    const bottom = Math.min(a.y + a.height, b.y + b.height);
    if (!(right > x) || !(bottom > y)) return null;
    return { x, y, width: right - x, height: bottom - y };
}

/**
 * Culls a tilted draw to the viewport, at every stage at once.
 *
 * Zoomed in, most of an object is off the canvas — and the pipeline was paying
 * for all of it anyway: a flat rasterise at up to 4096 pixels a side, a mesh
 * scratch at the full pixel budget, and up to two thousand clipped cell draws,
 * per object per frame, mostly into pixels nobody would see. The zoom was slow
 * in proportion to what was *not* on screen.
 *
 * The canvas and the context transform say exactly what is: the viewport's
 * corners carried back through the (affine) node transform bound the visible
 * region in the object's own units, and carried on through the inverted
 * homography they bound the slice of the *source* the visible cells sample —
 * exact, because a projective map carries the region between four lines to the
 * region between their four images, and the tempering has already kept the
 * divisor one-signed over the quad. The rasterise then covers that slice, the
 * scratch covers the visible extent, and the mesh grid spans only what lands.
 *
 * Null means nothing lands at all, and the caller draws nothing — which is the
 * cheapest frame there is. The fallback, wherever the context cannot answer
 * (no canvas or transform to read, a collapsed matrix, a corner past the
 * horizon), is the whole object, which is exactly what every draw did before.
 *
 * The margin absorbs the antialiased edge and the sub-pixel slack of the
 * arithmetic; the caller widens it where a blit-time blur will reach further.
 */
function viewportWindow(
    raw: CanvasRenderingContext2D,
    plan: ProjectionPlan,
    source: Rect,
    marginDevice: number,
): ViewportWindow | null {
    const bounds = projectedBounds(plan);
    const whole: ViewportWindow = { window: source, visible: bounds };

    const canvas = raw.canvas as { width?: number; height?: number } | undefined;
    if (typeof raw.getTransform !== 'function') return whole;
    if (!canvas || !Number.isFinite(canvas.width) || !Number.isFinite(canvas.height)) return whole;
    const t = raw.getTransform();
    const det = t.a * t.d - t.b * t.c;
    if (!Number.isFinite(det) || Math.abs(det) < CELL_EPSILON) return whole;

    // The device-space viewport, carried into the object's own units through
    // the inverted context transform.
    const ia = t.d / det;
    const ib = -t.b / det;
    const ic = -t.c / det;
    const id = t.a / det;
    const toLocal = (x: number, y: number): Point => ({
        x: ia * (x - t.e) + ic * (y - t.f),
        y: ib * (x - t.e) + id * (y - t.f),
    });

    const m = Math.max(0, marginDevice);
    const corners = [
        toLocal(-m, -m),
        toLocal((canvas.width as number) + m, -m),
        toLocal((canvas.width as number) + m, (canvas.height as number) + m),
        toLocal(-m, (canvas.height as number) + m),
    ];
    const xs = corners.map(c => c.x);
    const ys = corners.map(c => c.y);
    const view: Rect = {
        x: Math.min(...xs),
        y: Math.min(...ys),
        width: Math.max(...xs) - Math.min(...xs),
        height: Math.max(...ys) - Math.min(...ys),
    };

    const visible = intersectRect(bounds, view);
    if (!visible) return null;
    // The whole projection lands on screen: nothing to trim, nothing to risk.
    if (visible.width >= bounds.width && visible.height >= bounds.height) return whole;

    const back = invertHomography(plan.homography);
    if (!back) return { window: source, visible };

    const preimage = [
        applyHomography(back, { x: visible.x, y: visible.y }),
        applyHomography(back, { x: visible.x + visible.width, y: visible.y }),
        applyHomography(back, { x: visible.x + visible.width, y: visible.y + visible.height }),
        applyHomography(back, { x: visible.x, y: visible.y + visible.height }),
    ];
    if (preimage.some(c => c === null)) return { window: source, visible };

    // Grown a little before it is clamped: the bound is exact in exact
    // arithmetic, and the growth is what keeps float slack and the cells'
    // own bleed inside the rasterised slice.
    const pad = Math.max(source.width, source.height) * 0.05 + 4;
    const px = preimage.map(c => c!.x);
    const py = preimage.map(c => c!.y);
    const window = intersectRect(source, {
        x: Math.min(...px) - pad,
        y: Math.min(...py) - pad,
        width: Math.max(...px) - Math.min(...px) + pad * 2,
        height: Math.max(...py) - Math.min(...py) + pad * 2,
    });

    return { window: window ?? source, visible };
}

/** The mesh, assembled on a canvas of its own and ready to be handed over whole. */
interface StagedMesh {
    canvas: HTMLCanvasElement;
    /** Where it goes, in the object's own units. */
    x: number;
    y: number;
    width: number;
    height: number;
}

/**
 * Assembles the mesh off the layer, supersampled, for one blit down.
 *
 * Every tilted draw comes through here, and each of the three reasons on its
 * own used to be a special case:
 *
 *   - **Opacity and blend modes.** Konva puts the node's alpha and composite
 *     operation on the context before the scene function runs, so cells
 *     composited straight onto the layer would each carry them; assembled here
 *     at full opacity, the finished picture takes both exactly once at the blit.
 *   - **Seams.** See `MESH_SUPERSAMPLE`: a cell boundary cannot be composited
 *     exactly at any resolution, so it is shrunk below a device pixel instead.
 *   - **The silhouette.** The blit's downscale antialiases the outline once,
 *     from the finished picture — which is why it no longer roughens as the
 *     zoom drops and each screen pixel spans more of the scratch.
 *
 * The scratch's own transform is a pure scale — the node's rotation and skew
 * arrive at the blit, from the layer context — so the seam bleed here needs no
 * singular-value care: a scratch pixel is the same size in every direction.
 *
 * Null where there is no canvas to assemble on or the scale has collapsed,
 * which the caller answers by drawing straight to the layer — a seam is better
 * than nothing drawn at all.
 */
function stageMesh(
    buffer: HTMLCanvasElement,
    plan: ProjectionPlan,
    source: Rect,
    scaleX: number,
    scaleY: number,
    cells: number,
    scale: { x: number; y: number },
    /** The projected extent worth assembling — the viewport's cut of the plan. */
    bounds: Rect,
): StagedMesh | null {
    if (!(bounds.width > 0) || !(bounds.height > 0)) return null;

    // A steep tilt magnifies, so this can want more room than the flat object
    // did; the same per-side ceiling applies, and hitting it costs resolution
    // rather than correctness.
    let deviceX = clampBufferScale(scale.x * MESH_SUPERSAMPLE, bounds.width);
    let deviceY = clampBufferScale(scale.y * MESH_SUPERSAMPLE, bounds.height);
    if (!(deviceX > 0) || !(deviceY > 0)) return null;

    // The budget bites the supersample before it bites the picture: a large
    // object drops towards screen resolution rather than losing area.
    const pixels = bounds.width * deviceX * bounds.height * deviceY;
    if (pixels > MAX_BUFFER_PIXELS) {
        const back = Math.sqrt(MAX_BUFFER_PIXELS / pixels);
        deviceX *= back;
        deviceY *= back;
    }

    // In scratch pixels, which are square here — see the note above.
    const bleed = CELL_BLEED_PX / Math.max(CELL_EPSILON, Math.min(deviceX, deviceY));
    // The outermost cells reach `bleed` past the projected corners.
    const x = bounds.x - bleed;
    const y = bounds.y - bleed;
    const pixelsWide = Math.max(1, Math.ceil((bounds.width + bleed * 2) * deviceX));
    const pixelsHigh = Math.max(1, Math.ceil((bounds.height + bleed * 2) * deviceY));

    const canvas = scratchCanvas(MESH_SLOT, pixelsWide, pixelsHigh);
    const target = canvas?.getContext('2d');
    if (!canvas || !target) return null;

    target.setTransform(1, 0, 0, 1, 0, 0);
    target.clearRect(0, 0, pixelsWide, pixelsHigh);
    applyBestImageScaling(target);
    target.globalAlpha = 1;
    target.globalCompositeOperation = 'source-over';
    // The object's own units, placed so the projected extent fills the canvas.
    target.setTransform(deviceX, 0, 0, deviceY, -x * deviceX, -y * deviceY);

    drawMesh(target, buffer, plan, source, scaleX, scaleY, cells, bleed);

    // Measured back from the pixels actually allocated rather than from the
    // extent asked for: the ceilings above are up to a pixel more, and handing
    // the caller the smaller number would squeeze the whole mesh by that much.
    return { canvas, x, y, width: pixelsWide / deviceX, height: pixelsHigh / deviceY };
}

/**
 * Wraps a scene function so it draws through the node's 3D tilt when it has one.
 *
 * An object with no tilt pays three attribute reads and is then drawn exactly as
 * before, which is every object on almost every frame.
 */
export function withPerspective(draw: SceneDraw): SceneDraw {
    return (ctx, shape) => {
        // Its own tilt and every tilted group above it, as one map.
        const warp = warpFor(shape);
        if (!warp) {
            draw(ctx, shape);
            return;
        }

        if (isHitContext(ctx)) {
            // The mesh feathers its edges, and a hit colour is matched exactly
            // and at full alpha — a warped object drawn that way would not be
            // clickable anywhere near its edge. The projected outline of the
            // object's own box is the honest region, and it is what the user
            // sees, so it is what answers the click.
            traceQuad(ctx, planProjection(warp, shape.getSelfRect()).quad);
            ctx.fillStrokeShape(shape);
            return;
        }

        const source = drawnRect(shape);
        if (!(source.width > 0) || !(source.height > 0)) {
            draw(ctx, shape);
            return;
        }

        const raw = getNativeContext(ctx);
        const scale = getContextScale(raw);
        const plan = planProjection(warp, source);

        // What the viewport leaves of this draw. The blur widens the margin,
        // because a blit-time filter pulls from that much further afield.
        const objectBlur = shape.getAttr(BLUR_ATTR) ?? 0;
        const reach = VIEWPORT_MARGIN_PX
            + objectBlur * BLUR_CSS_FACTOR * Math.max(scale.x, scale.y);
        const seen = viewportWindow(raw, plan, source, reach);
        if (!seen) return;
        const { window, visible } = seen;

        // Worked out before the buffer is sized, because it is what decides the
        // size. The near edge of a tilt is magnified, and vector content is
        // rasterised *into* the buffer — so a buffer cut to the object's own
        // size draws every glyph edge and every curve once, coarsely, and then
        // stretches it. Sized from the window, not the object: detail belongs
        // to what is on screen.
        const boost = detailBoost(
            plan,
            window.width * scale.x,
            window.height * scale.y,
        );

        let scaleX = clampBufferScale(scale.x * boost, window.width);
        let scaleY = clampBufferScale(scale.y * boost, window.height);
        // The same budget the mesh scratch keeps, kept here too: a deep zoom
        // used to rasterise up to the per-side cap squared, every frame.
        const flatPixels = window.width * scaleX * window.height * scaleY;
        if (flatPixels > MAX_BUFFER_PIXELS) {
            const back = Math.sqrt(MAX_BUFFER_PIXELS / flatPixels);
            scaleX *= back;
            scaleY *= back;
        }
        const width = Math.max(1, Math.ceil(window.width * scaleX));
        const height = Math.max(1, Math.ceil(window.height * scaleY));

        const buffer = rasterise(ctx, shape, draw, window, scaleX, scaleY, width, height);
        if (!buffer) {
            // No canvas to rasterise into, which is a test environment rather
            // than a browser. Flat is a great deal better than absent.
            draw(ctx, shape);
            return;
        }

        // How large the part of the object actually on screen lands, which is
        // what decides how finely it has to be cut.
        const cells = subdivisionCount(
            plan,
            Math.max(visible.width * scale.x, visible.height * scale.y),
        );

        raw.save();
        applyBestImageScaling(raw);
        // The shadow is already in the buffer. Left set, the context would cast
        // a second one from the buffer's own silhouette — the same doubling
        // `drawGhosts` suppresses for each tap of a motion streak.
        raw.shadowColor = 'rgba(0,0,0,0)';
        raw.shadowBlur = 0;
        raw.shadowOffsetX = 0;
        raw.shadowOffsetY = 0;
        // Assembled off the layer and blitted once, always — see `stageMesh`
        // for the three things the single blit is doing. The direct path is a
        // fallback for an environment with no canvas to assemble on, where its
        // bleed does need the transform's smallest singular value, because there
        // the cells are clipped through the node's own skew.
        const staged = stageMesh(buffer, plan, window, scaleX, scaleY, cells, scale, visible);

        // The object's own blur, held back from the rasterise and applied here
        // to the finished picture — the same call, on the same layer context,
        // that a flat object's scene function makes. See `BLUR_ATTR`.
        withBlur(raw, objectBlur, () => {
            if (staged) {
                raw.drawImage(staged.canvas, staged.x, staged.y, staged.width, staged.height);
            } else {
                drawMesh(raw, buffer, plan, window, scaleX, scaleY, cells,
                    localBleed(getContextMinScale(raw)));
            }
        });
        raw.restore();
    };
}
