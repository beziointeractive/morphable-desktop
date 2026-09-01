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
import { DEFAULT_PROJECT_SETTINGS } from '@/types/project';
import { MAX_FPS, MIN_FPS } from '../core/constants';
import { normaliseProjectSettings } from './projectSettings';

describe('normaliseProjectSettings', () => {
  it('completes a settings block that names nothing', () => {
    // A project file may legitimately carry an empty block. Left as it was, the
    // undefined grid size divided into a drag position and put the object at NaN.
    expect(normaliseProjectSettings({})).toEqual(DEFAULT_PROJECT_SETTINGS);
  });

  it('completes a project that carries no settings at all', () => {
    expect(normaliseProjectSettings(undefined)).toEqual(DEFAULT_PROJECT_SETTINGS);
  });

  it('keeps the values a partial block did name', () => {
    const settings = normaliseProjectSettings({ gridSize: 25, showGrid: false });

    expect(settings.gridSize).toBe(25);
    expect(settings.showGrid).toBe(false);
    expect(settings.gridSnap).toBe(DEFAULT_PROJECT_SETTINGS.gridSnap);
  });

  it('clamps a frame rate to what the encoders accept', () => {
    expect(normaliseProjectSettings({ defaultFPS: 9999 }).defaultFPS).toBe(MAX_FPS);
    expect(normaliseProjectSettings({ defaultFPS: 0 }).defaultFPS).toBe(MIN_FPS);
  });

  it('refuses a grid size of zero', () => {
    // The snap divides by it, and the grid renderer steps by it.
    expect(normaliseProjectSettings({ gridSize: 0 }).gridSize).toBe(1);
  });

  it('falls back on a canvas size no renderer can resolve', () => {
    const settings = normaliseProjectSettings({
      aspectRatio: 'imax' as never,
    });

    expect(settings.aspectRatio).toBe(DEFAULT_PROJECT_SETTINGS.aspectRatio);
  });

  it('falls back on a colour that cannot be parsed', () => {
    const settings = normaliseProjectSettings({ backgroundColor: 'not a colour' });

    expect(settings.backgroundColor).toBe(DEFAULT_PROJECT_SETTINGS.backgroundColor);
  });

  it('keeps a colour written in any form the pickers produce', () => {
    expect(normaliseProjectSettings({ gridColor: 'rgba(255, 0, 0, 0.5)' }).gridColor)
      .toBe('rgba(255, 0, 0, 0.5)');
  });

  it('rejects a non-finite value rather than passing it to the canvas', () => {
    expect(normaliseProjectSettings({ gridOpacity: Number.NaN }).gridOpacity)
      .toBe(DEFAULT_PROJECT_SETTINGS.gridOpacity);
  });

  it('never hands back the shared defaults', () => {
    // The defaults are read on every load; returning the object itself would let
    // the first settings edit rewrite what every later load falls back to.
    expect(normaliseProjectSettings({})).not.toBe(DEFAULT_PROJECT_SETTINGS);
    expect(normaliseProjectSettings({})).not.toBe(normaliseProjectSettings({}));
  });
});

describe('normaliseProjectSettings — settings from a later release', () => {
    it('keeps a setting this build has never heard of', () => {
        // The silent-loss regression. The store holds whatever this returns and
        // the save writes it back, so a rebuild from named fields alone meant
        // opening a newer project in an older build and pressing save deleted
        // the newer settings outright, with nothing on screen to say so.
        const kept = normaliseProjectSettings(
            { gridSize: 40, futureSetting: 'on' } as never,
        ) as Record<string, unknown>;

        expect(kept.futureSetting).toBe('on');
    });

    it('still overrules a known field the file got wrong', () => {
        // Spreading the source first must not let an out-of-range value survive:
        // every known field is reassigned underneath it.
        const settings = normaliseProjectSettings({ gridSize: 0, defaultFPS: 9999 });

        expect(settings.gridSize).toBeGreaterThan(0);
        expect(settings.defaultFPS).toBeLessThanOrEqual(MAX_FPS);
    });
});
