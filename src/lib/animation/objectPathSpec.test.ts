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
  DEFAULT_PATH_MOMENTUM,
  DEFAULT_PATH_ORIENTATION,
  DEFAULT_PATH_SPEED,
  PATH_MOMENTUM_MAX,
  PATH_ORIENTATION_LABELS,
  PATH_SPEED_MAX,
  PATH_SPEED_MIN,
  normaliseObjectPathSpec,
  normalisePathOrientation,
} from './objectPathSpec';
import { PATH_ORIENTATIONS } from '@/engine/Types';

describe('normaliseObjectPathSpec', () => {
  it('passes a complete spec through unchanged', () => {
    const spec = { shapeId: 'obj_1', pathId: 'path_2', speed: 2.5, momentum: 40 };
    expect(normaliseObjectPathSpec(spec)).toEqual(spec);
  });

  it('supplies a pace that was never stored', () => {
    // Both are multiplied into the traversal with no guard at the far end, so a
    // spec saved before they existed would sample the path at NaN and draw the
    // object nowhere at all.
    const patched = normaliseObjectPathSpec({ shapeId: 'a', pathId: 'b' });
    expect(patched?.speed).toBe(DEFAULT_PATH_SPEED);
    expect(patched?.momentum).toBe(DEFAULT_PATH_MOMENTUM);
  });

  it('pulls a pace outside its range back inside it', () => {
    expect(normaliseObjectPathSpec({ shapeId: 'a', pathId: 'b', speed: 500 })?.speed)
      .toBe(PATH_SPEED_MAX);
    expect(normaliseObjectPathSpec({ shapeId: 'a', pathId: 'b', speed: -3 })?.speed)
      .toBe(PATH_SPEED_MIN);
    expect(normaliseObjectPathSpec({ shapeId: 'a', pathId: 'b', momentum: 900 })?.momentum)
      .toBe(PATH_MOMENTUM_MAX);
  });

  it('falls back rather than letting a non-number through', () => {
    const broken = normaliseObjectPathSpec({
      shapeId: 'a', pathId: 'b', speed: Number.NaN, momentum: 'fast',
    });
    expect(broken?.speed).toBe(DEFAULT_PATH_SPEED);
    expect(broken?.momentum).toBe(DEFAULT_PATH_MOMENTUM);
  });

  it('drops an orientation left inside a spec that predates the move owning it', () => {
    // It lives on the animation now, where the other movement types can reach
    // it; the load funnels lift it out before this runs.
    const spec = normaliseObjectPathSpec({ shapeId: 'a', pathId: 'b', orientation: 'local' });
    expect(spec).not.toHaveProperty('orientation');
  });

  it('rejects a reference missing either half', () => {
    expect(normaliseObjectPathSpec({ pathId: 'b', orientation: 'local' })).toBeUndefined();
    expect(normaliseObjectPathSpec({ shapeId: 'a', orientation: 'local' })).toBeUndefined();
    expect(normaliseObjectPathSpec({ shapeId: '', pathId: 'b' })).toBeUndefined();
  });

  it('rejects anything that is not a spec at all', () => {
    expect(normaliseObjectPathSpec(undefined)).toBeUndefined();
    expect(normaliseObjectPathSpec(null)).toBeUndefined();
    expect(normaliseObjectPathSpec('path_1')).toBeUndefined();
  });
});

describe('normalisePathOrientation', () => {
  it('keeps a known orientation', () => {
    expect(normalisePathOrientation('local')).toBe('local');
    expect(normalisePathOrientation('global')).toBe('global');
  });

  it('falls back for one it does not know', () => {
    // A hand-edited or newer file would otherwise miss in a total record and
    // render a blank control.
    expect(normalisePathOrientation('sideways')).toBe(DEFAULT_PATH_ORIENTATION);
    expect(normalisePathOrientation(undefined)).toBe(DEFAULT_PATH_ORIENTATION);
  });
});

describe('PATH_ORIENTATION_LABELS', () => {
  it('names every orientation', () => {
    for (const orientation of PATH_ORIENTATIONS) {
      expect(PATH_ORIENTATION_LABELS[orientation]).toBeTruthy();
    }
  });
});
