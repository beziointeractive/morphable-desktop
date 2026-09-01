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
import { approximateBezierForEasing, createCubicBezier, getEasingFunction } from './easing';
import { EASING_FUNCTIONS, DEFAULT_CUSTOM_EASING, type EasingName, type EasingPoints } from '../core/constants';

describe('createCubicBezier', () => {
  it('pins endpoints to 0 and 1', () => {
    const ease = createCubicBezier(0.25, 0.1, 0.25, 1.0);
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
  });

  it('clamps inputs outside [0, 1]', () => {
    const ease = createCubicBezier(0.25, 0.1, 0.25, 1.0);
    expect(ease(-0.5)).toBe(0);
    expect(ease(1.5)).toBe(1);
  });

  it('returns identity when control points are linear', () => {
    const ease = createCubicBezier(0.3, 0.3, 0.7, 0.7);
    expect(ease(0.42)).toBeCloseTo(0.42, 5);
  });

  it('is monotonically increasing for a standard ease curve', () => {
    const ease = createCubicBezier(0.42, 0, 0.58, 1);
    let previous = 0;
    for (let t = 0.05; t <= 1; t += 0.05) {
      const value = ease(t);
      expect(value).toBeGreaterThanOrEqual(previous);
      previous = value;
    }
  });
});

describe('getEasingFunction', () => {
  it('returns the named preset', () => {
    expect(getEasingFunction('easeInQuad')).toBe(EASING_FUNCTIONS.easeInQuad);
  });

  it('falls back to linear for undefined names', () => {
    expect(getEasingFunction(undefined)).toBe(EASING_FUNCTIONS.linear);
  });

  it('builds a bezier for custom easing', () => {
    const ease = getEasingFunction('custom', [0.42, 0, 0.58, 1]);
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
    expect(ease(0.5)).toBeCloseTo(0.5, 2);
  });

  it('uses the default control points when custom values are missing', () => {
    const ease = getEasingFunction('custom');
    const reference = createCubicBezier(...DEFAULT_CUSTOM_EASING);
    expect(ease(0.3)).toBeCloseTo(reference(0.3), 10);
  });
});

describe('EASING_FUNCTIONS', () => {
  it('every preset maps 0 to ~0 and 1 to ~1', () => {
    for (const [name, fn] of Object.entries(EASING_FUNCTIONS)) {
      expect(fn(0), `${name}(0)`).toBeCloseTo(0, 5);
      expect(fn(1), `${name}(1)`).toBeCloseTo(1, 5);
    }
  });
});

describe('approximateBezierForEasing', () => {
  const worstError = (points: EasingPoints, target: (t: number) => number): number => {
    const curve = createCubicBezier(...points);
    let worst = 0;

    for (let step = 1; step < 40; step++) {
      const t = step / 40;
      worst = Math.max(worst, Math.abs(curve(t) - target(t)));
    }

    return worst;
  };

  it('reproduces the easings a bezier can express', () => {
    const expressible: (keyof typeof EASING_FUNCTIONS)[] = [
      'linear',
      'easeInQuad',
      'easeOutQuad',
      'easeInOutQuad',
      'easeInCubic',
      'easeOutCubic',
      'easeInOutCubic',
      'easeInQuart',
      'easeOutQuart',
      'easeInCirc',
      'easeOutCirc',
      'easeInBack',
      'easeOutBack',
    ];

    for (const name of expressible) {
      const points = approximateBezierForEasing(name);
      expect(worstError(points, EASING_FUNCTIONS[name]), name).toBeLessThan(0.02);
    }
  });

  it('returns a straight line for linear, with handles that can be told apart', () => {
    const [x1, y1, x2, y2] = approximateBezierForEasing('linear');

    expect(x1).toBeCloseTo(y1, 2);
    expect(x2).toBeCloseTo(y2, 2);
    // Both handles landing on one point is an exact fit the user cannot drag.
    expect(Math.abs(x2 - x1)).toBeGreaterThan(0.1);
  });

  it('returns a curve the graph can open for every built-in easing', () => {
    for (const name of Object.keys(EASING_FUNCTIONS) as EasingName[]) {
      const [x1, y1, x2, y2] = approximateBezierForEasing(name);

      expect(x1, name).toBeGreaterThanOrEqual(0);
      expect(x1, name).toBeLessThanOrEqual(1);
      expect(x2, name).toBeGreaterThanOrEqual(0);
      expect(x2, name).toBeLessThanOrEqual(1);
      expect(Number.isFinite(y1), name).toBe(true);
      expect(Number.isFinite(y2), name).toBe(true);
    }
  });

  it('answers the same way every time it is asked', () => {
    expect(approximateBezierForEasing('easeOutBounce')).toEqual(
      approximateBezierForEasing('easeOutBounce')
    );
  });
});

describe('getEasingFunction — a name the document chose', () => {
  /** Names that reach through a plain object literal into Object.prototype. */
  const INHERITED = ['toString', 'valueOf', 'constructor'] as const;

  it.each(INHERITED)('falls back to linear for the inherited member %s', name => {
    // `name in EASING_FUNCTIONS` was true for these and the value is a
    // function, so the guard passed and a prototype method was returned as the
    // easing. Called with a receiver of `undefined`, everything it drove
    // became NaN — at open, before the user touched anything.
    const eased = getEasingFunction(name as unknown as EasingName);

    expect(eased(0)).toBe(0);
    expect(eased(0.5)).toBe(0.5);
    expect(eased(1)).toBe(1);
  });

  it('still resolves every name the table really carries', () => {
    for (const name of Object.keys(EASING_FUNCTIONS)) {
      expect(getEasingFunction(name as EasingName)).toBe(
        EASING_FUNCTIONS[name as keyof typeof EASING_FUNCTIONS],
      );
    }
  });
});
