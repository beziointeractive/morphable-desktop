/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { EASING_FUNCTIONS, DEFAULT_CUSTOM_EASING, type EasingName, type EasingPoints } from '../core/constants';
import { hasOwnKey } from '../interaction/ownKey';
import { normalizeEasingPoints } from './easingPresets';

/**
 * Creates a cubic bezier easing function given 4 control parameters: (x1, y1, x2, y2)
 * P0 = (0, 0), P1 = (x1, y1), P2 = (x2, y2), P3 = (1, 1)
 */
export function createCubicBezier(
  x1: number,
  y1: number,
  x2: number,
  y2: number
): (t: number) => number {
  if (x1 === y1 && x2 === y2) {
    return (t: number) => t;
  }

  // Pre-calculate polynomial coefficients
  const cx = 3.0 * x1;
  const bx = 3.0 * (x2 - x1) - cx;
  const ax = 1.0 - cx - bx;

  const cy = 3.0 * y1;
  const by = 3.0 * (y2 - y1) - cy;
  const ay = 1.0 - cy - by;

  function sampleCurveX(u: number): number {
    return ((ax * u + bx) * u + cx) * u;
  }

  function sampleCurveY(u: number): number {
    return ((ay * u + by) * u + cy) * u;
  }

  function sampleCurveDerivativeX(u: number): number {
    return (3.0 * ax * u + 2.0 * bx) * u + cx;
  }

  function solveCurveX(t: number): number {
    // 1. Try Newton-Raphson iterations
    let u = t;
    for (let i = 0; i < 8; i++) {
      const xEst = sampleCurveX(u) - t;
      if (Math.abs(xEst) < 1e-7) return u;
      const dx = sampleCurveDerivativeX(u);
      if (Math.abs(dx) < 1e-6) break;
      u = u - xEst / dx;
    }

    // 2. Fallback to bisection if Newton-Raphson failed/went out of range
    let low = 0.0;
    let high = 1.0;
    u = t;

    if (u < low) return low;
    if (u > high) return high;

    while (low < high) {
      const xEst = sampleCurveX(u);
      if (Math.abs(xEst - t) < 1e-7) return u;
      if (t > xEst) {
        low = u;
      } else {
        high = u;
      }
      u = (high - low) * 0.5 + low;
    }

    return u;
  }

  return (t: number) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    return sampleCurveY(solveCurveX(t));
  };
}

export function getEasingFunction(
  name?: EasingName,
  customEasing?: [number, number, number, number]
): (t: number) => number {
  if (name === 'custom') {
    const points = customEasing || DEFAULT_CUSTOM_EASING;
    return createCubicBezier(...points);
  }
  if (name && hasOwnKey(EASING_FUNCTIONS, name)) {
    return EASING_FUNCTIONS[name];
  }
  return EASING_FUNCTIONS.linear;
}

export function createCustomEasing(points: number[][]): (t: number) => number {
  if (points.length >= 4) {
    return createCubicBezier(points[1][0], points[1][1], points[2][0], points[2][1]);
  }
  return (t: number) => t;
}

export function interpolate(
  start: number,
  end: number,
  t: number,
  easing?: EasingName,
  customEasing?: [number, number, number, number]
): number {
  const easingFn = getEasingFunction(easing, customEasing);
  return start + (end - start) * easingFn(t);
}

/** Points compared when measuring how closely a bezier tracks an easing. */
const FIT_SAMPLES = 24;

/** Halvings of the search step. Six takes the step from 0.5 to under 0.02,
 *  which is finer than the three decimals a control point is stored to. */
const FIT_PASSES = 6;

const FIT_INITIAL_STEP = 0.5;

/** Moves tried per pass before accepting that the pass has converged. */
const FIT_MOVES_PER_PASS = 8;

/** Time positions the coarse search starts control points from. */
const FIT_TIME_SEEDS = [0, 0.25, 0.5, 0.75, 1];

/** Value positions it starts them from, reaching past [0, 1] so that
 *  anticipation and overshoot are inside the search rather than beyond it. */
const FIT_VALUE_SEEDS = [-0.5, 0, 0.5, 1, 1.5];

/** How many of the coarse candidates are worth refining. */
const FIT_REFINED_CANDIDATES = 4;

const fittedBeziers = new Map<EasingName, EasingPoints>();

/**
 * Where a bezier puts its handles when it has nothing else to say — the
 * placement that traces the diagonal with the handles evenly spread.
 */
const CANONICAL_HANDLES: EasingPoints = [1 / 3, 1 / 3, 2 / 3, 2 / 3];

/**
 * Weight of the pull towards that placement.
 *
 * Deliberately far below the error a fit is judged on, so it decides nothing
 * except between curves that follow the easing equally well. Without it a
 * straight line comes back with both handles stacked in one corner, which is
 * an exact answer that the user then cannot take hold of.
 */
const HANDLE_PRIOR_WEIGHT = 1e-4;

function fitScore(candidate: EasingPoints, target: (t: number) => number): number {
  const curve = createCubicBezier(...candidate);
  let total = 0;

  for (let step = 1; step < FIT_SAMPLES; step++) {
    const t = step / FIT_SAMPLES;
    const difference = curve(t) - target(t);
    total += difference * difference;
  }

  for (let axis = 0; axis < candidate.length; axis++) {
    const drift = candidate[axis] - CANONICAL_HANDLES[axis];
    total += HANDLE_PRIOR_WEIGHT * drift * drift;
  }

  return total;
}

/**
 * The cubic bezier that most closely follows a named easing.
 *
 * Only the bezier families have an exact equivalent; a bounce or an elastic
 * curve reverses direction more times than four control points can express, so
 * what comes back for those is the nearest curve rather than the same one.
 * That is the honest answer to "let me start from this one": the result opens
 * in the graph as a starting shape the user then drags, not as a claim that
 * the two curves are interchangeable.
 *
 * Fitted numerically rather than read from a table of published equivalents,
 * so it tracks this application's easing implementations rather than the ones
 * a table was written against.
 */
export function approximateBezierForEasing(name: EasingName): EasingPoints {
  const cached = fittedBeziers.get(name);
  if (cached) return cached;

  const target = getEasingFunction(name);
  let best: EasingPoints = [...DEFAULT_CUSTOM_EASING];
  let bestError = Number.POSITIVE_INFINITY;

  for (const seed of promisingSeeds(target)) {
    const candidate = refineBezierFit(seed, target);
    const error = fitScore(candidate, target);
    if (error < bestError) {
      bestError = error;
      best = candidate;
    }
  }

  const fitted = normalizeEasingPoints(best);
  fittedBeziers.set(name, fitted);
  return fitted;
}

/**
 * The handful of grid positions worth refining from.
 *
 * Refinement only walks downhill, so where it starts decides which curve it
 * finds; starting from a coarse sweep of the whole space is what keeps an
 * easing like `easeInCubic` from settling into a shape that is merely the best
 * one near an arbitrary first guess.
 */
function promisingSeeds(target: (t: number) => number): EasingPoints[] {
  const scored: { points: EasingPoints; error: number }[] = [];

  for (const x1 of FIT_TIME_SEEDS) {
    for (const y1 of FIT_VALUE_SEEDS) {
      for (const x2 of FIT_TIME_SEEDS) {
        for (const y2 of FIT_VALUE_SEEDS) {
          const points: EasingPoints = [x1, y1, x2, y2];
          scored.push({ points, error: fitScore(points, target) });
        }
      }
    }
  }

  return scored
    .sort((a, b) => a.error - b.error)
    .slice(0, FIT_REFINED_CANDIDATES)
    .map((candidate) => candidate.points);
}

/** The eight directions a handle is tried in, as (time, value) steps. */
const FIT_DIRECTIONS: [number, number][] = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
];

/**
 * Walk the two handles towards a closer fit, halving the step whenever a pass
 * runs out of improvements.
 *
 * A handle moves as a point rather than as two independent numbers, because
 * the shapes that matter here lie along diagonals: sliding a handle along the
 * curve it already sits on takes both of its coordinates at once, and a search
 * that only moves one at a time cannot follow.
 */
function refineBezierFit(seed: EasingPoints, target: (t: number) => number): EasingPoints {
  const current: EasingPoints = [...seed];
  let error = fitScore(current, target);

  for (let pass = 0; pass < FIT_PASSES; pass++) {
    const step = FIT_INITIAL_STEP * 0.5 ** pass;

    for (let move = 0; move < FIT_MOVES_PER_PASS; move++) {
      let improved = false;

      for (const handle of [0, 2]) {
        for (const [timeStep, valueStep] of FIT_DIRECTIONS) {
          const trial: EasingPoints = [...current];
          trial[handle] = Math.max(0, Math.min(1, trial[handle] + timeStep * step));
          trial[handle + 1] += valueStep * step;

          const trialError = fitScore(trial, target);
          if (trialError < error) {
            current[handle] = trial[handle];
            current[handle + 1] = trial[handle + 1];
            error = trialError;
            improved = true;
          }
        }
      }

      if (!improved) break;
    }
  }

  return current;
}
