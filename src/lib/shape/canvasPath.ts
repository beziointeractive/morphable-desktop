/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
/**
 * Shared 2D-canvas path tracing used by the Konva scene funcs, the live
 * preview renderer, and mask clipping, so every renderer draws identical
 * outlines for the same object.
 */
import type { SceneObject, ShapePath } from '@/engine/Types';
import { getShapePaths, shapeSegments } from './shape';
import { getEllipseRadii, traceEllipse } from './ellipse';
import { authoredDimension } from '../spatial/objectSize';

/** What a fill is traced at when the object declares no size of its own. */
const DEFAULT_FILL_SIZE = 100;


/** Traces a rounded rectangle (sharp-cornered when radius <= 0). Caller begins/closes the path. */
export function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  if (r <= 0) {
    ctx.rect(x, y, width, height);
    return;
  }
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, width, height, r);
    return;
  }
  // Manual fallback for engines without roundRect
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Traces one sub-path of a path shape. Mirrors `pointsToSVGPath` command for
 * command so a traced outline and the rendered `Konva.Path` cannot drift apart.
 */
function traceShapePath(ctx: CanvasRenderingContext2D, path: ShapePath): void {
  const points = path.pathPoints || [];
  if (points.length === 0) return;

  const closed = path.closed !== false;
  ctx.moveTo(points[0].x, points[0].y);

  for (const segment of shapeSegments(points, closed)) {
    if (segment.control) {
      const { c1, c2 } = segment.control;
      ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, segment.to.x, segment.to.y);
      continue;
    }
    ctx.lineTo(segment.to.x, segment.to.y);
  }

  if (closed && points.length > 2) {
    ctx.closePath();
  }
}

/** Object types whose outline `traceObjectOutline` knows how to trace. */
const MASKABLE_TYPES = new Set(['box', 'circle', 'text', 'image', 'svg', 'video', 'shape']);

/** Whether an object can act as a group mask. Audio has no outline to clip to. */
export function isMaskable(obj: SceneObject): boolean {
  return MASKABLE_TYPES.has(obj.type);
}

/**
 * Where and how an outline is placed. Defaults come from the object's props;
 * callers override when a live node has moved ahead of them.
 */
export interface OutlinePlacement {
  x: number;
  y: number;
  rotate: number;
  scaleX: number;
  scaleY: number;
  skewX: number;
  skewY: number;
}

/**
 * Traces an object's outline into the context's current path, positioned and
 * oriented as the object is drawn.
 *
 * The path is built under the object's own transform and the transform is then
 * rolled back, leaving the outline in the caller's coordinate space — path points
 * are resolved when they are added, so a later `clip()` still lands correctly.
 *
 * `placement` overrides where the outline lands. Dragging moves a Konva node and
 * only writes back to the object on drop, so a mask being dragged has to be traced
 * from the node to keep up with the pointer.
 */
export function traceObjectOutline(
  ctx: CanvasRenderingContext2D,
  obj: SceneObject,
  placement?: Partial<OutlinePlacement>,
): void {
  const props = obj.props;
  const objScale = props.scale ?? 1;

  const x = placement?.x ?? props.x ?? 0;
  const y = placement?.y ?? props.y ?? 0;
  const rotate = placement?.rotate ?? props.rotate ?? 0;
  const scaleX = placement?.scaleX ?? objScale;
  const scaleY = placement?.scaleY ?? objScale;
  const skewX = placement?.skewX ?? props.skewX ?? 0;
  const skewY = placement?.skewY ?? props.skewY ?? 0;

  ctx.save();
  ctx.translate(x, y);
  if (rotate) {
    ctx.rotate((rotate * Math.PI) / 180);
  }
  if (scaleX !== 1 || scaleY !== 1) {
    ctx.scale(scaleX, scaleY);
  }
  if (skewX) {
    ctx.transform(1, 0, Math.tan((skewX * Math.PI) / 180), 1, 0, 0);
  }
  if (skewY) {
    ctx.transform(1, Math.tan((skewY * Math.PI) / 180), 0, 1, 0, 0);
  }

  ctx.beginPath();
  if (obj.type === 'circle') {
    traceEllipse(ctx, getEllipseRadii(props));
    ctx.closePath();
  } else if (obj.type === 'shape') {
    // Path shapes keep a (0, 0) origin, so their points are already object-local
    // and must not be shifted by half a bounding box like the centre-origin types.
    getShapePaths(props).forEach(path => traceShapePath(ctx, path));
  } else if (obj.type === 'text') {
    const w = props.width || 100;
    const h = props.height || 40;
    ctx.rect(-w / 2, -h / 2, w, h);
    ctx.closePath();
  } else {
    const w = authoredDimension(props.width, props.size, DEFAULT_FILL_SIZE);
    const h = authoredDimension(props.height, props.size, DEFAULT_FILL_SIZE);
    traceRoundedRect(ctx, -w / 2, -h / 2, w, h, props.cornerRadius || 0);
    ctx.closePath();
  }

  ctx.restore();
}

/**
 * Conversion factor from the stored blur value to CSS-filter pixels; matches
 * the strength Konva's blur filter produces for the same stored value.
 */
export const BLUR_CSS_FACTOR = 0.3;

/**
 * Asks the context for the best available resampling filter.
 *
 * Canvas defaults to a single bilinear tap, which only reads a 2x2 source
 * neighbourhood — fine when scaling up, but it drops most of the source pixels
 * when a large bitmap is scaled down, so zooming out makes photos crawl and
 * alias. 'high' selects a multi-step/mipmap filter that averages the pixels it
 * is discarding.
 */
export function applyBestImageScaling(ctx: CanvasRenderingContext2D): void {
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
}

/**
 * Total scale the context's transform currently applies, per axis. Used to size
 * offscreen buffers in device pixels rather than in the object's own units.
 */
export function getContextScale(ctx: CanvasRenderingContext2D): { x: number; y: number } {
  if (typeof ctx.getTransform !== 'function') return { x: 1, y: 1 };
  const t = ctx.getTransform();
  return { x: Math.hypot(t.a, t.b) || 1, y: Math.hypot(t.c, t.d) || 1 };
}

/**
 * The shortest distance one device pixel is worth, in the context's own units.
 *
 * The smallest singular value of the transform, which is not the same thing as
 * the smaller of the two column norms `getContextScale` reports. They agree
 * under scale and rotation and part company under **skew**, which every object
 * in this editor may carry: at a skew of 45 degrees both column norms are still
 * 1 while the transform genuinely squeezes one direction to 0.618, and at 75
 * degrees to 0.251.
 *
 * Anything converting a screen measurement into local units has to divide by
 * this, or it under-delivers in exactly the direction the skew squeezed — which
 * is how the mesh's seam bleed came up short on skewed objects and let the
 * lattice back through.
 *
 * The closed form for a 2x2: with `Q` and `R` as below, the singular values are
 * `Q + R` and `|Q - R|`. Written this way rather than as `|det| / sigmaMax`
 * because it needs no division and cannot lose the answer to cancellation.
 */
export function getContextMinScale(ctx: CanvasRenderingContext2D): number {
  if (typeof ctx.getTransform !== 'function') return 1;
  const t = ctx.getTransform();
  const halfSum = (t.a + t.d) / 2;
  const halfDiff = (t.a - t.d) / 2;
  const shearSum = (t.b + t.c) / 2;
  const shearDiff = (t.b - t.c) / 2;

  const smallest = Math.abs(Math.hypot(halfSum, shearDiff) - Math.hypot(halfDiff, shearSum));
  // A collapsed transform draws nothing, and a caller dividing by nought would
  // get an infinity rather than an answer.
  return smallest > 0 && Number.isFinite(smallest) ? smallest : 1;
}

/** Runs `draw` with a CSS blur filter applied to the context, restoring afterwards. */
export function withBlur(
  ctx: CanvasRenderingContext2D,
  blurRadius: number,
  draw: () => void,
): void {
  if (blurRadius > 0) {
    ctx.filter = `blur(${blurRadius * BLUR_CSS_FACTOR}px)`;
    draw();
    ctx.filter = 'none';
    return;
  }
  draw();
}
