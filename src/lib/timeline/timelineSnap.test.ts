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
  collectSnapTargets,
  findEdgeSnap,
  resolveSnap,
  snapToleranceMs,
  SNAP_PIXEL_RADIUS,
} from './timelineSnap';

const items = [
  { id: 'a', start: 0, end: 1000 },
  { id: 'b', start: 1500, end: 2500 },
];

describe('collectSnapTargets', () => {
  it('offers both edges of every clip', () => {
    const times = collectSnapTargets({ items }).map((t) => t.time);
    expect(times).toEqual([0, 1000, 1500, 2500]);
  });

  it('drops the edges of the clips being dragged', () => {
    const times = collectSnapTargets({ items, excludeIds: ['b'] }).map((t) => t.time);
    expect(times).toEqual([0, 1000]);
  });

  it('includes the playhead and the end of the scene when given them', () => {
    const targets = collectSnapTargets({ items, playhead: 800, sceneDuration: 10000 });
    expect(targets).toContainEqual({ time: 800, kind: 'playhead' });
    expect(targets).toContainEqual({ time: 10000, kind: 'scene-end' });
  });

  it('keeps one target per time so a shared edge is not weighed twice', () => {
    const targets = collectSnapTargets({
      items: [...items, { id: 'c', start: 1000, end: 3000 }],
    });
    expect(targets.filter((t) => t.time === 1000)).toHaveLength(1);
  });

  it('ignores negative and non-finite positions', () => {
    const times = collectSnapTargets({
      items: [{ id: 'a', start: -500, end: Number.NaN }],
      sceneDuration: null,
    }).map((t) => t.time);
    expect(times).toEqual([0]);
  });
});

describe('findEdgeSnap', () => {
  const targets = collectSnapTargets({ items });

  it('latches onto the nearest edge inside the tolerance', () => {
    const snap = findEdgeSnap([1480], targets, 50);
    expect(snap).toEqual({ delta: 20, target: { time: 1500, kind: 'clip-start' } });
  });

  it('leaves the gesture alone when nothing is close enough', () => {
    expect(findEdgeSnap([1200], targets, 50)).toBeNull();
  });

  it('lets a clip latch by whichever end is closer to a target', () => {
    // A 510ms clip dragged so its end comes closer to the clip at 1500 than
    // its start does to the one ending at 1000.
    const snap = findEdgeSnap([985, 1495], targets, 50);
    expect(snap?.target.time).toBe(1500);
    expect(snap?.delta).toBe(5);
  });

  it('never snaps when the tolerance has collapsed to nothing', () => {
    expect(findEdgeSnap([1500], targets, 0)).toBeNull();
  });
});

describe('resolveSnap', () => {
  const targets = collectSnapTargets({ items });

  it('prefers a clip edge over the grid', () => {
    const { delta, target } = resolveSnap({
      edges: [1480],
      targets,
      toleranceMs: 50,
      gridInterval: 125,
    });
    expect(delta).toBe(20);
    expect(target?.kind).toBe('clip-start');
  });

  it('falls back to rounding the anchor onto the grid', () => {
    const { delta, target } = resolveSnap({
      edges: [1200, 1700],
      targets,
      toleranceMs: 10,
      gridInterval: 125,
    });
    expect(1200 + delta).toBe(1250);
    expect(target).toBeNull();
  });

  it('leaves the position untouched with both modes off', () => {
    expect(resolveSnap({ edges: [1234], targets: [], toleranceMs: 50, gridInterval: null }))
      .toEqual({ delta: 0, target: null });
  });

  it('still grids when edge snapping is off', () => {
    const { delta } = resolveSnap({ edges: [1480], targets: [], toleranceMs: 50, gridInterval: 125 });
    expect(1480 + delta).toBe(1500);
  });
});

describe('snapToleranceMs', () => {
  it('holds the radius at a fixed pixel distance whatever the zoom', () => {
    expect(snapToleranceMs(1000, 10000)).toBe(SNAP_PIXEL_RADIUS * 10);
    expect(snapToleranceMs(5000, 10000)).toBe(SNAP_PIXEL_RADIUS * 2);
  });

  it('returns nothing to snap within when the track has no width', () => {
    expect(snapToleranceMs(0, 10000)).toBe(0);
  });
});
