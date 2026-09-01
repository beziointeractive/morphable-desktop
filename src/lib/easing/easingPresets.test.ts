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
  defaultEasingCacheKey,
  easingPointsEqual,
  MIN_POINT_Y,
  MAX_POINT_Y,
  easingPointsSignature,
  formatEasingCss,
  formatEasingValues,
  makeEasingDuplicateName,
  makeEasingPresetId,
  normalizeEasingPoints,
  parseEasingClipboard,
  parseEasingPreset,
  presetEasingCacheKey,
  presetEasingCacheOwner,
  MAX_EASING_PRESET_NAME_LENGTH,
} from './easingPresets';

describe('normalizeEasingPoints', () => {
  it('holds the time axis inside a single run of the animation', () => {
    expect(normalizeEasingPoints([-0.5, 0, 2, 1])).toEqual([0, 0, 1, 1]);
  });

  it('keeps the overshoot the vertical axis exists for', () => {
    expect(normalizeEasingPoints([0.34, 1.56, 0.64, -0.4])).toEqual([0.34, 1.56, 0.64, -0.4]);
  });

  it('rounds to the precision a preset is stored at', () => {
    expect(normalizeEasingPoints([0.123456, 0.98765, 0.5, 1])).toEqual([0.123, 0.988, 0.5, 1]);
  });

  it('replaces values that are not numbers at all', () => {
    expect(normalizeEasingPoints([Number.NaN, Number.POSITIVE_INFINITY, 0.5, 1])).toEqual([
      0, 0, 0.5, 1,
    ]);
  });
});

describe('easingPointsEqual', () => {
  it('matches identical control points', () => {
    expect(easingPointsEqual([0.25, 0.1, 0.25, 1], [0.25, 0.1, 0.25, 1])).toBe(true);
  });

  it('separates curves that differ anywhere', () => {
    expect(easingPointsEqual([0.25, 0.1, 0.25, 1], [0.25, 0.1, 0.25, 0.9])).toBe(false);
  });
});

describe('makeEasingPresetId', () => {
  it('derives a readable identifier from the name', () => {
    expect(makeEasingPresetId('Soft Pop', [])).toBe('soft-pop');
  });

  it('disambiguates a name that is already taken', () => {
    expect(makeEasingPresetId('Soft Pop', ['soft-pop'])).toBe('soft-pop-2');
    expect(makeEasingPresetId('Soft Pop', ['soft-pop', 'soft-pop-2'])).toBe('soft-pop-3');
  });

  it('falls back when a name carries no usable characters', () => {
    expect(makeEasingPresetId('✨✨', [])).toBe('easing');
  });

  it('produces an identifier that can name a file', () => {
    const id = makeEasingPresetId('Bounce / Snap: 40% !!', []);
    expect(id).toMatch(/^[a-z0-9-]+$/);
  });
});

describe('makeEasingDuplicateName', () => {
  it('marks the copy', () => {
    expect(makeEasingDuplicateName('Soft pop', ['Soft pop'])).toBe('Soft pop copy');
  });

  it('numbers further copies', () => {
    expect(makeEasingDuplicateName('Soft pop', ['Soft pop', 'Soft pop copy'])).toBe(
      'Soft pop copy 2'
    );
  });
});

describe('parseEasingPreset', () => {
  const stored = {
    id: 'soft-pop',
    name: 'Soft pop',
    points: [0.25, 0.1, 0.25, 1],
    createdAt: '2026-08-21T10:00:00.000Z',
    updatedAt: '2026-08-21T11:00:00.000Z',
  };

  it('reads a stored preset', () => {
    expect(parseEasingPreset(stored)).toEqual(stored);
  });

  it('dates a preset that has never been edited by when it was made', () => {
    const { updatedAt: _updatedAt, ...withoutUpdate } = stored;
    expect(parseEasingPreset(withoutUpdate)?.updatedAt).toBe(stored.createdAt);
  });

  it('rejects files that are not presets', () => {
    expect(parseEasingPreset(null)).toBeNull();
    expect(parseEasingPreset({ ...stored, id: '' })).toBeNull();
    expect(parseEasingPreset({ ...stored, points: [0.25, 0.1, 0.25] })).toBeNull();
    expect(parseEasingPreset({ ...stored, points: [0.25, 0.1, 0.25, 'x'] })).toBeNull();
  });

  it('shortens a name too long to display', () => {
    const parsed = parseEasingPreset({ ...stored, name: 'x'.repeat(200) });
    expect(parsed?.name).toHaveLength(MAX_EASING_PRESET_NAME_LENGTH);
  });
});

describe('parseEasingClipboard', () => {
  it('reads a CSS timing function', () => {
    expect(parseEasingClipboard('cubic-bezier(0.25, 0.1, 0.25, 1)')).toEqual([0.25, 0.1, 0.25, 1]);
  });

  it('reads one copied with its property', () => {
    expect(parseEasingClipboard('transition-timing-function: cubic-bezier(0.42, 0, 0.58, 1);'))
      .toEqual([0.42, 0, 0.58, 1]);
  });

  it('reads the bare values this application copies', () => {
    expect(parseEasingClipboard('0.34, 1.56, 0.64, 1')).toEqual([0.34, 1.56, 0.64, 1]);
  });

  it('reads a list written as an array', () => {
    expect(parseEasingClipboard('[0.42, 0, 0.58, 1]')).toEqual([0.42, 0, 0.58, 1]);
  });

  it('reads the CSS keywords', () => {
    expect(parseEasingClipboard('ease-in-out')).toEqual([0.42, 0, 0.58, 1]);
    expect(parseEasingClipboard('linear')).toEqual([0, 0, 1, 1]);
  });

  it('reads an exported preset', () => {
    const preset = JSON.stringify({ name: 'Soft pop', points: [0.2, 0.9, 0.3, 1] });
    expect(parseEasingClipboard(preset)).toEqual([0.2, 0.9, 0.3, 1]);
  });

  it('brings pasted values into range', () => {
    expect(parseEasingClipboard('cubic-bezier(-1, 0, 4, 1)')).toEqual([0, 0, 1, 1]);
  });

  it('reports anything else as nothing to paste', () => {
    expect(parseEasingClipboard('')).toBeNull();
    expect(parseEasingClipboard('https://example.com')).toBeNull();
    expect(parseEasingClipboard('0.25, 0.1, 0.25')).toBeNull();
    expect(parseEasingClipboard('cubic-bezier(a, b, c, d)')).toBeNull();
  });
});

describe('easing clipboard formatting', () => {
  it('round-trips through the values it copies', () => {
    const points = normalizeEasingPoints([0.34, 1.56, 0.64, 1]);
    expect(parseEasingClipboard(formatEasingValues(points))).toEqual(points);
  });

  it('round-trips through the CSS it copies', () => {
    const points = normalizeEasingPoints([0.36, 0, 0.66, -0.56]);
    expect(parseEasingClipboard(formatEasingCss(points))).toEqual(points);
  });
});

describe('easing cache keys', () => {
  it('gives curves of different shapes different keys', () => {
    expect(presetEasingCacheKey('soft-pop', [0.25, 0.1, 0.25, 1])).not.toBe(
      presetEasingCacheKey('soft-pop', [0.25, 0.1, 0.25, 0.9])
    );
  });

  it('gives the same shape the same key, so a render is reused', () => {
    expect(easingPointsSignature([0.25, 0.1, 0.25, 1])).toBe(
      easingPointsSignature([0.25, 0.1, 0.25, 1])
    );
  });

  it('keeps every key inside the character set the host accepts', () => {
    const keys = [
      defaultEasingCacheKey('easeInOutQuad'),
      presetEasingCacheKey('soft-pop', [0.34, 1.56, 0.64, -0.4]),
    ];

    for (const key of keys) expect(key).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('keeps every render of one preset under the same owner', () => {
    const owner = presetEasingCacheOwner('soft-pop');
    const first = presetEasingCacheKey('soft-pop', [0.25, 0.1, 0.25, 1]);
    const second = presetEasingCacheKey('soft-pop', [0.5, 0, 0.5, 1]);

    expect(first.split('__')[0]).toBe(owner);
    expect(second.split('__')[0]).toBe(owner);
  });
});

describe('easingPointsEqual, as the easing graph uses it', () => {
    it('reports an untouched curve as unchanged', () => {
        // B-30: releasing the handle committed whatever was in the ref, so a
        // click on a handle wrote to the document and pushed an undo entry for
        // a change nobody made.
        expect(easingPointsEqual([0.25, 0.1, 0.25, 1], [0.25, 0.1, 0.25, 1])).toBe(true);
    });

    it('notices a change in any one control value', () => {
        expect(easingPointsEqual([0.25, 0.1, 0.25, 1], [0.26, 0.1, 0.25, 1])).toBe(false);
        expect(easingPointsEqual([0.25, 0.1, 0.25, 1], [0.25, 0.1, 0.25, 1.01])).toBe(false);
    });
});

describe('the vertical band, as the graph and the store share it', () => {
    it('is the bound normalisation applies to the vertical axis', () => {
        // B-31: this was a symmetric 3 while the graph could only draw to about
        // 1.33, so a handle dragged past that pinned at the edge while the value
        // carried on changing — and grabbing it again jumped by everything that
        // had accumulated out of sight. The graph now derives its scale from
        // this band, so the range it accepts is the range it can draw.
        const [, y1, , y2] = normalizeEasingPoints([0.5, 99, 0.5, -99]);

        expect(y1).toBe(MAX_POINT_Y);
        expect(y2).toBe(MIN_POINT_Y);
    });

    it('clears the standard overshoot curves at both ends', () => {
        expect(MIN_POINT_Y).toBeLessThan(-0.55);
        expect(MAX_POINT_Y).toBeGreaterThan(1.55);
    });

    it('is wide enough for the standard overshoot curves', () => {
        // `easeInOutBack` is the furthest of them.
        const [, y1, , y2] = normalizeEasingPoints([0.68, -0.55, 0.265, 1.55]);

        expect(y1).toBe(-0.55);
        expect(y2).toBe(1.55);
    });

    it('leaves the horizontal axis alone, which is time and cannot overshoot', () => {
        const [x1, , x2] = normalizeEasingPoints([-1, 0, 5, 1]);

        expect(x1).toBe(0);
        expect(x2).toBe(1);
    });
});
