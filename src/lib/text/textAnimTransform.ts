/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type {
  ActiveTextAnimation,
  TextAnimDirection,
  TextAnimKind,
  TextAnimMode,
  TextAnimSpec,
} from '@/engine/Types';
import { EASING_FUNCTIONS, PERCENT } from '../core/constants';
import { getEasingFunction } from '../easing/easing';
import { MOTION_BLUR_EPSILON, smearVector } from '../animation/motionBlur';
import {
  BOUNCE_AMPLITUDE_SCALE,
  BOUNCE_MAX_DECAY_RATE,
  BOUNCE_MIN_DECAY_RATE,
  ELASTICITY_CURVE,
  ELASTICITY_SCALE,
  MIX_WEIGHTS,
  SNAP_ARRIVAL_FRACTION,
  TYPEWRITER_ALPHA_RAMP,
  TYPEWRITER_MIN_SCALE,
} from './textAnimConstants';
import { unitLocalProgress } from './textAnimTiming';
import { withAlpha } from '../core/colorFormat';
import { clamp } from '../core/utils';

/**
 * A colour a unit is still tinted towards, and how much of it is left to apply.
 *
 * The target is not here: it is the text object's own fill, which only the
 * renderer knows. `mix` is 1 while the unit is fully in the animation's colour
 * and 0 once it has settled onto the object's.
 */
export interface UnitFill {
  color: string;
  mix: number;
}

/**
 * A drop shadow a unit is still carrying, in the object's own pixels.
 *
 * Opacity is folded into `color` rather than kept beside it, so the whole thing
 * blends toward the object's own shadow as one colour — including its fade to
 * nothing on an object that has no shadow to settle onto.
 */
export interface UnitShadow {
  color: string;
  blur: number;
  offsetX: number;
  offsetY: number;
  mix: number;
}

/** What one animation does to one glyph on the frame being drawn. */
export interface UnitTransform {
  dx: number;
  dy: number;
  scaleX: number;
  scaleY: number;
  /** Degrees, about the glyph's own centre. */
  rotation: number;
  alpha: number;
  /** Motion-blur smear in object-space pixels; ghosts trail along the negative of this. */
  smearX: number;
  smearY: number;
  /** Null once the unit has settled, or where the animation sets no colour. */
  fill: UnitFill | null;
  shadow: UnitShadow | null;
}

export const IDENTITY_UNIT_TRANSFORM: UnitTransform = {
  dx: 0, dy: 0, scaleX: 1, scaleY: 1, rotation: 0, alpha: 1, smearX: 0, smearY: 0,
  fill: null, shadow: null,
};

/**
 * Two animations standing on the same glyph.
 *
 * Offsets, rotations and smear add; scale and opacity multiply. A finished `in`
 * is exactly the identity, which is what lets an entrance and an exit chain on
 * one object without either knowing the other exists.
 */
export function composeUnitTransforms(a: UnitTransform, b: UnitTransform): UnitTransform {
  return {
    dx: a.dx + b.dx,
    dy: a.dy + b.dy,
    scaleX: a.scaleX * b.scaleX,
    scaleY: a.scaleY * b.scaleY,
    rotation: a.rotation + b.rotation,
    alpha: a.alpha * b.alpha,
    smearX: a.smearX + b.smearX,
    smearY: a.smearY + b.smearY,
    // Colour and shadow cannot be summed or multiplied, so the later animation
    // takes them — the last-writer-wins rule the runtime already applies to
    // properties. A settled animation reports null rather than its own colour at
    // zero strength, which is what lets an exit take the colour over from an
    // entrance that has finished with it.
    fill: b.fill ?? a.fill,
    shadow: b.shadow ?? a.shadow,
  };
}

/** Which way an `in` arrives from and an `out` departs towards. */
const DIRECTION_AXIS: Record<TextAnimDirection, { x: number; y: number }> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

/**
 * An `in` starts displaced against its direction of travel; an `out` ends
 * displaced along it. One sign covers both, so every direction behaves the same
 * way in each mode without eight cases.
 */
const MODE_SIGN: Record<TextAnimMode, number> = { in: -1, out: 1 };

function isVertical(direction: TextAnimDirection): boolean {
  return direction === 'up' || direction === 'down';
}

/**
 * How far a unit travels, in object-space pixels.
 *
 * Vertical directions measure the offset against the object's height and
 * horizontal ones against its width, so the same percentage reads as the same
 * amount of motion whichever way a title is shaped.
 */
function travelDistance(spec: TextAnimSpec, objectWidth: number, objectHeight: number): number {
  const extent = isVertical(spec.direction) ? objectHeight : objectWidth;
  return (spec.offset / PERCENT) * Math.max(0, extent);
}

/**
 * The explicit position, in object-space pixels, added to the direction travel.
 *
 * No mode sign, unlike the travel: `direction` names where a unit comes *from*,
 * so it has to flip for an exit, where a position names the displacement itself
 * and the same vector is already "where it starts" for an entrance and "where it
 * ends" for an exit.
 */
function positionOffset(
  spec: TextAnimSpec,
  objectWidth: number,
  objectHeight: number,
): { x: number; y: number } {
  return {
    x: (spec.positionX / PERCENT) * Math.max(0, objectWidth),
    y: (spec.positionY / PERCENT) * Math.max(0, objectHeight),
  };
}

/** What one kind does to a unit at appearance progress `a`, before fade. */
interface KindResult {
  /** Fraction of the journey completed: 0 is fully displaced, 1 is at rest. */
  arrived: number;
  /**
   * How far through its arrival the unit is, monotonically.
   *
   * What the fade rides, and separate from `arrived` for two reasons. It has to
   * rise steadily — a bounce's `arrived` oscillates, and an opacity tracking
   * that would pulse with every swing of the spring. And it has to follow the
   * *motion* rather than the clock: the kinds ease hard, so a fade on linear
   * time finishes long after the travel does and the travel goes unseen.
   */
  settled: number;
  /**
   * How far through settling its size and angle the unit is.
   *
   * A third curve because `typewriter` pins `arrived` at 1 to say "never
   * travels", and the explicit scale and rotation are not travel — riding
   * `arrived` would leave both controls dead on that kind. For every other kind
   * this equals `arrived`, so size, angle and position settle as one motion.
   */
  posed: number;
  /**
   * The same curve with its spring taken out, which is where the pose sits at
   * zero elasticity.
   *
   * Per kind rather than reused from `settled`, because the two differ for a
   * typewriter: its fade rides the clock, while its pose should still follow its
   * own pop. Substituting the clock there left an 8x scale lingering large and
   * bulging against the pop underneath it.
   */
  unsprung: number;
  /** Scale along the direction of travel. */
  along: number;
  /** Scale across it. */
  cross: number;
  alpha: number;
}

const AT_REST: KindResult = {
  arrived: 1, settled: 1, posed: 1, unsprung: 1, along: 1, cross: 1, alpha: 1,
};

/**
 * How far through its own appearance a unit is, on two clocks.
 *
 * Anything periodic has to read `even`. The animation's easing curve warps time
 * — an ease-out flattens as it approaches the end, so equal steps along it take
 * progressively longer in real time. A curve that merely settles does not care,
 * but a spring's period stretches with the warp and its bounces grind slower and
 * slower towards the finish.
 */
interface UnitClock {
  /** Appearance progress along the animation's easing curve. */
  eased: number;
  /** Appearance progress in even time. */
  even: number;
}

/**
 * Travels the whole offset like `snapping`, but on a spring: it carries past its
 * resting place, swings back, and rings down to a stop.
 *
 * Written as a damped harmonic oscillator, which splits cleanly into the two
 * things the controls address:
 *
 *     rise(a) = (1 - e^(-D·a)) / (1 - e^(-D))     the settle, normalised so the
 *                                                 unit does arrive by the end
 *     ring(a) = A · e^(-D·a) · (1 - cos(2π·F·a))  the oscillation about it
 *
 * `ring` is zero at both ends — at the start because the cosine is 1, at the end
 * because F is a whole number of cycles — so a unit begins exactly at its offset
 * and finishes exactly at rest whatever the three controls say. That matters
 * beyond neatness: a finished entrance has to compose as the identity or every
 * exit chained after it starts displaced.
 *
 * Scale is left alone deliberately. Driving squash-and-stretch off the ringing
 * is what made this jitter — the oscillation is fast by design, and a glyph
 * whose size tracks it reads as flicker rather than as weight.
 */
function bounceKind(clock: UnitClock, spec: TextAnimSpec): KindResult {
  // Even time, not the eased clock: a spring supplies its own arrival curve, and
  // running one through a second one stretches its period as the animation
  // finishes, so the bounces slow to a crawl instead of keeping their rhythm.
  const a = clock.even;
  if (a >= 1) return AT_REST;

  const decayRate = BOUNCE_MIN_DECAY_RATE
    + (spec.bounceDecay / PERCENT) * (BOUNCE_MAX_DECAY_RATE - BOUNCE_MIN_DECAY_RATE);
  const amplitude = (spec.bounceAmplitude / PERCENT) * BOUNCE_AMPLITUDE_SCALE;
  const envelope = Math.exp(-decayRate * a);

  const rise = (1 - envelope) / (1 - Math.exp(-decayRate));
  const ring = amplitude * envelope * (1 - Math.cos(2 * Math.PI * spec.bounceFrequency * a));

  // The fade rides the envelope alone: including the ring would pulse the
  // glyph's opacity in step with every swing of the spring.
  return { ...AT_REST, arrived: rise + ring, settled: rise, posed: rise + ring, unsprung: rise };
}

/** Never travels: the unit simply appears, popping up to full size as it lands. */
function typewriterKind(clock: UnitClock): KindResult {
  const a = clock.eased;
  const pop = EASING_FUNCTIONS.easeOutBack(a);
  const scale = TYPEWRITER_MIN_SCALE + (1 - TYPEWRITER_MIN_SCALE) * pop;
  return {
    arrived: 1,
    // Nothing travels here, so the clock is the only progress there is.
    settled: a,
    // Size and angle do settle, on the same curve as the pop above, so an
    // explicit scale or rotation reads as part of the same gesture.
    posed: pop,
    // Clipped: the pop rises monotonically and then carries past its target, so
    // the overshoot is the only spring there is to take out.
    unsprung: Math.min(pop, 1),
    along: scale,
    cross: scale,
    alpha: clamp(a / TYPEWRITER_ALPHA_RAMP, 0, 1),
  };
}

/**
 * Travels fast and stops dead.
 *
 * `easeOutQuart` is monotone and bounded by 1, so it cannot overshoot, and the
 * cap arrives at a fraction of the window rather than at its end — the unit then
 * holds perfectly still, and that hold is the hard stop.
 */
function snappingKind(clock: UnitClock): KindResult {
  const arrived = EASING_FUNCTIONS.easeOutQuart(Math.min(1, clock.eased / SNAP_ARRIVAL_FRACTION));
  // Monotone and bounded by 1, so it has no spring to take out.
  return { ...AT_REST, arrived, settled: arrived, posed: arrived, unsprung: arrived };
}

/**
 * All three behaviours at once on every unit, rather than a different one per
 * unit. Position and scale are weighted means; opacity is a product, because
 * averaging it would leave a unit two-thirds visible before its turn.
 */
function mixKind(clock: UnitClock, spec: TextAnimSpec): KindResult {
  const parts: [KindResult, number][] = [
    [bounceKind(clock, spec), MIX_WEIGHTS.bounce],
    [typewriterKind(clock), MIX_WEIGHTS.typewriter],
    [snappingKind(clock), MIX_WEIGHTS.snapping],
  ];
  return parts.reduce<KindResult>(
    (acc, [part, weight]) => ({
      arrived: acc.arrived + part.arrived * weight,
      settled: acc.settled + part.settled * weight,
      posed: acc.posed + part.posed * weight,
      unsprung: acc.unsprung + part.unsprung * weight,
      along: acc.along + part.along * weight,
      cross: acc.cross + part.cross * weight,
      alpha: acc.alpha * part.alpha,
    }),
    { arrived: 0, settled: 0, posed: 0, unsprung: 0, along: 0, cross: 0, alpha: 1 },
  );
}

const KINDS: Record<TextAnimKind, (clock: UnitClock, spec: TextAnimSpec) => KindResult> = {
  bounce: bounceKind,
  typewriter: typewriterKind,
  snapping: snappingKind,
  mix: mixKind,
};

/**
 * Appearance progress on both clocks: 1 means fully arrived and at rest.
 *
 * An `out` is the time-reverse of the matching `in` — stagger still runs
 * forward, only what the kind is handed flips. A spring's overshoot then becomes
 * an anticipation wind-up before departure, which is what an exit wants and
 * costs nothing.
 */
function appearance(spec: TextAnimSpec, unitProgress: number, ease: (t: number) => number): UnitClock {
  const flip = (value: number) => (spec.mode === 'in' ? value : 1 - value);
  return { eased: flip(ease(unitProgress)), even: flip(unitProgress) };
}

/** The fraction of its journey a unit has covered, at a given global progress. */
function arrivedAt(
  active: ActiveTextAnimation,
  globalProgress: number,
  unitIndex: number,
  unitCount: number,
  ease: (t: number) => number,
): number {
  const { spec } = active;
  const local = unitLocalProgress(globalProgress, unitIndex, unitCount, spec.stagger, spec.order);
  return KINDS[spec.kind](appearance(spec, local, ease), spec).arrived;
}

/**
 * Speed of the unit along its travel, in journey-fractions per unit of global
 * progress, from a central difference.
 *
 * Analytic rather than remembered: the evaluator is a stateless fold that never
 * reads the previous frame, so a velocity carried between frames would be wrong
 * the moment the user scrubbed. Sampling in *global* progress is the right space
 * — a unit whose window is a fraction of the span covers its distance in that
 * fraction of the wall clock, so a high stagger blurs harder, for free.
 */
function travelSpeed(
  active: ActiveTextAnimation,
  unitIndex: number,
  unitCount: number,
  ease: (t: number) => number,
): number {
  const before = Math.max(0, active.progress - MOTION_BLUR_EPSILON);
  const after = Math.min(1, active.progress + MOTION_BLUR_EPSILON);
  const span = after - before;
  if (span <= 0) return 0;
  const delta = arrivedAt(active, after, unitIndex, unitCount, ease)
    - arrivedAt(active, before, unitIndex, unitCount, ease);
  return delta / span;
}

/**
 * The motion-blur streak, in object-space pixels along the direction of motion.
 *
 * `travelX`/`travelY` are the whole displacement — the direction offset and the
 * explicit position summed — so a position-only entrance smears along its own
 * diagonal. Scale and rotation contribute nothing: that is a decision, not an
 * oversight, since a glyph growing or turning in place is not travelling.
 *
 * Zero for a kind that does not translate, which is why a typewriter never
 * blurs. Everything past the velocity is `smearVector`, shared with the move
 * animations so one speed reads as one amount of blur wherever it is drawn.
 */
function motionSmear(
  active: ActiveTextAnimation,
  unitIndex: number,
  unitCount: number,
  ease: (t: number) => number,
  travelX: number,
  travelY: number,
): { smearX: number; smearY: number } {
  const { spec, durationMs } = active;
  if (!spec.motionBlur) return { smearX: 0, smearY: 0 };

  // Displacement is `travel * (1 - arrived)`, so the unit moves *against* the
  // travel vector as it arrives. Getting this sign wrong trails the ghosts in
  // front of the glyph, which reads as the text arriving before its own blur.
  const speed = travelSpeed(active, unitIndex, unitCount, ease);
  const smear = smearVector(
    { x: -travelX * speed, y: -travelY * speed },
    durationMs,
    spec.motionBlurIntensity,
  );
  return { smearX: smear.x, smearY: smear.y };
}

/**
 * How much of the pose is still to come, at a point on the kind's curve.
 *
 * Size and angle settle on their own curve, which differs from the travel's
 * only for typewriter — see `posed`. Elasticity scales the part of it that
 * carries past the target; the curve never dips below its own settle, so that
 * excursion is the whole of what there is to shape. Half the slider is the
 * kind's own spring, so the value can exaggerate as well as damp.
 */
function poseRemaining(kind: KindResult, spec: TextAnimSpec): number {
  const elastic = ELASTICITY_SCALE
    * Math.pow(spec.elasticity / PERCENT, ELASTICITY_CURVE);
  const overshoot = Math.max(0, kind.posed - 1);
  // Below the natural spring the *baseline* fades out too, not just the
  // overshoot. Clipping the overshoot alone left a bounce's ring intact
  // underneath it, so at zero a rotation still reached its target, drifted back
  // out a degree or two and settled a second time. At and above natural this
  // term is 1, so everything from the midpoint up is untouched.
  const spring = Math.min(elastic, 1);
  const base = kind.unsprung + (Math.min(kind.posed, 1) - kind.unsprung) * spring;
  return 1 - (base + overshoot * elastic);
}

/**
 * Everything one text animation does to one glyph on this frame.
 *
 * Object width and height are the measured size of the text node, which is what
 * the offset percentage is relative to.
 */
export function unitTransform(
  active: ActiveTextAnimation,
  unitIndex: number,
  unitCount: number,
  objectWidth: number,
  objectHeight: number,
): UnitTransform {
  const { spec } = active;
  const ease = getEasingFunction(active.easingName, active.customEasing);
  const local = unitLocalProgress(
    active.progress, unitIndex, unitCount, spec.stagger, spec.order,
  );
  const clock = appearance(spec, local, ease);
  const kind = KINDS[spec.kind](clock, spec);

  // The direction travel and the explicit position are one displacement on one
  // curve: the offset keeps its existing behaviour untouched and the position is
  // summed into it, which is both why the two combine into a diagonal and why
  // `typewriter` — whose `arrived` is pinned at 1 — drops the pair together.
  const distance = travelDistance(spec, objectWidth, objectHeight);
  const axis = DIRECTION_AXIS[spec.direction];
  const position = positionOffset(spec, objectWidth, objectHeight);
  const travelX = axis.x * distance * MODE_SIGN[spec.mode] + position.x;
  const travelY = axis.y * distance * MODE_SIGN[spec.mode] + position.y;
  const remaining = 1 - kind.arrived;

  const unposed = poseRemaining(kind, spec);
  // Geometrically, not linearly. A scale is a ratio: interpolating it as one
  // keeps the shrink even, and — the reason it had to change — keeps it
  // positive. Blending linearly through an overshoot drove `1 + (scale - 1) * u`
  // below zero once the scale passed about 7x, which mirrors the glyph.
  const poseScale = Math.pow(spec.scale, unposed);

  const vertical = isVertical(spec.direction);
  // Against the unit's arrival, not the clock. The kinds ease hard — a snapping
  // unit covers most of its distance in the first fraction of its window — so a
  // fade on linear time kept the glyph nearly invisible for the whole of its
  // travel and then faded it in standing still, which reads as no movement at all.
  const fade = spec.fade ? 1 - (spec.fadeIntensity / PERCENT) * (1 - kind.settled) : 1;

  return {
    dx: travelX * remaining,
    dy: travelY * remaining,
    scaleX: (vertical ? kind.cross : kind.along) * poseScale,
    scaleY: (vertical ? kind.along : kind.cross) * poseScale,
    rotation: spec.rotation * unposed,
    alpha: clamp(kind.alpha * fade, 0, 1),
    ...motionSmear(active, unitIndex, unitCount, ease, travelX, travelY),
    ...unitPaint(active, unitIndex, unitCount, unposed),
  };
}

/**
 * What is left of a paint, on a clock of the transition's own making.
 *
 * The transition value is read as the paint's **own stagger**, kept apart from
 * the animation's on purpose. Borrowing that one coupled the two: the only way
 * to watch one word shed its colour before the next arrived was to stagger the
 * entrance to 100, which is also what makes the entrance crawl.
 *
 * Read as a stagger, the slider divides the span between the units exactly as
 * `stagger` divides it for their arrivals — so at 100 with two words, the first
 * is back to the object's own colour by the halfway mark and the second has not
 * begun. That is the effect: at any instant the two words are visibly at
 * different points, which is the whole reason the paint follows the resolution
 * rather than the global clock.
 *
 * Even, with no hold in front of it. Holding at full and then letting go in a
 * rush was the other failure: a colour that sits unchanged for most of an
 * animation stops reading as a transition and starts reading as the colour the
 * text is, which is the one thing this is not.
 *
 * An exit is the time-reverse, as everywhere else here: the paint arrives as
 * the text leaves.
 */
function paintRemaining(
  active: ActiveTextAnimation,
  unitIndex: number,
  unitCount: number,
  transitionPercent: number,
): number {
  const { spec } = active;
  const local = unitLocalProgress(
    active.progress, unitIndex, unitCount, transitionPercent, spec.order,
  );
  return 1 - (spec.mode === 'in' ? local : 1 - local);
}

/**
 * The colour and shadow a unit is still carrying, or nothing once it has landed.
 *
 * Null at zero strength rather than a colour that would paint the object's own:
 * the two are the same on screen, and null is what makes composition tell a
 * finished animation apart from one that simply is not tinting.
 *
 * Each rides its own clock, so a shadow can go on lifting away long after the
 * colour has landed. `settled` is the pose's, already worked out, and a
 * transition of zero reuses it rather than solving the same curve twice — which
 * is what keeps the default path at the cost it had before either had a length.
 */
function unitPaint(
  active: ActiveTextAnimation,
  unitIndex: number,
  unitCount: number,
  settled: number,
): Pick<UnitTransform, 'fill' | 'shadow'> {
  const { spec } = active;
  // Clamped: carrying past a colour extrapolates outside the two endpoints,
  // which only clips the channels already at an extreme and reads as a flicker
  // rather than as a spring.
  const pose = clamp(settled, 0, 1);
  const mixFor = (transition: number) => {
    const reach = clamp(transition / PERCENT, 0, 1);
    // Both ends land exactly, so a settled animation stops claiming the colour
    // and a later one can take it over.
    return reach <= 0
      ? pose
      : pose + (paintRemaining(active, unitIndex, unitCount, transition) - pose) * reach;
  };

  const colorMix = spec.colorEnabled ? mixFor(spec.colorTransition) : 0;
  const shadowMix = spec.shadow ? mixFor(spec.shadowTransition) : 0;

  return {
    fill: colorMix > 0
      ? { color: withAlpha(spec.color, spec.colorOpacity / PERCENT), mix: colorMix }
      : null,
    shadow: shadowMix > 0
      ? {
        color: withAlpha(spec.shadowColor, spec.shadowOpacity / PERCENT),
        blur: spec.shadowBlur,
        offsetX: spec.shadowOffsetX,
        offsetY: spec.shadowOffsetY,
        mix: shadowMix,
      }
      : null,
  };
}
