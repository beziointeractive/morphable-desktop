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
import { buildArcTable, buildPacingCurve, momentumEase, pacedArcFraction, sampleArcTable } from './shapePathSampling';
import { createDefaultShape } from './shape';
import type { ShapePath, ShapePoint } from '@/engine/Types';

const point = (x: number, y: number, extra: Partial<ShapePoint> = {}): ShapePoint => ({ x, y, ...extra });

const path = (pathPoints: ShapePoint[], closed = false): ShapePath => ({
  id: 'p',
  pathPoints,
  closed,
});

/** A right-angled dog-leg: 10px across, then 200px down. */
const unevenLegs = path([point(0, 0), point(10, 0), point(10, 200)]);

const total = (subject: ShapePath): number => {
  const { lengths } = buildArcTable(subject);
  return lengths[lengths.length - 1];
};

describe('buildArcTable', () => {
  it('measures a straight run as its own length', () => {
    expect(total(path([point(0, 0), point(30, 40)]))).toBeCloseTo(50, 10);
  });

  it('walks the closing leg of a closed path', () => {
    const square = [point(0, 0), point(10, 0), point(10, 10), point(0, 10)];
    expect(total(path(square, false))).toBeCloseTo(30, 10);
    expect(total(path(square, true))).toBeCloseTo(40, 10);
  });

  it('flattens a curve into more than the two points it is drawn between', () => {
    const curved = path([
      point(0, 0, { cp2: { x: 40, y: 0 } }),
      point(100, 0, { cp1: { x: -40, y: -80 } }),
    ]);
    expect(buildArcTable(curved).points.length).toBeGreaterThan(2);
  });

  it('measures a curve as longer than the straight line across it', () => {
    const bowed = path([
      point(0, 0, { cp2: { x: 0, y: 60 } }),
      point(100, 0, { cp1: { x: 0, y: 60 } }),
    ]);
    expect(total(bowed)).toBeGreaterThan(100);
  });

  it('drops coincident samples, so every step has a direction to report', () => {
    const { points, lengths } = buildArcTable(path([point(5, 5), point(5, 5), point(15, 5)]));
    expect(points).toHaveLength(2);
    expect(lengths).toEqual([0, 10]);
  });
});

describe('sampleArcTable', () => {
  it('starts on the first anchor and ends on the last', () => {
    // Exactly, not nearly: a finished move that lands a float away from its end
    // displaces every animation chained after it.
    const table = buildArcTable(unevenLegs);
    expect(sampleArcTable(table, 0)).toMatchObject({ x: 0, y: 0 });
    expect(sampleArcTable(table, 1)).toMatchObject({ x: 10, y: 200 });
  });

  it('measures progress by distance, not by which leg it is on', () => {
    // Halfway along a 10px leg followed by a 200px one is 105px in, which is
    // most of the way down the long leg. Sharing the clock per leg the way
    // `waypointPoint` does would put it at the joint instead.
    const halfway = sampleArcTable(buildArcTable(unevenLegs), 0.5);
    expect(halfway!.x).toBeCloseTo(10, 10);
    expect(halfway!.y).toBeCloseTo(95, 10);
  });

  it('keeps an even speed, so equal slices of time cover equal distance', () => {
    const table = buildArcTable(unevenLegs);
    const at = (t: number) => sampleArcTable(table, t)!;
    const first = at(0.25);
    const second = at(0.5);
    const third = at(0.75);
    const legOne = Math.hypot(second.x - first.x, second.y - first.y);
    const legTwo = Math.hypot(third.x - second.x, third.y - second.y);
    expect(legOne).toBeCloseTo(legTwo, 6);
  });

  it('reports the heading in degrees, the way objects store rotation', () => {
    const across = sampleArcTable(buildArcTable(path([point(0, 0), point(10, 0)])), 0.5);
    expect(across!.angle).toBeCloseTo(0, 10);

    const down = sampleArcTable(buildArcTable(path([point(0, 0), point(0, 10)])), 0.5);
    expect(down!.angle).toBeCloseTo(90, 10);
  });

  it('clamps a progress that runs past either end', () => {
    const table = buildArcTable(unevenLegs);
    expect(sampleArcTable(table, -1)).toMatchObject({ x: 0, y: 0 });
    expect(sampleArcTable(table, 2)).toMatchObject({ x: 10, y: 200 });
  });

  it('has nothing to report for a path with no length', () => {
    // Null rather than the origin, which is a real place on the stage: the
    // caller has to be able to tell "nowhere" from "(0, 0)".
    expect(sampleArcTable(buildArcTable(path([point(7, 7)])), 0.5)).toBeNull();
    expect(sampleArcTable(buildArcTable(path([point(7, 7), point(7, 7)])), 0.5)).toBeNull();
    expect(sampleArcTable(buildArcTable(path([])), 0)).toBeNull();
  });
});

describe('momentumEase', () => {
  it('leaves the clock alone at zero', () => {
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      expect(momentumEase(t, 0)).toBe(t);
    }
  });

  it('starts and finishes exactly where it should, at any weight', () => {
    // A traversal that lands a float short of the end leaves the object off the
    // last point, and everything chained after it inherits the gap.
    for (const momentum of [0.25, 0.5, 1]) {
      expect(momentumEase(0, momentum)).toBe(0);
      expect(momentumEase(1, momentum)).toBe(1);
    }
  });

  it('holds back at both ends and makes the time up in the middle', () => {
    expect(momentumEase(0.2, 1)).toBeLessThan(0.2);
    expect(momentumEase(0.8, 1)).toBeGreaterThan(0.8);
    expect(momentumEase(0.5, 1)).toBeCloseTo(0.5, 10);
  });

  it('never goes backwards', () => {
    let previous = -1;
    for (let step = 0; step <= 20; step++) {
      const value = momentumEase(step / 20, 0.7);
      expect(value).toBeGreaterThan(previous);
      previous = value;
    }
  });
});

describe('buildPacingCurve', () => {
  /** A right angle: 100 across, then 100 down, with the corner at half length. */
  const rightAngle = path([point(0, 0), point(100, 0), point(100, 100)]);

  const circle = (): ShapePath => ({
    id: 'circle',
    pathPoints: createDefaultShape('circle', 0, 0, 80),
    closed: true,
  });

  it('has nothing to say at zero momentum', () => {
    // Null is the caller's signal to walk the arc directly, which is what keeps
    // an animation that does not ask for this bit-identical to before.
    expect(buildPacingCurve(buildArcTable(rightAngle), 0, false)).toBeNull();
  });

  it('has nothing to say about a path with no length', () => {
    expect(buildPacingCurve(buildArcTable(path([point(3, 3)])), 1, false)).toBeNull();
  });

  it('still starts at the first point and ends at the last', () => {
    const pacing = buildPacingCurve(buildArcTable(rightAngle), 1, false)!;
    expect(pacedArcFraction(pacing, 0)).toBe(0);
    expect(pacedArcFraction(pacing, 1)).toBe(1);
  });

  it('spends longer crossing a corner than crossing a straight', () => {
    const pacing = buildPacingCurve(buildArcTable(rightAngle), 1, false)!;
    const stations = pacing.times.length - 1;
    const across = (from: number, to: number) =>
      pacing.times[Math.round(to * stations)] - pacing.times[Math.round(from * stations)];

    // The same tenth of the path either side of the bend, against a tenth of
    // the opening straight.
    expect(across(0.45, 0.55)).toBeGreaterThan(across(0, 0.1) * 1.5);
  });

  it('leaves an even curve alone, because only the variation counts', () => {
    // A weight that is the same everywhere normalises away, so a circle is
    // still walked at a constant speed however heavy the object is.
    const pacing = buildPacingCurve(buildArcTable(circle()), 1, true)!;
    for (const t of [0.25, 0.5, 0.75]) {
      expect(pacedArcFraction(pacing, t)).toBeCloseTo(t, 2);
    }
  });

  it('never goes backwards along the path', () => {
    const pacing = buildPacingCurve(buildArcTable(rightAngle), 1, false)!;
    let previous = -1;
    for (let step = 0; step <= 40; step++) {
      const arc = pacedArcFraction(pacing, step / 40);
      expect(arc).toBeGreaterThan(previous);
      previous = arc;
    }
  });
});
