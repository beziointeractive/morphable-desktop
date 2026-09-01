/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { Point } from '@/engine/Types';
import { MS_PER_SECOND, PERCENT } from '../core/constants';
import { clamp } from '../core/utils';

/**
 * The shutter, shared by everything in the editor that smears.
 *
 * A text animation blurs one glyph along its own travel and a move animation
 * blurs a whole object along its path, but the two differ only in what they
 * measure the velocity of: past that point they want the same shutter width,
 * the same ceiling and the same ladder of copies, or the same speed would read
 * as two different amounts of blur depending on which one drew it.
 *
 * Pure on purpose — the engine derives the smear and has no canvas, while the
 * renderer draws it and has nothing else.
 */

/** Half-width of the central difference used to sample speed, in progress. */
export const MOTION_BLUR_EPSILON = 1e-3;

/**
 * Speed is expressed as pixels per frame at this rate, so the blur is a function
 * of how fast the animation actually is rather than only of how far it travels.
 */
export const MOTION_BLUR_REFERENCE_FPS = 60;

/**
 * How far the streak is exaggerated past the distance a subject physically
 * covers in one frame.
 *
 * A true shutter smears a 50px travel over a second by about five pixels, which
 * is correct and invisible. This is a stylistic effect, not a simulation: full
 * intensity opens the shutter about ten frames wide, which is the smear that
 * actually reads as speed on screen.
 */
export const MOTION_BLUR_GAIN = 10;

/** Past this the streak stops reading as motion and starts reading as a fault. */
export const MOTION_BLUR_MAX_PX = 120;

/** Below this a copy lands on top of the subject and only makes it look bolder. */
export const MOTION_BLUR_MIN_PX = 1;

/** Half strength, so the switch opens on an effect that is visible but not loud. */
export const DEFAULT_MOTION_BLUR_INTENSITY = 50;

/**
 * Spacing between the copies that make up a streak, in object-space pixels.
 *
 * Fixed rather than a fixed sample count, so a long smear gets more copies
 * instead of a visible comb of separated ghosts, and a short one gets two or
 * three instead of a dozen piled up in the same place.
 *
 * Two pixels rather than four because an export renders at a higher pixel
 * ratio, which doubles the gap on screen — and a gap that reads as a soft edge
 * in the editor reads as a distinct band in the file.
 */
export const MOTION_BLUR_SAMPLE_SPACING_PX = 2;

/**
 * Enough copies that the longest permitted smear still meets that spacing.
 *
 * The two constants have to be chosen together: a cap below
 * `MOTION_BLUR_MAX_PX / MOTION_BLUR_SAMPLE_SPACING_PX` does not fail, it
 * silently widens the spacing on exactly the long, fast smears where the
 * banding is most visible. There is a test pinning the relationship.
 */
export const MOTION_BLUR_MAX_SAMPLES = MOTION_BLUR_MAX_PX / MOTION_BLUR_SAMPLE_SPACING_PX;

/**
 * What a streak composites to where its copies all overlap, as a fraction of the
 * opacity the subject would have had unblurred.
 *
 * Constant, and that is the point. An earlier version spread a fixed quantity of
 * ink along the streak, so a subject's opacity fell as it sped up — physically
 * right, and wrong here: fade already dims a unit, and dimming it again by an
 * amount that tracks its speed made a bouncing line of text ripple light and
 * dark as each unit's speed oscillated. Blur spreads light along the trail; it
 * does not decide how much there is. Fade alone does that.
 *
 * A shade under 1 because the ceiling is what the trail's gradient is measured
 * against — at exactly 1 every copy would be fully opaque and the streak would
 * be a solid bar with a hard edge.
 */
export const MOTION_BLUR_STREAK_COVERAGE = 0.95;

/**
 * A usable intensity, whatever was stored.
 *
 * The one guard on the value, and it is here because this is where every route
 * in converges: a project file's animations are restored by spreading what was
 * on disk, so a hand-edited or truncated one reaches the shutter unchecked, and
 * a non-number would multiply the whole streak to NaN and draw nothing.
 */
export function normaliseMotionBlurIntensity(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_MOTION_BLUR_INTENSITY;
  return clamp(raw, 0, PERCENT);
}

/** No motion, so nothing to smear along. */
const NO_SMEAR: Point = { x: 0, y: 0 };

/**
 * The streak a subject travelling at `velocity` leaves, in its own pixels.
 *
 * Velocity is measured in pixels per unit of the animation's progress, which is
 * the only rate either caller can derive without remembering the previous
 * frame. Dividing by the duration is what makes the result physical: the same
 * travel over 200ms smears twenty times harder than over four seconds.
 *
 * Points along the direction of travel. The copies trail the *negative* of it,
 * which is the drawing side's business.
 */
export function smearVector(
  velocity: Point,
  durationMs: number,
  intensityPercent: number,
): Point {
  if (durationMs <= 0) return NO_SMEAR;
  const magnitude = Math.hypot(velocity.x, velocity.y);
  if (magnitude === 0) return NO_SMEAR;

  const msPerFrame = MS_PER_SECOND / MOTION_BLUR_REFERENCE_FPS;
  const perFrame = magnitude * msPerFrame / durationMs;
  const pixels = clamp(
    perFrame * (intensityPercent / PERCENT) * MOTION_BLUR_GAIN,
    0,
    MOTION_BLUR_MAX_PX,
  );
  return { x: (velocity.x / magnitude) * pixels, y: (velocity.y / magnitude) * pixels };
}

/** Whether a smear is long enough to be worth drawing copies for. */
export function isSmearVisible(smear: Point | undefined | null): smear is Point {
  if (!smear) return false;
  return Math.hypot(smear.x, smear.y) >= MOTION_BLUR_MIN_PX;
}

/**
 * The absolute opacity of each copy in a streak, head first, for a subject whose
 * unblurred opacity is `targetAlpha`.
 *
 * The copy count follows the length so the spacing stays constant: a long smear
 * reads as continuous instead of as a comb of separate ghosts, and a short one
 * does not pile a dozen copies onto the same pixels and merely embolden the
 * subject. Index 0 is the head the caller draws last.
 *
 * Copies composite rather than add, so their opacities are not shares of the
 * target — they are solved for it. Writing the transparency each copy leaves as
 * `(1 - coverage) ^ (weight / total)` makes the product across the whole streak
 * exactly `1 - coverage` wherever the copies overlap, whatever the count. That
 * is what keeps a subject's brightness a function of its fade alone: without it,
 * opacity moves with the copy count, the copy count moves with the smear length,
 * and the smear length moves with speed — so a bouncing line of text ripples
 * light and dark as each unit's speed oscillates.
 *
 * Points nearer the tail are reached by fewer copies, and that partial coverage
 * is what draws the trail's gradient.
 */
export function streakAlphas(smearPx: number, targetAlpha: number): number[] {
  const taps = Math.min(
    MOTION_BLUR_MAX_SAMPLES,
    Math.max(1, Math.ceil(smearPx / MOTION_BLUR_SAMPLE_SPACING_PX)),
  );
  const ramp = Array.from({ length: taps + 1 }, (_, index) => 1 - index / (taps + 1));
  const total = ramp.reduce((sum, weight) => sum + weight, 0);

  const transparency = 1 - clamp(targetAlpha * MOTION_BLUR_STREAK_COVERAGE, 0, 1);
  return ramp.map(weight => 1 - Math.pow(transparency, weight / total));
}
