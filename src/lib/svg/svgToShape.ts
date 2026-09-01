/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { ObjectProps, ShapePath, ShapePoint } from '@/engine/Types';
import { fitViewBox } from './svgViewBox';
import { getCombinedShapeBounds } from '../shape/shape';

/**
 * SVG -> shape object converter.
 *
 * Turns SVG markup into editable `shape` objects (the same `props.paths` /
 * `props.pathPoints` geometry the pen tool produces), as opposed to the `svg`
 * object type which keeps the raw markup and rasterizes it (see svgHelper.ts).
 *
 * Everything is flattened into cubic Béziers and straight lines:
 *   - <path> commands M L H V C S Q T A Z (absolute + relative)
 *   - <rect> (incl. rx/ry), <circle>, <ellipse>, <line>, <polyline>, <polygon>
 *   - transform= on the element and on every ancestor <g>, plus the root viewBox
 *
 * Not supported (elements are skipped / approximated, never guessed at):
 *   - <use>, <text>, <image>, nested <svg>
 *   - gradient & pattern paints (url(#…)) fall back to `fallbackFill`
 *   - clip paths, masks, filters, dash arrays
 *
 * Usage:
 *   const drafts = svgToShapeObjects(markup, { width: 300 });
 *   drafts.forEach(d => runtime.spawn('shape', d.props));
 */

export interface SvgToShapeOptions {
  /** Target width in canvas units. Defaults to the SVG's intrinsic width. */
  width?: number;
  /** Target height in canvas units. Defaults to the SVG's intrinsic height. */
  height?: number;
  /** Uniform scale applied when width/height are not given. Default 1. */
  scale?: number;
  /** Canvas position the artwork's top-left corner lands on. Default 0, 0. */
  x?: number;
  /** @see x */
  y?: number;
  /**
   * Collapse every drawable element into a single shape object whose sub-paths
   * are the individual elements. Paint is taken from the first painted element.
   * Default false — one shape object per element, each keeping its own paint.
   */
  merge?: boolean;
  /** Decimal places kept on coordinates. Default 2. */
  precision?: number;
  /** Fill used when an element paints with a gradient/pattern. Default '#3b82f6'. */
  fallbackFill?: string;
  /** Max arc flattening angle in degrees; smaller is more accurate. Default 90. */
  maxArcSegmentAngle?: number;
}

export interface ShapeObjectDraft {
  type: 'shape';
  props: ObjectProps;
}

export class SvgConversionError extends Error {}

/** Affine matrix as [a, b, c, d, e, f] — the same order as SVG's matrix(). */
type Matrix = [number, number, number, number, number, number];

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/**
 * Bounds on how much markup one import may expand into.
 *
 * The walk is recursive and the file comes from wherever the user found it, so
 * without a depth limit a few hundred kilobytes of nested groups overruns the
 * stack. The element budget is set from measurement rather than instinct:
 * conversion cost climbs faster than linearly, and past a couple of thousand
 * drawable elements an import takes long enough to read as a hang. Each one
 * also becomes its own scene object, which is unusable well before that.
 *
 * The byte cap bounds the parse itself, which happens before either of the
 * other two can apply. It matches the cap the project loader already enforces
 * on embedded markup.
 */
const MAX_SVG_DEPTH = 64;
const MAX_SVG_ELEMENTS = 2000;
const MAX_SVG_SOURCE_BYTES = 5 * 1024 * 1024;

/** m1 then m2 applied to a point == multiply(m1, m2) applied to it (m1 is the outer/parent). */
function multiply(m1: Matrix, m2: Matrix): Matrix {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMatrix(m: Matrix, x: number, y: number): { x: number; y: number } {
  return { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] };
}

/** Average scale factor of a matrix — used to scale stroke widths. */
function matrixScale(m: Matrix): number {
  return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
}

/** Parse an SVG transform list: matrix/translate/scale/rotate/skewX/skewY. */
function parseTransform(value: string | null): Matrix {
  if (!value) return IDENTITY;
  let result = IDENTITY;
  const re = /([a-zA-Z]+)\s*\(([^)]*)\)/g;
  let match: RegExpExecArray | null;

  while ((match = re.exec(value))) {
    const name = match[1].toLowerCase();
    // Skipped whole, not filtered. Dropping the unreadable arguments reindexes
    // the rest, so `translate(10, abc)` became `translate(10, 0)` and
    // `rotate(45, cx, NaN)` became a rotation about the origin — wrong geometry
    // presented as if it were the file's. A transform nobody can read is a
    // transform this import does not apply.
    const args = match[2].trim().split(/[\s,]+/).filter(Boolean).map(Number);
    if (args.some(value => !Number.isFinite(value))) continue;

    const n = args;
    let m: Matrix | null = null;

    if (name === 'matrix' && n.length >= 6) {
      m = [n[0], n[1], n[2], n[3], n[4], n[5]];
    } else if (name === 'translate' && n.length >= 1) {
      m = [1, 0, 0, 1, n[0], n[1] || 0];
    } else if (name === 'scale' && n.length >= 1) {
      m = [n[0], 0, 0, n.length > 1 ? n[1] : n[0], 0, 0];
    } else if (name === 'rotate' && n.length >= 1) {
      const rad = (n[0] * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      m = [cos, sin, -sin, cos, 0, 0];
      // rotate(a, cx, cy) == translate(cx,cy) rotate(a) translate(-cx,-cy)
      if (n.length >= 3) {
        m = multiply([1, 0, 0, 1, n[1], n[2]], multiply(m, [1, 0, 0, 1, -n[1], -n[2]]));
      }
    } else if (name === 'skewx' && n.length >= 1) {
      m = [1, 0, Math.tan((n[0] * Math.PI) / 180), 1, 0, 0];
    } else if (name === 'skewy' && n.length >= 1) {
      m = [1, Math.tan((n[0] * Math.PI) / 180), 0, 1, 0, 0];
    }

    if (m) result = multiply(result, m);
  }

  return result;
}

/**
 * A point while building: anchors and handles both in absolute coordinates, so a
 * matrix can be applied to all of them uniformly. Converted to the ShapePoint
 * relative-handle model at the very end.
 */
interface RawPoint {
  x: number;
  y: number;
  /** Incoming control point (absolute), when the segment before it is a curve. */
  inX?: number;
  inY?: number;
  /** Outgoing control point (absolute), when the segment after it is a curve. */
  outX?: number;
  outY?: number;
}

interface RawSubPath {
  points: RawPoint[];
  closed: boolean;
}

const EPSILON = 1e-6;

/** Accumulates absolute line/curve segments into sub-paths. */
class SubPathBuilder {
  private subPaths: RawSubPath[] = [];
  private current: RawSubPath | null = null;

  moveTo(x: number, y: number): void {
    this.flush();
    this.current = { points: [{ x, y }], closed: false };
  }

  lineTo(x: number, y: number): void {
    if (!this.current) this.moveTo(x, y);
    else this.current.points.push({ x, y });
  }

  curveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): void {
    if (!this.current) this.moveTo(x, y);
    const pts = this.current!.points;
    const prev = pts[pts.length - 1];
    prev.outX = c1x;
    prev.outY = c1y;
    pts.push({ x, y, inX: c2x, inY: c2y });
  }

  close(): void {
    if (!this.current) return;
    this.current.closed = true;
    const pts = this.current.points;

    // `Z` on a subpath that already ended where it started leaves a zero-length
    // segment: fold the duplicate endpoint back onto the first point so the
    // closing segment keeps its curvature instead of doubling up a node.
    if (pts.length > 1) {
      const first = pts[0];
      const last = pts[pts.length - 1];
      if (Math.abs(first.x - last.x) < EPSILON && Math.abs(first.y - last.y) < EPSILON) {
        if (last.inX !== undefined) {
          first.inX = last.inX;
          first.inY = last.inY;
        }
        pts.pop();
      }
    }

    this.flush();
  }

  /** Start point of the sub-path in progress — where `Z` returns to. */
  currentStart(): { x: number; y: number } | null {
    const pts = this.current?.points;
    return pts && pts.length ? { x: pts[0].x, y: pts[0].y } : null;
  }

  private flush(): void {
    if (this.current && this.current.points.length > 0) {
      this.subPaths.push(this.current);
    }
    this.current = null;
  }

  result(): RawSubPath[] {
    this.flush();
    return this.subPaths.filter(sp => sp.points.length > 1);
  }
}

const PATH_TOKEN = /([MmLlHhVvCcSsQqTtAaZz])|(-?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?)/g;

/** Split a `d` string into command letters and numbers. */
function tokenizePathData(d: string): (string | number)[] {
  const tokens: (string | number)[] = [];
  let match: RegExpExecArray | null;
  PATH_TOKEN.lastIndex = 0;
  while ((match = PATH_TOKEN.exec(d))) {
    tokens.push(match[1] !== undefined ? match[1] : parseFloat(match[2]));
  }
  return tokens;
}

/** Parse a `d` attribute into absolute sub-paths of lines and cubic curves. */
function parsePathData(d: string, maxArcSegmentAngle: number): RawSubPath[] {
  const builder = new SubPathBuilder();
  const tokens = tokenizePathData(d);

  let i = 0;
  let cmd = '';
  // Current point, sub-path start, and the reflected control points for S / T.
  let cx = 0;
  let cy = 0;
  let startX = 0;
  let startY = 0;
  let lastCubicCtrlX: number | null = null;
  let lastCubicCtrlY: number | null = null;
  let lastQuadCtrlX: number | null = null;
  let lastQuadCtrlY: number | null = null;

  const num = (): number => {
    const value = tokens[i++];
    return typeof value === 'number' ? value : NaN;
  };
  const hasNumber = (): boolean => typeof tokens[i] === 'number';

  /** Quadratic control points -> the equivalent cubic ones. */
  const quadToCubic = (qx: number, qy: number, ex: number, ey: number) => {
    const c1x = cx + (2 / 3) * (qx - cx);
    const c1y = cy + (2 / 3) * (qy - cy);
    const c2x = ex + (2 / 3) * (qx - ex);
    const c2y = ey + (2 / 3) * (qy - ey);
    builder.curveTo(c1x, c1y, c2x, c2y, ex, ey);
  };

  while (i < tokens.length) {
    const token = tokens[i];
    if (typeof token === 'string') {
      cmd = token;
      i++;
      // A lone Z / z takes no arguments.
      if (cmd === 'Z' || cmd === 'z') {
        builder.close();
        cx = startX;
        cy = startY;
        lastCubicCtrlX = lastCubicCtrlY = lastQuadCtrlX = lastQuadCtrlY = null;
        continue;
      }
    } else if (!cmd) {
      // Numbers before any command: malformed, skip.
      i++;
      continue;
    }

    const rel = cmd === cmd.toLowerCase();
    const ox = rel ? cx : 0;
    const oy = rel ? cy : 0;
    const upper = cmd.toUpperCase();

    if (!hasNumber() && upper !== 'Z') break;

    switch (upper) {
      case 'M': {
        const x = num() + ox;
        const y = num() + oy;
        builder.moveTo(x, y);
        cx = startX = x;
        cy = startY = y;
        // Extra coordinate pairs after a moveto are implicit linetos.
        cmd = rel ? 'l' : 'L';
        break;
      }
      case 'L': {
        cx = num() + ox;
        cy = num() + oy;
        builder.lineTo(cx, cy);
        break;
      }
      case 'H': {
        cx = num() + ox;
        builder.lineTo(cx, cy);
        break;
      }
      case 'V': {
        cy = num() + oy;
        builder.lineTo(cx, cy);
        break;
      }
      case 'C': {
        const c1x = num() + ox;
        const c1y = num() + oy;
        const c2x = num() + ox;
        const c2y = num() + oy;
        const x = num() + ox;
        const y = num() + oy;
        builder.curveTo(c1x, c1y, c2x, c2y, x, y);
        lastCubicCtrlX = c2x;
        lastCubicCtrlY = c2y;
        cx = x;
        cy = y;
        break;
      }
      case 'S': {
        // Smooth cubic: first control point mirrors the previous one.
        const c1x = lastCubicCtrlX !== null ? 2 * cx - lastCubicCtrlX : cx;
        const c1y = lastCubicCtrlY !== null ? 2 * cy - lastCubicCtrlY : cy;
        const c2x = num() + ox;
        const c2y = num() + oy;
        const x = num() + ox;
        const y = num() + oy;
        builder.curveTo(c1x, c1y, c2x, c2y, x, y);
        lastCubicCtrlX = c2x;
        lastCubicCtrlY = c2y;
        cx = x;
        cy = y;
        break;
      }
      case 'Q': {
        const qx = num() + ox;
        const qy = num() + oy;
        const x = num() + ox;
        const y = num() + oy;
        quadToCubic(qx, qy, x, y);
        lastQuadCtrlX = qx;
        lastQuadCtrlY = qy;
        cx = x;
        cy = y;
        break;
      }
      case 'T': {
        const qx: number = lastQuadCtrlX !== null ? 2 * cx - lastQuadCtrlX : cx;
        const qy: number = lastQuadCtrlY !== null ? 2 * cy - lastQuadCtrlY : cy;
        const x = num() + ox;
        const y = num() + oy;
        quadToCubic(qx, qy, x, y);
        lastQuadCtrlX = qx;
        lastQuadCtrlY = qy;
        cx = x;
        cy = y;
        break;
      }
      case 'A': {
        const rx = num();
        const ry = num();
        const rotation = num();
        const largeArc = num() !== 0;
        const sweep = num() !== 0;
        const x = num() + ox;
        const y = num() + oy;
        const curves = arcToCubics(cx, cy, rx, ry, rotation, largeArc, sweep, x, y, maxArcSegmentAngle);
        if (curves.length === 0) {
          builder.lineTo(x, y);
        } else {
          for (const c of curves) builder.curveTo(c[0], c[1], c[2], c[3], c[4], c[5]);
        }
        cx = x;
        cy = y;
        break;
      }
      default:
        // Unknown command — bail rather than emit garbage geometry.
        i = tokens.length;
        break;
    }

    if (upper !== 'C' && upper !== 'S') {
      lastCubicCtrlX = lastCubicCtrlY = null;
    }
    if (upper !== 'Q' && upper !== 'T') {
      lastQuadCtrlX = lastQuadCtrlY = null;
    }
  }

  return builder.result();
}

/** Signed angle between two vectors, as used by the SVG arc spec. */
function vectorAngle(ux: number, uy: number, vx: number, vy: number): number {
  const dot = ux * vx + uy * vy;
  const len = Math.sqrt((ux * ux + uy * uy) * (vx * vx + vy * vy));
  if (len === 0) return 0;
  const sign = ux * vy - uy * vx < 0 ? -1 : 1;
  return sign * Math.acos(Math.min(1, Math.max(-1, dot / len)));
}

/**
 * Endpoint-parametrized elliptical arc -> a chain of cubic Béziers, each
 * spanning at most `maxSegmentAngle` degrees. Returns [] for degenerate arcs
 * (zero radius or zero-length), which the caller should draw as a line.
 * Implements the conversion in SVG 1.1 appendix F.6.
 */
function arcToCubics(
  x1: number,
  y1: number,
  rx: number,
  ry: number,
  rotationDeg: number,
  largeArc: boolean,
  sweep: boolean,
  x2: number,
  y2: number,
  maxSegmentAngle = 90,
): number[][] {
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  if (rx < EPSILON || ry < EPSILON) return [];
  if (Math.abs(x1 - x2) < EPSILON && Math.abs(y1 - y2) < EPSILON) return [];

  const phi = (rotationDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);

  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = cosPhi * dx + sinPhi * dy;
  const y1p = -sinPhi * dx + cosPhi * dy;

  // Scale the radii up when they're too small to span the endpoints (spec F.6.6).
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    const s = Math.sqrt(lambda);
    rx *= s;
    ry *= s;
  }

  const sign = largeArc !== sweep ? 1 : -1;
  const numerator = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const denominator = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const coef = sign * Math.sqrt(Math.max(0, numerator / denominator));

  const cxp = (coef * rx * y1p) / ry;
  const cyp = (-coef * ry * x1p) / rx;
  const centerX = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2;
  const centerY = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2;

  const theta1 = vectorAngle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let delta = vectorAngle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  delta = delta % (2 * Math.PI);
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  if (sweep && delta < 0) delta += 2 * Math.PI;

  const pointAt = (t: number) => ({
    x: centerX + rx * Math.cos(t) * cosPhi - ry * Math.sin(t) * sinPhi,
    y: centerY + rx * Math.cos(t) * sinPhi + ry * Math.sin(t) * cosPhi,
  });
  const derivativeAt = (t: number) => ({
    x: -rx * Math.sin(t) * cosPhi - ry * Math.cos(t) * sinPhi,
    y: -rx * Math.sin(t) * sinPhi + ry * Math.cos(t) * cosPhi,
  });

  const maxRad = (Math.max(1, Math.min(90, maxSegmentAngle)) * Math.PI) / 180;
  const segments = Math.max(1, Math.ceil(Math.abs(delta) / maxRad));
  const step = delta / segments;
  const alpha = (4 / 3) * Math.tan(step / 4);

  const curves: number[][] = [];
  for (let s = 0; s < segments; s++) {
    const t1 = theta1 + s * step;
    const t2 = t1 + step;
    const p1 = pointAt(t1);
    const p2 = pointAt(t2);
    const d1 = derivativeAt(t1);
    const d2 = derivativeAt(t2);
    curves.push([
      p1.x + alpha * d1.x,
      p1.y + alpha * d1.y,
      p2.x - alpha * d2.x,
      p2.y - alpha * d2.y,
      p2.x,
      p2.y,
    ]);
  }

  return curves;
}

const KAPPA = 0.5522847498307936;

function num(el: Element, name: string, fallback = 0): number {
  const raw = el.getAttribute(name);
  if (raw === null) return fallback;
  const value = parseFloat(raw);
  return isFinite(value) ? value : fallback;
}

function ellipseSubPath(cx: number, cy: number, rx: number, ry: number): RawSubPath[] {
  if (rx <= 0 || ry <= 0) return [];
  const ox = rx * KAPPA;
  const oy = ry * KAPPA;
  return [
    {
      closed: true,
      points: [
        { x: cx, y: cy - ry, inX: cx + ox, inY: cy - ry, outX: cx - ox, outY: cy - ry },
        { x: cx - rx, y: cy, inX: cx - rx, inY: cy - oy, outX: cx - rx, outY: cy + oy },
        { x: cx, y: cy + ry, inX: cx - ox, inY: cy + ry, outX: cx + ox, outY: cy + ry },
        { x: cx + rx, y: cy, inX: cx + rx, inY: cy + oy, outX: cx + rx, outY: cy - oy },
      ],
    },
  ];
}

function rectSubPath(el: Element): RawSubPath[] {
  const x = num(el, 'x');
  const y = num(el, 'y');
  const w = num(el, 'width');
  const h = num(el, 'height');
  if (w <= 0 || h <= 0) return [];

  const hasRx = el.getAttribute('rx') !== null;
  const hasRy = el.getAttribute('ry') !== null;
  let rx = hasRx ? num(el, 'rx') : hasRy ? num(el, 'ry') : 0;
  let ry = hasRy ? num(el, 'ry') : hasRx ? num(el, 'rx') : 0;
  rx = Math.min(Math.max(rx, 0), w / 2);
  ry = Math.min(Math.max(ry, 0), h / 2);

  if (rx < EPSILON || ry < EPSILON) {
    return [
      {
        closed: true,
        points: [
          { x, y },
          { x: x + w, y },
          { x: x + w, y: y + h },
          { x, y: y + h },
        ],
      },
    ];
  }

  const ox = rx * KAPPA;
  const oy = ry * KAPPA;
  // Clockwise from the start of the top edge. Each corner is two nodes: the one
  // entering the arc carries the outgoing handle, the one leaving it the incoming.
  return [
    {
      closed: true,
      points: [
        { x: x + rx, y, inX: x + rx - ox, inY: y },
        { x: x + w - rx, y, outX: x + w - rx + ox, outY: y },
        { x: x + w, y: y + ry, inX: x + w, inY: y + ry - oy },
        { x: x + w, y: y + h - ry, outX: x + w, outY: y + h - ry + oy },
        { x: x + w - rx, y: y + h, inX: x + w - rx + ox, inY: y + h },
        { x: x + rx, y: y + h, outX: x + rx - ox, outY: y + h },
        { x, y: y + h - ry, inX: x, inY: y + h - ry + oy },
        { x, y: y + ry, outX: x, outY: y + ry - oy },
      ],
    },
  ];
}

function parsePointsList(raw: string | null): { x: number; y: number }[] {
  if (!raw) return [];
  const nums = raw.trim().split(/[\s,]+/).map(Number).filter(v => isFinite(v));
  const points: { x: number; y: number }[] = [];
  for (let i = 0; i + 1 < nums.length; i += 2) {
    points.push({ x: nums[i], y: nums[i + 1] });
  }
  return points;
}

/** Geometry of a single drawable element, in its own user space. */
function elementToSubPaths(el: Element, maxArcSegmentAngle: number): RawSubPath[] {
  const tag = el.tagName.toLowerCase();

  switch (tag) {
    case 'path': {
      const d = el.getAttribute('d');
      return d ? parsePathData(d, maxArcSegmentAngle) : [];
    }
    case 'rect':
      return rectSubPath(el);
    case 'circle': {
      const r = num(el, 'r');
      return ellipseSubPath(num(el, 'cx'), num(el, 'cy'), r, r);
    }
    case 'ellipse':
      return ellipseSubPath(num(el, 'cx'), num(el, 'cy'), num(el, 'rx'), num(el, 'ry'));
    case 'line':
      return [
        {
          closed: false,
          points: [
            { x: num(el, 'x1'), y: num(el, 'y1') },
            { x: num(el, 'x2'), y: num(el, 'y2') },
          ],
        },
      ];
    case 'polyline':
    case 'polygon': {
      const points = parsePointsList(el.getAttribute('points'));
      if (points.length < 2) return [];
      return [{ closed: tag === 'polygon', points }];
    }
    default:
      return [];
  }
}

interface ResolvedStyle {
  fill: string;
  stroke: string;
  strokeWidth: number;
  fillOpacity: number;
  strokeOpacity: number;
  opacity: number;
}

const INITIAL_STYLE: ResolvedStyle = {
  fill: '#000000',
  stroke: 'none',
  strokeWidth: 1,
  fillOpacity: 1,
  strokeOpacity: 1,
  opacity: 1,
};

/**
 * Declarations of an element's `style` attribute, parsed once per element.
 *
 * The attribute text is parsed by hand rather than read off `el.style`: elements
 * from a DOMParser'd image/svg+xml document don't reliably expose a live
 * CSSStyleDeclaration outside a browser, and the attribute is the source of truth
 * either way.
 */
const inlineStyleCache = new WeakMap<Element, Record<string, string>>();

function inlineStyle(el: Element): Record<string, string> {
  const cached = inlineStyleCache.get(el);
  if (cached) return cached;

  const declarations: Record<string, string> = {};
  const raw = el.getAttribute('style');
  if (raw) {
    for (const declaration of raw.split(';')) {
      const colon = declaration.indexOf(':');
      if (colon < 1) continue;
      const name = declaration.slice(0, colon).trim().toLowerCase();
      const value = declaration.slice(colon + 1).trim();
      if (name && value) declarations[name] = value;
    }
  }

  inlineStyleCache.set(el, declarations);
  return declarations;
}

/** Inline style wins over the presentation attribute, matching CSS precedence. */
function readStyleProp(el: Element, prop: string): string | null {
  const inline = inlineStyle(el)[prop];
  if (inline) return inline;
  const attr = el.getAttribute(prop);
  return attr && attr.trim() ? attr.trim() : null;
}

function readNumberProp(el: Element, prop: string, fallback: number): number {
  const raw = readStyleProp(el, prop);
  if (raw === null) return fallback;
  const value = parseFloat(raw);
  return isFinite(value) ? value : fallback;
}

/** Resolve an element's paint against what it inherits from its ancestors. */
function resolveStyle(el: Element, inherited: ResolvedStyle): ResolvedStyle {
  return {
    fill: readStyleProp(el, 'fill') ?? inherited.fill,
    stroke: readStyleProp(el, 'stroke') ?? inherited.stroke,
    strokeWidth: readNumberProp(el, 'stroke-width', inherited.strokeWidth),
    fillOpacity: readNumberProp(el, 'fill-opacity', inherited.fillOpacity),
    strokeOpacity: readNumberProp(el, 'stroke-opacity', inherited.strokeOpacity),
    // Group opacity composites the whole group in SVG; multiplying it down onto
    // each child is the closest approximation with per-object opacity.
    opacity: inherited.opacity * readNumberProp(el, 'opacity', 1),
  };
}

function isPaintNone(value: string): boolean {
  return !value || value.trim().toLowerCase() === 'none' || value.trim().toLowerCase() === 'transparent';
}

/** Gradients/patterns can't be expressed as a shape fill — flag them for fallback. */
function isPaintServer(value: string): boolean {
  return /^url\(/i.test(value.trim());
}

function isHidden(el: Element): boolean {
  const display = readStyleProp(el, 'display');
  if (display && display.toLowerCase() === 'none') return true;
  const visibility = readStyleProp(el, 'visibility');
  return !!visibility && visibility.toLowerCase() === 'hidden';
}

const SKIPPED_TAGS = new Set([
  'defs', 'clippath', 'mask', 'filter', 'symbol', 'marker', 'pattern',
  'lineargradient', 'radialgradient', 'style', 'title', 'desc', 'metadata', 'script',
]);

interface CollectedElement {
  subPaths: RawSubPath[];
  style: ResolvedStyle;
  matrix: Matrix;
  name: string;
}

function parseSvgRoot(source: string): SVGSVGElement {
  if (!source || !source.trim()) throw new SvgConversionError('Empty SVG source');
  if (source.length > MAX_SVG_SOURCE_BYTES) {
    throw new SvgConversionError(`SVG source is larger than ${MAX_SVG_SOURCE_BYTES} bytes`);
  }
  const doc = new DOMParser().parseFromString(source, 'image/svg+xml');
  if (doc.getElementsByTagName('parsererror').length > 0) {
    throw new SvgConversionError('SVG source could not be parsed');
  }
  const root = doc.documentElement;
  if (!root || root.tagName.toLowerCase() !== 'svg') {
    throw new SvgConversionError('Source is not an <svg> document');
  }
  return root as unknown as SVGSVGElement;
}

function readViewBox(root: Element): [number, number, number, number] | null {
  const raw = root.getAttribute('viewBox');
  if (!raw) return null;
  const parts = raw.trim().split(/[\s,]+/).map(Number);
  if (parts.length !== 4 || parts.some(n => !isFinite(n)) || parts[2] <= 0 || parts[3] <= 0) return null;
  return [parts[0], parts[1], parts[2], parts[3]];
}

/** Width/height attributes in px-ish absolute units, or null. */
function parseLength(value: string | null): number | null {
  if (!value) return null;
  const match = value.trim().match(/^(-?[\d.]+)\s*(px|pt|pc|cm|mm|in)?$/i);
  if (!match) return null;
  const n = parseFloat(match[1]);
  if (!isFinite(n) || n <= 0) return null;
  const perUnit: Record<string, number> = { px: 1, pt: 96 / 72, pc: 16, cm: 96 / 2.54, mm: 96 / 25.4, in: 96 };
  return n * (perUnit[(match[2] || 'px').toLowerCase()] ?? 1);
}

/** Walk the tree, gathering geometry with each element's accumulated transform and paint. */
function collectElements(
  node: Element,
  parentMatrix: Matrix,
  parentStyle: ResolvedStyle,
  out: CollectedElement[],
  maxArcSegmentAngle: number,
  depth = 0,
): void {
  if (depth > MAX_SVG_DEPTH) {
    throw new SvgConversionError(`SVG nests deeper than ${MAX_SVG_DEPTH} levels`);
  }
  for (const child of Array.from(node.children)) {
    if (out.length >= MAX_SVG_ELEMENTS) {
      throw new SvgConversionError(`SVG holds more than ${MAX_SVG_ELEMENTS} drawable elements`);
    }
    const tag = child.tagName.toLowerCase();
    if (SKIPPED_TAGS.has(tag)) continue;
    if (isHidden(child)) continue;

    const matrix = multiply(parentMatrix, parseTransform(child.getAttribute('transform')));
    const style = resolveStyle(child, parentStyle);

    if (tag === 'g' || tag === 'a' || tag === 'switch') {
      collectElements(child, matrix, style, out, maxArcSegmentAngle, depth + 1);
      continue;
    }

    const subPaths = elementToSubPaths(child, maxArcSegmentAngle);
    if (subPaths.length === 0) continue;

    out.push({
      subPaths,
      style,
      matrix,
      name: child.getAttribute('id') || child.getAttribute('data-name') || tag,
    });
  }
}

function round(value: number, precision: number): number {
  const factor = Math.pow(10, precision);
  return Math.round(value * factor) / factor;
}

/** Absolute-handle sub-paths -> ShapePaths with anchor-relative handles. */
function toShapePaths(
  subPaths: RawSubPath[],
  matrix: Matrix,
  precision: number,
  idPrefix: string,
): ShapePath[] {
  return subPaths.map((sp, index) => {
    const pathPoints: ShapePoint[] = sp.points.map(p => {
      const anchor = applyMatrix(matrix, p.x, p.y);
      const point: ShapePoint = {
        x: round(anchor.x, precision),
        y: round(anchor.y, precision),
      };

      if (p.inX !== undefined && p.inY !== undefined) {
        const cp = applyMatrix(matrix, p.inX, p.inY);
        point.cp1 = { x: round(cp.x - anchor.x, precision), y: round(cp.y - anchor.y, precision) };
      }
      if (p.outX !== undefined && p.outY !== undefined) {
        const cp = applyMatrix(matrix, p.outX, p.outY);
        point.cp2 = { x: round(cp.x - anchor.x, precision), y: round(cp.y - anchor.y, precision) };
      }

      return point;
    });

    return {
      id: `${idPrefix}_${index}`,
      name: `Path ${index + 1}`,
      pathPoints,
      closed: sp.closed,
    };
  });
}

/**
 * Shift geometry so the combined bounding-box center sits on (0, 0) and report
 * where that center landed — shape objects anchor at their center, the same
 * convention recenterShapePaths() enforces for drawn shapes.
 */
function centerPaths(paths: ShapePath[], precision: number): { paths: ShapePath[]; cx: number; cy: number } {
  const { centerX, centerY } = getCombinedShapeBounds(paths);
  const shifted = paths.map(path => ({
    ...path,
    pathPoints: path.pathPoints.map(pt => ({
      ...pt,
      x: round(pt.x - centerX, precision),
      y: round(pt.y - centerY, precision),
    })),
  }));
  return { paths: shifted, cx: centerX, cy: centerY };
}

function buildProps(
  paths: ShapePath[],
  style: ResolvedStyle,
  matrix: Matrix,
  name: string,
  options: Required<Pick<SvgToShapeOptions, 'x' | 'y' | 'precision' | 'fallbackFill'>>,
): ObjectProps {
  const centered = centerPaths(paths, options.precision);
  const hasFill = !isPaintNone(style.fill);
  const hasStroke = !isPaintNone(style.stroke);

  return {
    name,
    x: round(options.x + centered.cx, options.precision),
    y: round(options.y + centered.cy, options.precision),
    paths: centered.paths,
    // Legacy single-path mirror, kept in sync the way the editor expects.
    pathPoints: centered.paths[0]?.pathPoints || [],
    closed: centered.paths[0]?.closed !== false,
    activePathIndex: 0,
    shapePreset: 'custom',
    colorEnabled: hasFill,
    color: hasFill ? (isPaintServer(style.fill) ? options.fallbackFill : style.fill) : '#000000',
    colorOpacity: style.fillOpacity,
    stroke: hasStroke,
    strokeColor: hasStroke ? (isPaintServer(style.stroke) ? options.fallbackFill : style.stroke) : '#ffffff',
    strokeWidth: round(style.strokeWidth * matrixScale(matrix), options.precision),
    strokeOpacity: style.strokeOpacity,
    opacity: style.opacity,
    rotate: 0,
    scale: 1,
  } as ObjectProps;
}

/**
 * Convert SVG markup into shape object drafts, in document order (bottom layer
 * first). Spawn each with `runtime.spawn('shape', draft.props)`.
 *
 * Throws SvgConversionError when the markup isn't a parseable SVG document.
 */
export function svgToShapeObjects(source: string, options: SvgToShapeOptions = {}): ShapeObjectDraft[] {
  const root = parseSvgRoot(source);
  const precision = options.precision ?? 2;
  const fallbackFill = options.fallbackFill ?? '#3b82f6';
  const maxArcSegmentAngle = options.maxArcSegmentAngle ?? 90;
  const originX = options.x ?? 0;
  const originY = options.y ?? 0;

  // User space -> canvas space: strip the viewBox offset, then scale to the
  // requested output size (preserving aspect ratio when only one axis is given).
  const viewBox = readViewBox(root);
  const attrWidth = parseLength(root.getAttribute('width'));
  const attrHeight = parseLength(root.getAttribute('height'));
  const userWidth = viewBox ? viewBox[2] : attrWidth ?? 200;
  const userHeight = viewBox ? viewBox[3] : attrHeight ?? 200;

  const uniform = options.scale ?? 1;
  let outWidth = options.width ?? (attrWidth && !viewBox ? attrWidth : userWidth) * uniform;
  let outHeight = options.height ?? (attrHeight && !viewBox ? attrHeight : userHeight) * uniform;
  if (options.width !== undefined && options.height === undefined) {
    outHeight = (options.width * userHeight) / userWidth;
  } else if (options.height !== undefined && options.width === undefined) {
    outWidth = (options.height * userWidth) / userHeight;
  }

  // Uniform and centred unless the file says otherwise, which is what a
  // browser does: `preserveAspectRatio` defaults to `xMidYMid meet` and only
  // `none` permits the independent scales this used to take unconditionally.
  const fit = fitViewBox(
    userWidth,
    userHeight,
    outWidth,
    outHeight,
    root.getAttribute('preserveAspectRatio'),
  );
  const rootMatrix = multiply(
    [1, 0, 0, 1, fit.offsetX, fit.offsetY],
    multiply(
      [fit.scaleX, 0, 0, fit.scaleY, 0, 0],
      multiply(
        viewBox ? ([1, 0, 0, 1, -viewBox[0], -viewBox[1]] as Matrix) : IDENTITY,
        parseTransform(root.getAttribute('transform')),
      ),
    ),
  );

  const collected: CollectedElement[] = [];
  collectElements(root, rootMatrix, resolveStyle(root, INITIAL_STYLE), collected, maxArcSegmentAngle);
  if (collected.length === 0) return [];

  const buildOptions = { x: originX, y: originY, precision, fallbackFill };

  if (options.merge) {
    const paths: ShapePath[] = [];
    collected.forEach((el, index) => {
      paths.push(...toShapePaths(el.subPaths, el.matrix, precision, `path_${index}`));
    });
    // Paint has to collapse to one value: take the first element that paints.
    const painted = collected.find(el => !isPaintNone(el.style.fill) || !isPaintNone(el.style.stroke));
    const paintSource = painted ?? collected[0];
    return [
      {
        type: 'shape',
        props: buildProps(
          paths.map((p, i) => ({ ...p, id: `path_${i}`, name: `Path ${i + 1}` })),
          paintSource.style,
          paintSource.matrix,
          root.getAttribute('id') || 'SVG Shape',
          buildOptions,
        ),
      },
    ];
  }

  return collected.map((el, index) => ({
    type: 'shape' as const,
    props: buildProps(
      toShapePaths(el.subPaths, el.matrix, precision, `path`),
      el.style,
      el.matrix,
      el.name || `Shape ${index + 1}`,
      buildOptions,
    ),
  }));
}

/**
 * Convenience wrapper for a single `d` string (no <svg> wrapper needed).
 * Coordinates are taken as-is; use `options.scale` to resize.
 */
export function pathDataToShapeObject(d: string, options: SvgToShapeOptions = {}): ShapeObjectDraft | null {
  // Ampersand first, or the escapes below would themselves be escaped. Only
  // the quote was handled, so a `&` or a `<` in the path data made the wrapper
  // invalid XML and the parser reported that the *SVG document* could not be
  // read — to a caller who passed no document, only a path string.
  const escaped = d
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/"/g, '&quot;');
  const [first] = svgToShapeObjects(`<svg xmlns="http://www.w3.org/2000/svg"><path d="${escaped}" /></svg>`, {
    ...options,
    // No viewBox to normalize against — keep the authored coordinate scale.
    width: undefined,
    height: undefined,
  });
  return first ?? null;
}

let svgWorkerInstance: Worker | null = null;
let svgReqId = 0;
const pendingSvgRequests = new Map<
  number,
  { resolve: (drafts: ShapeObjectDraft[]) => void; reject: (err: Error) => void }
>();

function getSvgWorker(): Worker | null {
  if (typeof window === 'undefined' || typeof Worker === 'undefined') {
    return null;
  }
  if (!svgWorkerInstance) {
    try {
      svgWorkerInstance = new Worker(
        new URL('../../workers/svgImport.worker.ts', import.meta.url),
        { type: 'module' }
      );
      svgWorkerInstance.onmessage = (e: MessageEvent) => {
        const handler = pendingSvgRequests.get(e.data.id);
        if (!handler) return;
        pendingSvgRequests.delete(e.data.id);
        if ('error' in e.data) {
          // The worker tags conversion refusals with their kind, because a
          // class does not survive postMessage. Raising the refusal back as a
          // real SvgConversionError keeps the caller's instanceof mapping —
          // "markup could not be parsed" — identical on both the worker and
          // the synchronous fallback path.
          if (e.data.errorKind === 'svg-conversion') {
            handler.reject(new SvgConversionError(e.data.error));
          } else {
            handler.reject(new Error(e.data.error));
          }
        } else {
          handler.resolve(e.data.drafts);
        }
      };
      svgWorkerInstance.onerror = (err) => {
        const message = err instanceof ErrorEvent ? err.message : 'SVG import worker failed';
        for (const { reject } of pendingSvgRequests.values()) {
          reject(new Error(message));
        }
        pendingSvgRequests.clear();
        svgWorkerInstance?.terminate();
        svgWorkerInstance = null;
      };
    } catch {
      return null;
    }
  }
  return svgWorkerInstance;
}

/**
 * Asynchronously decomposes an SVG string into editable shape objects off the UI thread
 * via a Web Worker, falling back to direct synchronous parsing if workers are unavailable.
 */
export async function svgToShapeObjectsAsync(
  markup: string,
  options: SvgToShapeOptions = {}
): Promise<ShapeObjectDraft[]> {
  const worker = getSvgWorker();
  if (!worker) {
    return svgToShapeObjects(markup, options);
  }

  const id = ++svgReqId;
  return new Promise<ShapeObjectDraft[]>((resolve, reject) => {
    pendingSvgRequests.set(id, { resolve, reject });
    try {
      worker.postMessage({ id, markup, options });
    } catch (err) {
      pendingSvgRequests.delete(id);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

