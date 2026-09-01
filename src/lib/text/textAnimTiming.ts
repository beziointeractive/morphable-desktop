/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { TextAnimOrder } from '@/engine/Types';
import { PERCENT } from '../core/constants';
import { clamp } from '../core/utils';

/** The slice of the animation's span one unit occupies. */
export interface UnitWindow {
  /** Width of a unit's window as a fraction of the whole span. */
  width: number;
  /** Gap between the starts of consecutive units, as a fraction of the whole span. */
  step: number;
}

/**
 * How the span is divided between units at a given stagger.
 *
 * `width + (n - 1) * step === 1` for every stagger and every count, which is what
 * makes the animation's `duration` the total span with no renormalisation: the
 * last unit finishes exactly at the end however tightly the units are packed.
 *
 * At stagger 0 the width is 1 and the step 0, so every unit shares the whole
 * span. At stagger 100 both are `1/n`, so the units are disjoint and back to
 * back. With one unit the width is 1 whatever the stagger, which is how
 * `resolution: 'all'` ignores stagger without a special case.
 */
export function unitWindow(unitCount: number, staggerPercent: number): UnitWindow {
  const count = Math.max(1, Math.floor(unitCount));
  const stagger = clamp(staggerPercent / PERCENT, 0, 1);
  const step = stagger / count;
  // Written as `1 - (count - 1) * step` rather than as an equivalent rearranged
  // expression so that, for the last unit, `globalProgress - rank * step` and
  // `width` are the same floating-point value and the division lands on exactly
  // 1 rather than on 0.9999999999999998. A finished unit that is a hair short of
  // 1 is not the identity, and everything chained after it is displaced.
  return { width: 1 - (count - 1) * step, step };
}

/**
 * How far through its own animation one unit is.
 *
 * Linear: easing is applied by the caller to this result, not to the global
 * progress beforehand. Easing first would smear the curve's shape across the
 * stagger and flatten an overshooting curve into a ramp on the late units.
 *
 * The division by `width` needs no zero guard — `unitWindow` never returns a
 * width below `1/count`.
 */
export function unitLocalProgress(
  globalProgress: number,
  unitIndex: number,
  unitCount: number,
  staggerPercent: number,
  order: TextAnimOrder,
): number {
  const count = Math.max(1, Math.floor(unitCount));
  const index = clamp(Math.floor(unitIndex), 0, count - 1);
  const rank = order === 'beginning' ? index : count - 1 - index;
  const { width, step } = unitWindow(count, staggerPercent);
  return clamp((globalProgress - rank * step) / width, 0, 1);
}
