/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { BezierPoints, Point, ShapePoint, ShapePath, ObjectProps } from '@/engine/Types';
import { bezierPoint, bezierTangent } from '../animation/pathInterpolation';
import { generateId } from '../core/utils';

/**
 * Normalizes legacy pathPoints/closed properties or modern paths array.
 */
export function getShapePaths(props: Partial<ObjectProps> | undefined): ShapePath[] {
  if (props?.paths && props.paths.length > 0) {
    return props.paths;
  }
  const points = props?.pathPoints || [];
  return [
    {
      id: 'path_0',
      name: 'Path 1',
      pathPoints: points,
      closed: props?.closed !== false,
    },
  ];
}

/**
 * Converts an array of ShapePath objects into a combined SVG path command string.
 */
export function multiPointsToSVGPath(paths: ShapePath[]): string {
  if (!paths || paths.length === 0) return '';
  return paths
    .map((p) => pointsToSVGPath(p.pathPoints, p.closed !== false))
    .filter(Boolean)
    .join(' ');
}

/**
 * Calculates overall bounding box and center across all ShapePaths.
 *
 * Measured one sub-path at a time and then unioned, rather than by pouring
 * every point into one list: run together, the last point of one sub-path and
 * the first of the next look like a segment, and if either carries a handle
 * that phantom curve would be measured as if it were drawn.
 */
export function getCombinedShapeBounds(paths: ShapePath[]) {
  const boxes = (paths || [])
    .filter((path) => (path.pathPoints || []).length > 0)
    .map((path) => getShapeBounds(path.pathPoints, path.closed !== false));
  if (boxes.length === 0) return getShapeBounds([]);

  return boundsBetween(
    Math.min(...boxes.map((box) => box.minX)),
    Math.min(...boxes.map((box) => box.minY)),
    Math.max(...boxes.map((box) => box.maxX)),
    Math.max(...boxes.map((box) => box.maxY)),
  );
}

/**
 * Shifts every point of every sub-path so the combined bounding box center lands on the
 * object's local origin (0, 0). Control points are relative to their anchor, so they are
 * carried along untouched. Returns null when the paths are already centered or empty.
 *
 * The returned dx/dy must be added to the object's x/y for the shape to stay put on screen.
 */
export function recenterShapePaths(paths: ShapePath[]): { paths: ShapePath[]; dx: number; dy: number } | null {
  if (!paths || paths.length === 0) return null;
  if (!paths.some((p) => (p.pathPoints || []).length > 0)) return null;

  const { centerX, centerY } = getCombinedShapeBounds(paths);
  // Rounded so the geometry stays on whole pixels like the rest of the drawing tools
  const dx = Math.round(centerX);
  const dy = Math.round(centerY);
  if (dx === 0 && dy === 0) return null;

  const shifted = paths.map((path) => ({
    ...path,
    pathPoints: (path.pathPoints || []).map((pt) => ({ ...pt, x: pt.x - dx, y: pt.y - dy })),
  }));

  return { paths: shifted, dx, dy };
}

/**
 * One drawable span between two adjacent anchors.
 *
 * The rule for building these — a segment is a cubic exactly when one of the two
 * facing handles is non-zero, and a path gains a closing segment only when it is
 * closed and has more than two points — used to be written out separately by the
 * SVG emitter, the canvas tracer and the hit-test. They have to agree: an outline
 * drawn with a closing segment that a sampler walks without one sends anything
 * riding that path somewhere the shape is not.
 */
export interface ShapeSegment {
  from: ShapePoint;
  to: ShapePoint;
  /** Absolute control points, or null when the segment is a straight line. */
  control: { c1: Point; c2: Point } | null;
}

/** A handle is stored as an offset, so (0, 0) means the anchor is a corner. */
function hasHandle(handle: { x: number; y: number } | undefined): boolean {
  return !!handle && (handle.x !== 0 || handle.y !== 0);
}

function buildSegment(from: ShapePoint, to: ShapePoint): ShapeSegment {
  if (!hasHandle(from.cp2) && !hasHandle(to.cp1)) return { from, to, control: null };

  return {
    from,
    to,
    control: {
      c1: {
        x: from.cp2 ? from.x + from.cp2.x : from.x,
        y: from.cp2 ? from.y + from.cp2.y : from.y,
      },
      c2: {
        x: to.cp1 ? to.x + to.cp1.x : to.x,
        y: to.cp1 ? to.y + to.cp1.y : to.y,
      },
    },
  };
}

/** Every segment of one sub-path, in draw order, closing segment included. */
export function shapeSegments(points: ShapePoint[], closed: boolean): ShapeSegment[] {
  if (!points || points.length < 2) return [];

  const segments: ShapeSegment[] = [];
  for (let i = 1; i < points.length; i++) {
    segments.push(buildSegment(points[i - 1], points[i]));
  }
  // Two points cannot enclose an area, so closing them would only retrace the
  // one leg backwards.
  if (closed && points.length > 2) {
    segments.push(buildSegment(points[points.length - 1], points[0]));
  }
  return segments;
}

/** SVG command for one segment. */
function segmentCommand(segment: ShapeSegment): string {
  if (!segment.control) return ` L ${segment.to.x} ${segment.to.y}`;
  const { c1, c2 } = segment.control;
  return ` C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${segment.to.x} ${segment.to.y}`;
}

/**
 * Converts an array of ShapePoint objects into an SVG path command string.
 * Supports straight line segments and cubic Bezier curve segments.
 */
export function pointsToSVGPath(points: ShapePoint[], closed: boolean = true): string {
  if (!points || points.length === 0) return '';
  if (points.length === 1) {
    return `M ${points[0].x} ${points[0].y}`;
  }

  let pathData = `M ${points[0].x} ${points[0].y}`;
  for (const segment of shapeSegments(points, closed)) {
    pathData += segmentCommand(segment);
  }

  if (closed && points.length > 2) {
    pathData += ' Z';
  }

  return pathData;
}

/** Below this a coefficient is treated as zero, so the solve stays stable. */
const CURVE_EPSILON = 1e-9;

/** A box with the derived figures every caller reads off it. */
function boundsBetween(minX: number, minY: number, maxX: number, maxY: number) {
  // Floored at a pixel so a straight line or a lone point still has a box that
  // can be divided by, which several callers do.
  const width = Math.max(1, maxX - minX);
  const height = Math.max(1, maxY - minY);
  return { minX, minY, maxX, maxY, width, height, centerX: minX + width / 2, centerY: minY + height / 2 };
}

/**
 * Where a cubic doubles back on one axis, as fractions of the way along it.
 *
 * The derivative of a cubic is a quadratic, so there are at most two, and
 * solving for them is exact — no sampling, and no resolution to choose.
 */
function cubicTurns(
  p0: number,
  p1: number,
  p2: number,
  p3: number,
  visit: (t: number) => void,
): void {
  const a = -p0 + 3 * p1 - 3 * p2 + p3;
  const b = 2 * (p0 - 2 * p1 + p2);
  const c = p1 - p0;

  // A vanishing leading term leaves a straight derivative: one turn at most,
  // and none at all when that is flat too.
  if (Math.abs(a) < CURVE_EPSILON) {
    if (Math.abs(b) >= CURVE_EPSILON) visit(-c / b);
    return;
  }

  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) return;
  const root = Math.sqrt(discriminant);
  visit((-b + root) / (2 * a));
  visit((-b - root) / (2 * a));
}

/** One axis of a cubic, a fraction `t` of the way along. */
function cubicAt(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const inv = 1 - t;
  return inv ** 3 * p0 + 3 * inv ** 2 * t * p1 + 3 * inv * t ** 2 * p2 + t ** 3 * p3;
}

/**
 * Calculates bounding box and center for a list of ShapePoints.
 *
 * The box is the curve as drawn, not the hull of its control points. A cubic
 * never reaches its handles, so unioning them made a shape read as larger than
 * it is and pulled its centre towards whichever way they happened to be
 * dragged — by twelve pixels on the `curve` preset, which is what the origin,
 * the centre anchor and every group measurement were all working from.
 * Symmetric handles cancelled out, which is why a circle looked right and hid
 * it.
 */
export function getShapeBounds(points: ShapePoint[], closed: boolean = true) {
  if (!points || points.length === 0) return boundsBetween(0, 0, 100, 100);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const reach = (x: number, y: number) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };

  // Every anchor is on the curve, so the box starts as the box round those.
  let curved = false;
  for (const point of points) {
    reach(point.x, point.y);
    if (hasHandle(point.cp1) || hasHandle(point.cp2)) curved = true;
  }

  // Most shapes have no handles at all — a rectangle, a polygon, a traced
  // outline — and their box is exactly the box round their anchors. Worth
  // asking, because this runs for every shape on every frame of playback and
  // the walk below allocates a segment apiece.
  if (!curved) return boundsBetween(minX, minY, maxX, maxY);

  for (const segment of shapeSegments(points, closed)) {
    if (!segment.control) continue;
    const { from, to, control } = segment;
    const x0 = from.x, x1 = control.c1.x, x2 = control.c2.x, x3 = to.x;
    const y0 = from.y, y1 = control.c1.y, y2 = control.c2.y, y3 = to.y;

    // A turn on either axis is a point of the curve, so both push the box out.
    const visit = (t: number) => {
      if (t <= 0 || t >= 1) return;
      reach(cubicAt(x0, x1, x2, x3, t), cubicAt(y0, y1, y2, y3, t));
    };
    cubicTurns(x0, x1, x2, x3, visit);
    cubicTurns(y0, y1, y2, y3, visit);
  }

  return boundsBetween(minX, minY, maxX, maxY);
}

/**
 * Smoothly interpolates between two arrays of ShapePaths for Morph animations across all sub-paths.
 */
export function interpolateShapePaths(fromPaths: ShapePath[], toPaths: ShapePath[], t: number): ShapePath[] {
  if (!fromPaths || fromPaths.length === 0) return toPaths ? [...toPaths] : [];
  if (!toPaths || toPaths.length === 0) return [...fromPaths];

  const maxLen = Math.max(fromPaths.length, toPaths.length);
  const result: ShapePath[] = [];

  for (let i = 0; i < maxLen; i++) {
    const fPath = fromPaths[i] || fromPaths[fromPaths.length - 1];
    const tPath = toPaths[i] || toPaths[toPaths.length - 1];
    const interpolatedPts = interpolatePathPoints(
      fPath.pathPoints || [],
      tPath.pathPoints || [],
      t,
      fPath.closed !== false,
      tPath.closed !== false,
    );

    result.push({
      id: fPath.id || tPath.id || `path_${i}`,
      name: fPath.name || tPath.name || `Path ${i + 1}`,
      closed: t > 0.5 ? (tPath.closed !== false) : (fPath.closed !== false),
      pathPoints: interpolatedPts,
    });
  }

  return result;
}

/**
 * Smoothly interpolates between two arrays of ShapePoints for Morph animations.
 */
export function interpolatePathPoints(
  from: ShapePoint[],
  to: ShapePoint[],
  t: number,
  // Whether each side encloses an area. The resampler needs it: a closed path's
  // last edge is the one joining the ends back up, and walking only from the
  // first anchor to the last leaves it undivided.
  fromClosed = true,
  toClosed = fromClosed,
): ShapePoint[] {
  if (!from || from.length === 0) return to ? [...to] : [];
  if (!to || to.length === 0) return [...from];

  const maxLen = Math.max(from.length, to.length);

  const normFrom = normalizePointsLength(from, maxLen, fromClosed);
  const normTo = normalizePointsLength(to, maxLen, toClosed);

  return normFrom.map((pFrom, i) => {
    const pTo = normTo[i];

    const x = pFrom.x + (pTo.x - pFrom.x) * t;
    const y = pFrom.y + (pTo.y - pFrom.y) * t;

    let cp1: { x: number; y: number } | undefined;
    if (pFrom.cp1 || pTo.cp1) {
      const fromCp1 = pFrom.cp1 || { x: 0, y: 0 };
      const toCp1 = pTo.cp1 || { x: 0, y: 0 };
      cp1 = {
        x: fromCp1.x + (toCp1.x - fromCp1.x) * t,
        y: fromCp1.y + (toCp1.y - fromCp1.y) * t,
      };
    }

    let cp2: { x: number; y: number } | undefined;
    if (pFrom.cp2 || pTo.cp2) {
      const fromCp2 = pFrom.cp2 || { x: 0, y: 0 };
      const toCp2 = pTo.cp2 || { x: 0, y: 0 };
      cp2 = {
        x: fromCp2.x + (toCp2.x - fromCp2.x) * t,
        y: fromCp2.y + (toCp2.y - fromCp2.y) * t,
      };
    }

    return { id: pFrom.id || pTo.id, x, y, cp1, cp2 };
  });
}

/**
 * Resample a sub-path to exactly `targetLen` anchors, following its outline.
 *
 * Two shapes can only be morphed anchor for anchor, so the shorter one has to
 * grow points. Where those points go is the whole of whether a morph looks
 * right, and this had three separate reasons not to.
 *
 * **The new anchors sat on the chord, not on the curve.** They were placed by
 * lerping between the two neighbouring anchors, so a circle drawn with four
 * anchors and resampled to ten collapsed onto the straight lines between them —
 * a circle morphing into a star became a lumpy polygon the instant the
 * animation started, and snapped back to a circle the instant it was removed.
 * They now come off the cubic itself.
 *
 * **The handles came from the wrong ends.** A segment from `p1` to `p2` is
 * shaped by `p1.cp2` and `p2.cp1` — `buildSegment` says so — and this read
 * `p1.cp1` and `p2.cp2`, which belong to the two *neighbouring* segments. A
 * synthesized anchor inherited the curvature of stretches it did not lie on.
 * The handles are now the exact sub-curve controls: for a piece of a cubic
 * spanning `h` of its parameter, the control offsets are the derivative there
 * times `h/3`, which is an identity rather than an approximation.
 *
 * **A closed path's last edge was never resampled.** The walk ran from the
 * first anchor to the last, which is the open-path reading, so the edge joining
 * them back up received nothing: a square grown from four points to eight came
 * out with seven short edges and one of full length. Morphing that against a
 * shape whose ring *was* evenly divided skewed the correspondence by a whole
 * edge, and one corner swept across the shape while the others barely moved.
 *
 * A straight segment stays straight and a corner stays a corner: handles are
 * only emitted where the source segment had them, because a zero handle is how
 * this codebase spells "corner".
 */
export function normalizePointsLength(
  pts: ShapePoint[],
  targetLen: number,
  closed: boolean,
): ShapePoint[] {
  if (pts.length >= targetLen) return pts;

  const segments = shapeSegments(pts, closed);
  if (segments.length === 0) {
    // Nothing to walk along: one point, or none. Repeat what there is, so the
    // arrays still correspond and the morph is a still frame rather than NaN.
    return Array.from({ length: targetLen }, () => ({ ...(pts[0] ?? { x: 0, y: 0 }) }));
  }

  // An open path's anchors span both ends, so the last one lands on the last
  // point. A closed path's ring has no last point — placing one there would
  // duplicate the first — so the samples stop one step short of the way round.
  const step = closed
    ? segments.length / targetLen
    : segments.length / Math.max(1, targetLen - 1);

  const result: ShapePoint[] = [];
  for (let i = 0; i < targetLen; i++) {
    const along = i * step;
    const index = Math.min(segments.length - 1, Math.floor(along));
    const local = along - index;
    const segment = segments[index];

    if (!segment.control) {
      // A straight run: the point on the chord *is* the point on the curve, and
      // handles here would turn a corner into a curve.
      result.push({
        x: segment.from.x + (segment.to.x - segment.from.x) * local,
        y: segment.from.y + (segment.to.y - segment.from.y) * local,
      });
      continue;
    }

    const cubic: BezierPoints = [segment.from, segment.control.c1, segment.control.c2, segment.to];
    const at = bezierPoint(cubic, local);
    const slope = bezierTangent(cubic, local);
    const reach = step / 3;

    result.push({
      x: at.x,
      y: at.y,
      cp1: { x: -slope.x * reach, y: -slope.y * reach },
      cp2: { x: slope.x * reach, y: slope.y * reach },
    });
  }

  return result;
}

export type ShapePresetType = 'hexagon' | 'star' | 'triangle' | 'curve' | 'square' | 'circle';

/**
 * A fresh id for a path point or a sub-path.
 *
 * One helper because there were five spellings of this across three files, and
 * one of them was `pt_${Date.now()}` with no random part at all: two points
 * created in the same millisecond took the same id, and React reuses the node
 * it already has for a key it has already seen. Nothing looks a point up by id
 * — morph pairing is positional and sub-paths are indexed — so the reconciler
 * is the whole audience, which is exactly why a duplicate is hard to see and
 * shows up as a handle that will not move.
 */
export function pathElementId(prefix: 'pt' | 'path'): string {
  return `${prefix}_${generateId()}`;
}

/** Gives every point of a freshly built outline an id of its own. */
function withPointIds(points: ShapePoint[]): ShapePoint[] {
  return points.map(point => ({ ...point, id: pathElementId('pt') }));
}

/**
 * Creates default shape geometry (Star, Hexagon, Square, Circle, Triangle, Curve).
 */
export function createDefaultShape(type: ShapePresetType = 'hexagon', cx = 0, cy = 0, size = 80): ShapePoint[] {
  // Identified here rather than left blank: a preset's points reached React with
  // no key of their own, so the reconciler fell back to the array index and a
  // point removed from the middle handed its node — and its drag state — to the
  // one that took its place.
  return withPointIds(shapeOutline(type, cx, cy, size));
}

function shapeOutline(type: ShapePresetType, cx: number, cy: number, size: number): ShapePoint[] {
  if (type === 'square') {
    return [
      { x: Math.round(cx - size), y: Math.round(cy - size) },
      { x: Math.round(cx + size), y: Math.round(cy - size) },
      { x: Math.round(cx + size), y: Math.round(cy + size) },
      { x: Math.round(cx - size), y: Math.round(cy + size) },
    ];
  }

  if (type === 'circle') {
    const k = Math.round(size * 0.55228475);
    return [
      { x: Math.round(cx), y: Math.round(cy - size), cp1: { x: -k, y: 0 }, cp2: { x: k, y: 0 } },
      { x: Math.round(cx + size), y: Math.round(cy), cp1: { x: 0, y: -k }, cp2: { x: 0, y: k } },
      { x: Math.round(cx), y: Math.round(cy + size), cp1: { x: k, y: 0 }, cp2: { x: -k, y: 0 } },
      { x: Math.round(cx - size), y: Math.round(cy), cp1: { x: 0, y: k }, cp2: { x: 0, y: -k } },
    ];
  }

  if (type === 'hexagon') {
    const points: ShapePoint[] = [];
    for (let i = 0; i < 6; i++) {
      const angle = (i * 60 - 90) * (Math.PI / 180);
      points.push({
        x: Math.round(cx + size * Math.cos(angle)),
        y: Math.round(cy + size * Math.sin(angle)),
      });
    }
    return points;
  }

  if (type === 'star') {
    const points: ShapePoint[] = [];
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? size : size * 0.45;
      const angle = (i * 36 - 90) * (Math.PI / 180);
      points.push({
        x: Math.round(cx + r * Math.cos(angle)),
        y: Math.round(cy + r * Math.sin(angle)),
      });
    }
    return points;
  }

  if (type === 'curve') {
    return [
      { x: cx - size, y: cy + size / 2, cp2: { x: size * 0.5, y: -size } },
      { x: cx, y: cy - size / 2, cp1: { x: -size * 0.5, y: size * 0.5 }, cp2: { x: size * 0.5, y: -size * 0.5 } },
      { x: cx + size, y: cy + size / 2, cp1: { x: -size * 0.5, y: -size } },
    ];
  }

  return [
    { x: cx, y: cy - size },
    { x: cx + size, y: cy + size },
    { x: cx - size, y: cy + size },
  ];
}

/**
 * Detects shape preset type from ShapePoint array structure.
 */
export function detectShapePreset(points: ShapePoint[] | undefined): ShapePresetType | 'custom' {
  if (!points || points.length === 0) return 'hexagon';
  const hasHandles = points.some(p => (p.cp1 && (p.cp1.x !== 0 || p.cp1.y !== 0)) || (p.cp2 && (p.cp2.x !== 0 || p.cp2.y !== 0)));
  if (!hasHandles) {
    if (points.length === 4) return 'square';
    if (points.length === 6) return 'hexagon';
    if (points.length === 10) return 'star';
    if (points.length === 3) return 'triangle';
  } else {
    if (points.length === 4) return 'circle';
    if (points.length === 3) return 'curve';
  }
  return 'custom';
}

export interface ClosestPathPointResult {
  point: { x: number; y: number };
  distance: number;
  segmentIndex: number;
  /**
   * Where along that segment the point sits, nought to one.
   *
   * Carried out of the hit test rather than recovered afterwards: inserting
   * here has to split the curve at exactly the parameter the sampler landed on,
   * or the new anchor sits beside the outline instead of on it.
   */
  t: number;
}

/** How finely a curved segment is walked when hit-testing the cursor against it. */
const HIT_TEST_CURVE_SAMPLES = 20;

/** Nearest point of one segment to (px, py), or null if it is no closer than `best`. */
function closestOnSegment(
  segment: ShapeSegment,
  px: number,
  py: number,
  best: number,
): { point: Point; distance: number; t: number } | null {
  const { from, to, control } = segment;
  let closest: { point: Point; distance: number; t: number } | null = null;

  if (control) {
    for (let step = 0; step <= HIT_TEST_CURVE_SAMPLES; step++) {
      const t = step / HIT_TEST_CURVE_SAMPLES;
      const inv = 1 - t;
      const x = inv ** 3 * from.x + 3 * inv ** 2 * t * control.c1.x + 3 * inv * t ** 2 * control.c2.x + t ** 3 * to.x;
      const y = inv ** 3 * from.y + 3 * inv ** 2 * t * control.c1.y + 3 * inv * t ** 2 * control.c2.y + t ** 3 * to.y;
      const distance = Math.hypot(px - x, py - y);
      if (distance < (closest?.distance ?? best)) {
        closest = { point: { x: Math.round(x), y: Math.round(y) }, distance, t };
      }
    }
    return closest;
  }

  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq > 0
    ? Math.max(0, Math.min(1, ((px - from.x) * dx + (py - from.y) * dy) / lenSq))
    : 0;

  const projX = from.x + t * dx;
  const projY = from.y + t * dy;
  const distance = Math.hypot(px - projX, py - projY);
  return distance < best
    ? { point: { x: Math.round(projX), y: Math.round(projY) }, distance, t }
    : null;
}

/**
 * Finds the closest point on a shape path to target coordinates (px, py) within a threshold distance.
 */
export function getClosestPointOnShapePath(
  points: ShapePoint[],
  closed: boolean,
  px: number,
  py: number,
  threshold: number = 15
): ClosestPathPointResult | null {
  let bestResult: ClosestPathPointResult | null = null;
  let minDistance = threshold;

  const segments = shapeSegments(points, closed);
  for (let i = 0; i < segments.length; i++) {
    const candidate = closestOnSegment(segments[i], px, py, minDistance);
    if (!candidate) continue;
    minDistance = candidate.distance;
    bestResult = {
      point: candidate.point,
      distance: candidate.distance,
      segmentIndex: i,
      t: candidate.t,
    };
  }

  return bestResult;
}

/**
 * Fewest anchors a sub-path is still a path with.
 *
 * Two describe a line. One describes a dot the editor cannot draw a segment
 * from, and the point tools would have nothing to grab hold of again.
 */
export const MIN_PATH_POINTS = 2;

/**
 * `points` without the given indices, or null if none of them named a point.
 *
 * What is left may be too little to draw a path with. That is deliberately not
 * decided here: a sub-path emptied of its points can be taken out of the shape
 * altogether, which only the caller holding the other sub-paths can know.
 */
export function removeShapePoints(
  points: ShapePoint[],
  indices: readonly number[],
): ShapePoint[] | null {
  const doomed = new Set(indices);
  const remaining = points.filter((_, index) => !doomed.has(index));
  return remaining.length === points.length ? null : remaining;
}

/**
 * Inserts a new point at segmentIndex + 1 in points array.
 */
export function insertPointOnSegment(points: ShapePoint[], segmentIndex: number, newPt: ShapePoint): ShapePoint[] {
  const result = [...points];
  result.splice(segmentIndex + 1, 0, newPt);
  return result;
}

/** Point `t` of the way from `a` to `b`. */
function lerpPoint(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/**
 * Splits one segment at `t`, leaving the outline exactly where it was.
 *
 * De Casteljau: the same construction that evaluates a cubic also hands back
 * the control points of the two halves, so this is an identity rather than an
 * approximation — the curve through the new anchor is the curve that was there
 * before, and nothing on screen moves at the moment of the click.
 *
 * The naive insert this replaces dropped the anchor on the sampled point and
 * left the two handles either side alone. That is a different curve: the
 * outline jumped as the point landed, and an alt-insert — which gave the new
 * anchor handles along the *chord* — put a visible kink in it, because the
 * chord between two anchors is not the tangent at either of them.
 *
 * A straight segment is split without handles. Splitting it as a cubic is
 * arithmetically fine and gives the same line, but it produces non-zero
 * handles, and a zero handle is how this file spells "corner" — `hasHandle`
 * and `detectShapePreset` both read it that way, so a square split in half
 * would stop being recognised as a square.
 */
export function splitSegmentAt(
  points: ShapePoint[],
  segmentIndex: number,
  t: number,
  closed: boolean,
  newId: string,
): ShapePoint[] | null {
  const segments = shapeSegments(points, closed);
  const segment = segments[segmentIndex];
  if (!segment) return null;

  const fromIndex = segmentIndex;
  const toIndex = (segmentIndex + 1) % points.length;

  if (!segment.control) {
    const at = lerpPoint(segment.from, segment.to, t);
    return insertPointOnSegment(points, segmentIndex, {
      id: newId,
      x: Math.round(at.x),
      y: Math.round(at.y),
    });
  }

  const { from, to, control } = segment;
  const a = lerpPoint(from, control.c1, t);
  const b = lerpPoint(control.c1, control.c2, t);
  const c = lerpPoint(control.c2, to, t);
  const d = lerpPoint(a, b, t);
  const e = lerpPoint(b, c, t);
  const at = lerpPoint(d, e, t);

  const result = [...points];
  // Handles are stored as offsets from their own anchor, and a segment
  // `from -> to` is shaped by `from.cp2` and `to.cp1` — see `buildSegment`.
  result[fromIndex] = { ...points[fromIndex], cp2: { x: a.x - from.x, y: a.y - from.y } };
  result[toIndex] = { ...points[toIndex], cp1: { x: c.x - to.x, y: c.y - to.y } };

  return insertPointOnSegment(result, segmentIndex, {
    id: newId,
    x: at.x,
    y: at.y,
    cp1: { x: d.x - at.x, y: d.y - at.y },
    cp2: { x: e.x - at.x, y: e.y - at.y },
  });
}

