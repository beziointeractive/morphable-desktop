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
  getShapePaths,
  getShapeBounds,
  getCombinedShapeBounds,
  pointsToSVGPath,
  multiPointsToSVGPath,
  recenterShapePaths,
  createDefaultShape,
  insertPointOnSegment,
  splitSegmentAt,
  removeShapePoints,
  shapeSegments,
} from './shape';
import { bezierPoint } from '../animation/pathInterpolation';
import type { BezierPoints, ShapePoint, ShapePath } from '@/engine/Types';

const point = (id: string, x: number, y: number, extra: Partial<ShapePoint> = {}): ShapePoint => ({
  id,
  x,
  y,
  ...extra,
});

const path = (id: string, pathPoints: ShapePoint[], closed = true): ShapePath => ({
  id,
  name: id,
  pathPoints,
  closed,
});

describe('getShapePaths', () => {
  it('returns the modern paths array when present', () => {
    const paths = [path('a', [point('p0', 0, 0)])];
    expect(getShapePaths({ paths })).toBe(paths);
  });

  it('wraps legacy pathPoints into a single sub-path', () => {
    const result = getShapePaths({ pathPoints: [point('p0', 1, 2)], closed: false });
    expect(result).toHaveLength(1);
    expect(result[0].pathPoints).toEqual([point('p0', 1, 2)]);
    expect(result[0].closed).toBe(false);
  });

  it('defaults to a closed empty path for undefined props', () => {
    const result = getShapePaths(undefined);
    expect(result[0].pathPoints).toEqual([]);
    expect(result[0].closed).toBe(true);
  });
});

describe('getShapeBounds', () => {
  it('returns a 100x100 placeholder for an empty point list', () => {
    expect(getShapeBounds([])).toEqual({
      minX: 0, minY: 0, maxX: 100, maxY: 100,
      width: 100, height: 100, centerX: 50, centerY: 50,
    });
  });

  it('gives a single point a minimum 1x1 box centred on itself', () => {
    const bounds = getShapeBounds([point('p0', 10, 20)]);
    expect(bounds.minX).toBe(10);
    expect(bounds.maxY).toBe(20);
    expect(bounds.width).toBe(1);
    expect(bounds.height).toBe(1);
  });

  it('spans every point', () => {
    const bounds = getShapeBounds([point('p0', 0, 0), point('p1', 40, 20), point('p2', -10, 60)]);
    expect(bounds).toMatchObject({ minX: -10, minY: 0, maxX: 40, maxY: 60, width: 50, height: 60 });
    expect(bounds.centerX).toBe(15);
    expect(bounds.centerY).toBe(30);
  });

  it('leaves out the handles of a lone anchor, which draws no curve', () => {
    const bounds = getShapeBounds([point('p0', 0, 0, { cp1: { x: -20, y: 0 }, cp2: { x: 30, y: 10 } })]);
    expect(bounds).toMatchObject({ minX: 0, minY: 0, maxX: 0, maxY: 0 });
  });

  it('measures a curve where it actually reaches, not where its handles point', () => {
    // Both handles pulled 100 down: the curve tops out at 75, three quarters of
    // the way, and the hull of the control points said 100.
    const bounds = getShapeBounds([
      point('p0', 0, 0, { cp2: { x: 0, y: 100 } }),
      point('p1', 100, 0, { cp1: { x: 0, y: 100 } }),
    ], false);
    expect(bounds).toMatchObject({ minX: 0, maxX: 100, minY: 0, maxY: 75 });
  });

  it('measures the closing segment too, when the path closes', () => {
    const points = [
      point('p0', 0, 0, { cp1: { x: 0, y: -60 } }),
      point('p1', 100, 0),
      point('p2', 100, 100, { cp2: { x: 0, y: -60 } }),
    ];
    // The curve back to the first anchor bows above it; left open there is no
    // such curve, so the box stops at the anchors.
    expect(getShapeBounds(points, false).minY).toBe(0);
    expect(getShapeBounds(points, true).minY).toBeLessThan(-15);
  });

  it('leaves a shape with symmetric handles where it was', () => {
    // A circle's handles reach exactly as far as the curve on each axis, which
    // is why measuring the hull looked correct and hid the error everywhere else.
    const circle = getShapeBounds(createDefaultShape('circle', 0, 0, 80));
    expect(circle).toMatchObject({ centerX: 0, centerY: 0, width: 160, height: 160 });
  });

  it('no longer pulls a one-sided curve off centre', () => {
    // The built-in curve preset read as 120 tall centred on -20, against the
    // 95.7 it draws: twelve pixels of error in the origin, the centre anchor,
    // and every group measurement taken through it.
    const curve = getShapeBounds(createDefaultShape('curve', 0, 0, 80));
    expect(curve.centerY).toBeCloseTo(-7.85, 2);
    expect(curve.height).toBeCloseTo(95.69, 2);
  });
});

describe('getCombinedShapeBounds', () => {
  it('falls back to the placeholder box when there are no paths', () => {
    expect(getCombinedShapeBounds([]).width).toBe(100);
  });

  it('spans every sub-path', () => {
    const bounds = getCombinedShapeBounds([
      path('a', [point('p0', 0, 0), point('p1', 10, 10)]),
      path('b', [point('p2', 50, 60)]),
    ]);
    expect(bounds).toMatchObject({ minX: 0, minY: 0, maxX: 50, maxY: 60 });
  });

  it('draws no curve between one sub-path and the next', () => {
    // Poured into one list, the end of the first and the start of the second
    // look like a segment, and their handles would bow it far off the shape.
    const bounds = getCombinedShapeBounds([
      path('a', [point('p0', 0, 0), point('p1', 10, 0, { cp2: { x: 0, y: 500 } })], false),
      path('b', [point('p2', 20, 0, { cp1: { x: 0, y: 500 } }), point('p3', 30, 0)], false),
    ]);
    expect(bounds).toMatchObject({ minX: 0, maxX: 30, minY: 0, maxY: 0 });
  });

  it('takes a single sub-path at its own bounds', () => {
    const only = path('a', [point('p0', -180, -80), point('p1', -20, 80)]);
    expect(getCombinedShapeBounds([only])).toEqual(getShapeBounds(only.pathPoints, true));
  });
});

describe('pointsToSVGPath', () => {
  it('returns an empty string for no points', () => {
    expect(pointsToSVGPath([])).toBe('');
  });

  it('emits a bare move for a single point', () => {
    expect(pointsToSVGPath([point('p0', 5, 6)])).toBe('M 5 6');
  });

  it('uses line segments when no handles are present', () => {
    const pts = [point('p0', 0, 0), point('p1', 10, 0), point('p2', 10, 10)];
    expect(pointsToSVGPath(pts, false)).toBe('M 0 0 L 10 0 L 10 10');
  });

  it('closes the path back to the first point', () => {
    const pts = [point('p0', 0, 0), point('p1', 10, 0), point('p2', 10, 10)];
    expect(pointsToSVGPath(pts, true)).toBe('M 0 0 L 10 0 L 10 10 L 0 0 Z');
  });

  it('emits a cubic curve when either endpoint carries a handle', () => {
    const pts = [
      point('p0', 0, 0, { cp2: { x: 5, y: 0 } }),
      point('p1', 20, 0, { cp1: { x: -5, y: 0 } }),
    ];
    expect(pointsToSVGPath(pts, false)).toBe('M 0 0 C 5 0, 15 0, 20 0');
  });

  it('ignores zero-length handles', () => {
    const pts = [
      point('p0', 0, 0, { cp2: { x: 0, y: 0 } }),
      point('p1', 20, 0, { cp1: { x: 0, y: 0 } }),
    ];
    expect(pointsToSVGPath(pts, false)).toBe('M 0 0 L 20 0');
  });
});

describe('multiPointsToSVGPath', () => {
  it('joins every non-empty sub-path', () => {
    const result = multiPointsToSVGPath([
      path('a', [point('p0', 0, 0), point('p1', 10, 0)], false),
      path('b', []),
      path('c', [point('p2', 50, 0), point('p3', 60, 0)], false),
    ]);
    expect(result).toBe('M 0 0 L 10 0 M 50 0 L 60 0');
  });

  it('returns an empty string for no paths', () => {
    expect(multiPointsToSVGPath([])).toBe('');
  });
});

describe('recenterShapePaths', () => {
  it('returns null when there is nothing to shift', () => {
    expect(recenterShapePaths([])).toBeNull();
    expect(recenterShapePaths([path('a', [])])).toBeNull();
  });

  it('returns null when the shape is already centred', () => {
    expect(recenterShapePaths([path('a', [point('p0', -10, -10), point('p1', 10, 10)])])).toBeNull();
  });

  it('shifts points by the rounded centre and reports the offset', () => {
    const result = recenterShapePaths([path('a', [point('p0', 0, 0), point('p1', 20, 40)])]);
    expect(result).not.toBeNull();
    expect(result!.dx).toBe(10);
    expect(result!.dy).toBe(20);
    expect(result!.paths[0].pathPoints).toEqual([
      point('p0', -10, -20),
      point('p1', 10, 20),
    ]);
  });
});

describe('insertPointOnSegment', () => {
  it('inserts directly after the segment start', () => {
    const pts = [point('p0', 0, 0), point('p1', 20, 0)];
    const result = insertPointOnSegment(pts, 0, point('new', 10, 0));
    expect(result.map(p => p.id)).toEqual(['p0', 'new', 'p1']);
    expect(pts).toHaveLength(2);
  });
});

describe('splitSegmentAt', () => {
  /** One segment as the four control points `bezierPoint` reads. */
  const curveOf = (segment: ReturnType<typeof shapeSegments>[number]): BezierPoints =>
    segment.control
      ? [segment.from, segment.control.c1, segment.control.c2, segment.to]
      : [segment.from, segment.from, segment.to, segment.to];

  const curved = [
    point('p0', 0, 0, { cp2: { x: 40, y: 0 } }),
    point('p1', 100, 100, { cp1: { x: 0, y: -40 } }),
  ];

  it('puts the new anchor exactly on the curve it split', () => {
    const result = splitSegmentAt(curved, 0, 0.5, false, 'new')!;
    const onCurve = bezierPoint(
      [curved[0], { x: 40, y: 0 }, { x: 100, y: 60 }, curved[1]],
      0.5,
    );

    expect(result).toHaveLength(3);
    expect(result[1].x).toBeCloseTo(onCurve.x, 9);
    expect(result[1].y).toBeCloseTo(onCurve.y, 9);
  });

  it('leaves the outline exactly where it was', () => {
    // The whole claim: de Casteljau is an identity, so nothing moves at the
    // moment of the click. The naive insert this replaced left the neighbouring
    // handles alone, which is a different curve.
    //
    // Compared parameter for parameter rather than by nearest sample: the split
    // path carries twice as many samples over the same arc, so a nearest-point
    // comparison measures the sampling step and passes whatever the curve does.
    // The left half over [0,1] is the original over [0,t]; the right half is
    // the original over [t,1].
    const original: BezierPoints = [curved[0], { x: 40, y: 0 }, { x: 100, y: 60 }, curved[1]];

    for (const t of [0.15, 0.5, 0.83]) {
      const split = splitSegmentAt(curved, 0, t, false, 'new')!;
      const [left, right] = shapeSegments(split, false);

      for (let step = 0; step <= 20; step++) {
        const u = step / 20;
        const onLeft = bezierPoint(curveOf(left), u);
        const onRight = bezierPoint(curveOf(right), u);

        expect(onLeft.x).toBeCloseTo(bezierPoint(original, u * t).x, 9);
        expect(onLeft.y).toBeCloseTo(bezierPoint(original, u * t).y, 9);
        expect(onRight.x).toBeCloseTo(bezierPoint(original, t + u * (1 - t)).x, 9);
        expect(onRight.y).toBeCloseTo(bezierPoint(original, t + u * (1 - t)).y, 9);
      }
    }
  });

  it('splits a straight segment without inventing handles', () => {
    // A zero handle is how this file spells "corner": give the halves of a
    // square real handles and `detectShapePreset` stops calling it a square.
    const line = [point('p0', 0, 0), point('p1', 20, 0)];
    const result = splitSegmentAt(line, 0, 0.5, false, 'new')!;

    expect(result[1]).toEqual({ id: 'new', x: 10, y: 0 });
  });

  it('splits the closing segment of a closed path', () => {
    // The last segment runs from the final anchor back to the first, so the new
    // point belongs at the end and the handle it rewrites is on index 0.
    const triangle = [
      point('p0', 0, 0, { cp1: { x: -10, y: 0 } }),
      point('p1', 20, 0),
      point('p2', 20, 20, { cp2: { x: 0, y: 10 } }),
    ];
    const result = splitSegmentAt(triangle, 2, 0.5, true, 'new')!;

    expect(result.map(p => p.id)).toEqual(['p0', 'p1', 'p2', 'new']);
    expect(result[0].cp1).not.toEqual(triangle[0].cp1);
  });

  it('declines a segment index the path does not have', () => {
    expect(splitSegmentAt([point('p0', 0, 0), point('p1', 10, 0)], 7, 0.5, false, 'new')).toBeNull();
  });

  it('is the identity at the ends of the segment', () => {
    // t=0 and t=1 land on the anchors themselves, which is degenerate but must
    // not move anything: a click at the very end of a segment is reachable.
    const atStart = splitSegmentAt(curved, 0, 0, false, 'new')!;
    expect(atStart[1].x).toBeCloseTo(curved[0].x, 9);
    expect(atStart[1].y).toBeCloseTo(curved[0].y, 9);
  });
});

describe('shapeSegments', () => {
  const triangle = [point('p0', 0, 0), point('p1', 10, 0), point('p2', 10, 10)];

  it('walks an open path as one segment per gap between anchors', () => {
    expect(shapeSegments(triangle, false)).toHaveLength(2);
  });

  it('adds the segment back to the first anchor when the path is closed', () => {
    // The closing segment is the one a walker most easily loses, and anything
    // riding the path would then stop short of where the outline is drawn.
    const segments = shapeSegments(triangle, true);
    expect(segments).toHaveLength(3);
    expect(segments[2].from).toBe(triangle[2]);
    expect(segments[2].to).toBe(triangle[0]);
  });

  it('leaves two anchors unclosed, since one leg cannot enclose anything', () => {
    expect(shapeSegments([point('p0', 0, 0), point('p1', 10, 0)], true)).toHaveLength(1);
  });

  it('has nothing to walk with fewer than two anchors', () => {
    expect(shapeSegments([point('p0', 0, 0)], true)).toEqual([]);
    expect(shapeSegments([], true)).toEqual([]);
  });

  it('is straight until one of the two facing handles is non-zero', () => {
    const straight = shapeSegments([point('p0', 0, 0), point('p1', 10, 0)], false);
    expect(straight[0].control).toBeNull();

    const outgoing = shapeSegments([
      point('p0', 0, 0, { cp2: { x: 4, y: 0 } }),
      point('p1', 10, 0),
    ], false);
    expect(outgoing[0].control).not.toBeNull();

    const incoming = shapeSegments([
      point('p0', 0, 0),
      point('p1', 10, 0, { cp1: { x: -4, y: 0 } }),
    ], false);
    expect(incoming[0].control).not.toBeNull();
  });

  it('does not count a zero handle as a curve', () => {
    // A handle is stored as an offset from its anchor, so (0, 0) means the
    // point is a corner rather than a smooth one.
    const segments = shapeSegments([
      point('p0', 0, 0, { cp2: { x: 0, y: 0 } }),
      point('p1', 10, 0, { cp1: { x: 0, y: 0 } }),
    ], false);
    expect(segments[0].control).toBeNull();
  });

  it('reports control points in absolute coordinates', () => {
    const segments = shapeSegments([
      point('p0', 10, 20, { cp2: { x: 5, y: 0 } }),
      point('p1', 40, 20, { cp1: { x: -5, y: 0 } }),
    ], false);
    expect(segments[0].control).toEqual({ c1: { x: 15, y: 20 }, c2: { x: 35, y: 20 } });
  });
});

describe('removeShapePoints', () => {
  const square = [point('p0', 0, 0), point('p1', 10, 0), point('p2', 10, 10), point('p3', 0, 10)];

  it('takes out the indices it is given and leaves the rest in order', () => {
    const result = removeShapePoints(square, [1]);
    expect(result?.map(p => p.id)).toEqual(['p0', 'p2', 'p3']);
  });

  it('takes out several at once, whatever order they were selected in', () => {
    expect(removeShapePoints(square, [2, 0])?.map(p => p.id)).toEqual(['p1', 'p3']);
  });

  it('will empty a path out, leaving what to do about it to the caller', () => {
    // A sub-path with nothing left can be taken out of the shape, and only the
    // caller holding the other sub-paths knows whether it is the last one.
    expect(removeShapePoints(square, [0, 1, 2])).toHaveLength(1);
    expect(removeShapePoints(square, [0, 1, 2, 3])).toEqual([]);
  });

  it('reports nothing to do when the indices name no point', () => {
    expect(removeShapePoints(square, [])).toBeNull();
    expect(removeShapePoints(square, [9])).toBeNull();
  });

  it('leaves the array it was given alone', () => {
    removeShapePoints(square, [1]);
    expect(square).toHaveLength(4);
  });
});
