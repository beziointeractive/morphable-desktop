/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

/** Points taken along a curve when drawing it. */
export const EASING_CURVE_SAMPLES = 48;

/** Decimal places kept in generated path data, enough for a sub-pixel path. */
const PATH_PRECISION = 2;

/**
 * A vertical span so flat that fitting it to the box would magnify rounding
 * noise into a visible wobble. Curves below it are drawn against a unit span.
 */
const MIN_VALUE_SPAN = 1e-6;

export interface EasingCurveGeometry {
  /** Path data for the curve itself. */
  curve: string;
  /** Path data for the straight line the curve is read against. */
  baseline: string;
}

const round = (value: number): number => {
  const factor = 10 ** PATH_PRECISION;
  return Math.round(value * factor) / factor;
};

/**
 * Draw instructions for an easing curve inside a box of the given size.
 *
 * The vertical range is taken from the curve rather than assumed to be [0, 1],
 * because the interesting easings are exactly the ones that leave it: a back
 * or elastic curve fitted to a unit box has its overshoot — its whole
 * character — clipped off at the frame.
 *
 * The returned strings are SVG path data, which both an inline `<svg>` and a
 * canvas `Path2D` accept, so a curve drawn on screen and a curve baked into a
 * cached thumbnail cannot drift apart.
 */
export function buildEasingCurveGeometry(
  sample: (t: number) => number,
  width: number,
  height: number,
  padding: number
): EasingCurveGeometry {
  const values: number[] = [];
  for (let step = 0; step <= EASING_CURVE_SAMPLES; step++) {
    const value = sample(step / EASING_CURVE_SAMPLES);
    values.push(Number.isFinite(value) ? value : 0);
  }

  // The endpoints anchor the range so that curves which never overshoot all
  // share one framing, and a flat curve still reads as flat.
  const lowest = Math.min(0, ...values);
  const highest = Math.max(1, ...values);
  const span = highest - lowest < MIN_VALUE_SPAN ? 1 : highest - lowest;

  const innerWidth = Math.max(1, width - padding * 2);
  const innerHeight = Math.max(1, height - padding * 2);

  const toX = (t: number) => round(padding + t * innerWidth);
  const toY = (value: number) => round(padding + (1 - (value - lowest) / span) * innerHeight);

  const curve = values
    .map((value, index) => {
      const command = index === 0 ? 'M' : 'L';
      return `${command} ${toX(index / EASING_CURVE_SAMPLES)},${toY(value)}`;
    })
    .join(' ');

  const baseline = `M ${toX(0)},${toY(0)} L ${toX(1)},${toY(1)}`;

  return { curve, baseline };
}
