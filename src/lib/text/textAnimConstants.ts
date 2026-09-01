/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { TextAnimKind } from '@/engine/Types';

/**
 * Tuning for the text animation kinds.
 *
 * Every number here is a judgement about how a motion reads on screen rather
 * than a fact about the geometry, so they live together where they can be
 * compared and adjusted, instead of scattered through the maths that uses them.
 */

/**
 * How far above the baseline a glyph's optical centre sits, as a fraction of the
 * font size. Konva draws text on the alphabetic baseline, so a glyph scaled about
 * the y it is handed pivots at its feet and appears to sink as it grows.
 */
export const GLYPH_VERTICAL_CENTRE_RATIO = 0.35;

/** Degrees to radians, for the per-glyph rotation the renderer applies. */
export const DEGREES_TO_RADIANS = Math.PI / 180;

/**
 * Bounds on the explicit position, scale and rotation.
 *
 * The position is a % of the object's box like `offset`, but signed and allowed
 * past 100 — a unit entering from twice a title's width away is a normal thing
 * to ask for, where an offset of 200% is not. The slider covers this range; the
 * number box beside it accepts anything and is clamped back into it.
 */
export const POSITION_MAX_PERCENT = 200;
/**
 * Above zero because the scale is interpolated geometrically, and zero has no
 * logarithm. At a hundredth the glyph is invisible anyway, so nothing is lost.
 */
export const SCALE_MIN = 0.01;
export const SCALE_MAX = 50;
/**
 * How far the scale *slider* reaches, which is well short of the ceiling.
 *
 * A slider spanning the whole range would put every ordinary value inside its
 * first tenth and make 1.05x impossible to land on. It covers the everyday span
 * at usable precision; the number box beside it accepts the rest.
 */
export const SCALE_SLIDER_MAX = 5;
export const ROTATION_MAX_DEGREES = 360;

/**
 * What full elasticity multiplies the pose's overshoot by, and how the slider
 * ramps up to it.
 *
 * The two are chosen together so that `SCALE * 0.5^CURVE === 1`: the midpoint of
 * the slider is the kind's own spring, which is why the default sits there
 * rather than at the end. Above it the response accelerates, so the top of the
 * range is genuinely extreme rather than merely twice normal.
 *
 * The cost is fineness in the damping half — a curve steep enough to reach
 * eight times at the top is shallow near the bottom. Worth it, because that
 * half only has to get from "no spring" to "normal", where the upper half has
 * to cover everything past it.
 */
export const ELASTICITY_SCALE = 8;
export const ELASTICITY_CURVE = 3;

/**
 * Bounce is a damped spring, and these bound the three controls that shape it.
 *
 * Frequency counts whole oscillations across a unit's window, so it is a count
 * and not a percentage — and it has to stay a whole number, because the spring's
 * oscillatory term only vanishes at the end of the window when it completes an
 * exact number of cycles. A fractional frequency would leave every unit resting
 * a little short of where it belongs.
 */
export const BOUNCE_MIN_FREQUENCY = 1;
export const BOUNCE_MAX_FREQUENCY = 8;

/** Amplitude 50% is the textbook spring; the headroom above it is for exaggeration. */
export const BOUNCE_AMPLITUDE_SCALE = 2;

/**
 * Decay 0% still damps, because an undamped spring never settles — it would ring
 * at full height right up to the end of its window and stop dead.
 */
export const BOUNCE_MIN_DECAY_RATE = 2;
export const BOUNCE_MAX_DECAY_RATE = 12;

/** The scale a typewriter unit pops on from. */
export const TYPEWRITER_MIN_SCALE = 0.4;
/**
 * Fraction of a unit's window spent fading in. Short enough to read as an
 * instant appearance, long enough to antialias the frame it lands on — a truly
 * binary gate makes the pop scale invisible and aliases hard.
 */
export const TYPEWRITER_ALPHA_RAMP = 0.15;

/**
 * Fraction of its window a snapping unit takes to arrive. It then holds dead
 * still for the remainder, and that hold is what reads as a hard stop rather
 * than as a fast ease.
 */
export const SNAP_ARRIVAL_FRACTION = 0.6;

/**
 * Barycentric weights for the `mix` kind, which blends all three behaviours on
 * every unit rather than assigning a different one to each. Equal thirds today;
 * named so a future control can expose them.
 */
export const MIX_WEIGHTS: Readonly<Record<Exclude<TextAnimKind, 'mix'>, number>> = {
  bounce: 1 / 3,
  typewriter: 1 / 3,
  snapping: 1 / 3,
};

/**
 * How far a unit's own drop shadow may reach, in object-space pixels.
 *
 * Generous rather than tight: this shadow is a lift-off effect on text that may
 * be hundreds of pixels tall, so the ceiling is there to catch a typo in the
 * number box, not to express taste.
 */
export const SHADOW_MAX_BLUR_PX = 200;
export const SHADOW_MAX_OFFSET_PX = 200;

