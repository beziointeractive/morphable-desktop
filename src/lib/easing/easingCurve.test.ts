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
import { buildEasingCurveGeometry, EASING_CURVE_SAMPLES } from './easingCurve';

const WIDTH = 100;
const HEIGHT = 60;
const PADDING = 5;

const pointsOf = (path: string): { x: number; y: number }[] =>
  path.split(/[ML]\s*/).filter(Boolean).map((pair) => {
    const [x, y] = pair.trim().split(',').map(Number);
    return { x, y };
  });

describe('buildEasingCurveGeometry', () => {
  it('spans the padded box from left to right', () => {
    const { curve } = buildEasingCurveGeometry((t) => t, WIDTH, HEIGHT, PADDING);
    const points = pointsOf(curve);

    expect(points).toHaveLength(EASING_CURVE_SAMPLES + 1);
    expect(points[0].x).toBe(PADDING);
    expect(points[points.length - 1].x).toBe(WIDTH - PADDING);
  });

  it('puts the start at the bottom and the end at the top', () => {
    const { curve } = buildEasingCurveGeometry((t) => t, WIDTH, HEIGHT, PADDING);
    const points = pointsOf(curve);

    expect(points[0].y).toBe(HEIGHT - PADDING);
    expect(points[points.length - 1].y).toBe(PADDING);
  });

  it('draws a linear curve along its own baseline', () => {
    const { curve, baseline } = buildEasingCurveGeometry((t) => t, WIDTH, HEIGHT, PADDING);
    const [start, end] = pointsOf(baseline);
    const points = pointsOf(curve);

    expect(start).toEqual(points[0]);
    expect(end).toEqual(points[points.length - 1]);
  });

  it('keeps an overshooting curve inside the box', () => {
    const overshoot = (t: number) => (t < 1 ? t * 1.6 : 1);
    const { curve } = buildEasingCurveGeometry(overshoot, WIDTH, HEIGHT, PADDING);

    for (const point of pointsOf(curve)) {
      expect(point.y).toBeGreaterThanOrEqual(PADDING);
      expect(point.y).toBeLessThanOrEqual(HEIGHT - PADDING);
    }
  });

  it('leaves room below for a curve that dips under zero', () => {
    const anticipate = (t: number) => (t < 0.5 ? -0.4 * t : t);
    const { curve, baseline } = buildEasingCurveGeometry(anticipate, WIDTH, HEIGHT, PADDING);
    const [start] = pointsOf(baseline);
    const lowest = Math.max(...pointsOf(curve).map((point) => point.y));

    expect(lowest).toBeGreaterThan(start.y);
    expect(lowest).toBeLessThanOrEqual(HEIGHT - PADDING);
  });

  it('draws a curve that never moves rather than dividing by its own span', () => {
    const { curve } = buildEasingCurveGeometry(() => 0, WIDTH, HEIGHT, PADDING);

    for (const point of pointsOf(curve)) {
      expect(Number.isFinite(point.y)).toBe(true);
    }
  });

  it('treats a curve that returns nothing usable as zero', () => {
    const { curve } = buildEasingCurveGeometry(() => Number.NaN, WIDTH, HEIGHT, PADDING);

    for (const point of pointsOf(curve)) {
      expect(Number.isFinite(point.y)).toBe(true);
    }
  });
});
