/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import {
  TEXT_ANIM_DIRECTIONS,
  TEXT_ANIM_KINDS,
  TEXT_ANIM_MODES,
  TEXT_ANIM_ORDERS,
  TEXT_ANIM_RESOLUTIONS,
  type ObjectProps,
  type TextAnimDirection,
  type TextAnimKind,
  type TextAnimMode,
  type TextAnimOrder,
  type TextAnimResolution,
  type TextAnimSpec,
} from '@/engine/Types';
import {
  BOUNCE_MAX_FREQUENCY,
  BOUNCE_MIN_FREQUENCY,
  POSITION_MAX_PERCENT,
  ROTATION_MAX_DEGREES,
  SCALE_MAX,
  SCALE_MIN,
  SHADOW_MAX_BLUR_PX,
  SHADOW_MAX_OFFSET_PX,
} from './textAnimConstants';
import { PERCENT } from '../core/constants';
import { parseColor } from '../core/colorFormat';
import { clamp } from '../core/utils';

/**
 * A newly created text animation.
 *
 * Chosen so the card, the moment it opens, shows an animation that plays and in
 * which every control is doing something: `typewriter` would leave the direction
 * pad and the offset slider visibly inert, a zero stagger would do the same to
 * the resolution dropdown, and `out` would hide the object the instant it was
 * added, which reads as a bug rather than as a default.
 */
export const DEFAULT_TEXT_ANIM: TextAnimSpec = {
  mode: 'in',
  kind: 'bounce',
  resolution: 'word',
  offset: 50,
  direction: 'up',
  // Neutral, so adding these controls changed nothing about an animation that
  // was authored before they existed.
  positionX: 0,
  positionY: 0,
  scale: 1,
  rotation: 0,
  // The midpoint, which is the kind's own spring — the top half of the slider
  // exaggerates past it. Inert until a scale or a rotation is set, so the value
  // only matters once one of those is in play.
  elasticity: 50,
  order: 'beginning',
  stagger: 30,
  // Two overshoots at the textbook spring amplitude, damped about halfway up
  // the range: enough ring to read as a spring, little enough to settle inside
  // a one-second animation without looking unstable.
  bounceFrequency: 2,
  bounceAmplitude: 50,
  bounceDecay: 50,
  // Both off, so an animation authored before these existed reads back and
  // draws exactly as it did. The values underneath are what the controls open
  // on once they are switched on, not something applied while they are off.
  colorEnabled: false,
  color: '#ffffff',
  colorOpacity: 100,
  shadow: false,
  shadowColor: '#000000',
  shadowOpacity: 60,
  shadowBlur: 12,
  shadowOffsetX: 0,
  shadowOffsetY: 6,
  // Settling with the pose, which is where both sat before either had a length
  // of its own — so the sliders start where the behaviour already was.
  colorTransition: 0,
  shadowTransition: 0,
  fade: true,
  fadeIntensity: 100,
  motionBlur: false,
  motionBlurIntensity: 50,
};

export const TEXT_ANIM_MODE_LABELS: Record<TextAnimMode, string> = {
  in: 'In',
  out: 'Out',
};

export const TEXT_ANIM_KIND_LABELS: Record<TextAnimKind, string> = {
  bounce: 'Bounce',
  typewriter: 'Typewriter',
  snapping: 'Snapping',
  mix: 'Mix',
};

export const TEXT_ANIM_RESOLUTION_LABELS: Record<TextAnimResolution, string> = {
  character: 'Character',
  word: 'Word',
  line: 'Line',
  all: 'All',
};

export const TEXT_ANIM_DIRECTION_LABELS: Record<TextAnimDirection, string> = {
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right',
};

export const TEXT_ANIM_ORDER_LABELS: Record<TextAnimOrder, string> = {
  beginning: 'From beginning',
  end: 'From end',
};

/** The named value if it is one of `allowed`, otherwise the fallback. */
function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

/** A finite whole number inside the given bounds, or the fallback. */
function count(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? clamp(Math.round(value), min, max)
    : fallback;
}

/** A finite percentage inside 0-100, or the fallback for anything else. */
function percent(value: unknown, fallback: number): number {
  return ranged(value, 0, PERCENT, fallback);
}

/**
 * A finite number inside arbitrary bounds, or the fallback.
 *
 * `percent` is the wrong reader for the position, scale and rotation: it would
 * silently zero a negative position and cap a 2x scale at 100.
 */
function ranged(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? clamp(value, min, max)
    : fallback;
}

/**
 * A colour the renderer can paint with, or the fallback.
 *
 * Read through the same parser the colour picker uses, so anything the editor
 * can store is accepted — and anything it cannot is refused here rather than
 * reaching a canvas that would silently keep the previous fill.
 */
function color(value: unknown, fallback: string): string {
  return typeof value === 'string' && parseColor(value) ? value : fallback;
}

/**
 * A whole spec from whatever a project file, a clipboard payload or an older
 * build happened to store.
 *
 * The single tolerant reader: because everything downstream can assume a
 * complete, in-range spec, neither the validator nor the renderer needs guards
 * of its own. Always returns a fresh object — two animations sharing one spec
 * would edit each other.
 */
export function normaliseTextAnimSpec(partial: Partial<TextAnimSpec> | undefined): TextAnimSpec {
  const source = partial ?? {};
  return {
    mode: pick(source.mode, TEXT_ANIM_MODES, DEFAULT_TEXT_ANIM.mode),
    kind: pick(source.kind, TEXT_ANIM_KINDS, DEFAULT_TEXT_ANIM.kind),
    resolution: pick(source.resolution, TEXT_ANIM_RESOLUTIONS, DEFAULT_TEXT_ANIM.resolution),
    offset: percent(source.offset, DEFAULT_TEXT_ANIM.offset),
    direction: pick(source.direction, TEXT_ANIM_DIRECTIONS, DEFAULT_TEXT_ANIM.direction),
    positionX: ranged(
      source.positionX, -POSITION_MAX_PERCENT, POSITION_MAX_PERCENT, DEFAULT_TEXT_ANIM.positionX,
    ),
    positionY: ranged(
      source.positionY, -POSITION_MAX_PERCENT, POSITION_MAX_PERCENT, DEFAULT_TEXT_ANIM.positionY,
    ),
    scale: ranged(source.scale, SCALE_MIN, SCALE_MAX, DEFAULT_TEXT_ANIM.scale),
    rotation: ranged(
      source.rotation, -ROTATION_MAX_DEGREES, ROTATION_MAX_DEGREES, DEFAULT_TEXT_ANIM.rotation,
    ),
    elasticity: percent(source.elasticity, DEFAULT_TEXT_ANIM.elasticity),
    order: pick(source.order, TEXT_ANIM_ORDERS, DEFAULT_TEXT_ANIM.order),
    stagger: percent(source.stagger, DEFAULT_TEXT_ANIM.stagger),
    bounceFrequency: count(
      source.bounceFrequency,
      BOUNCE_MIN_FREQUENCY,
      BOUNCE_MAX_FREQUENCY,
      DEFAULT_TEXT_ANIM.bounceFrequency,
    ),
    bounceAmplitude: percent(source.bounceAmplitude, DEFAULT_TEXT_ANIM.bounceAmplitude),
    bounceDecay: percent(source.bounceDecay, DEFAULT_TEXT_ANIM.bounceDecay),
    colorEnabled: typeof source.colorEnabled === 'boolean'
      ? source.colorEnabled
      : DEFAULT_TEXT_ANIM.colorEnabled,
    color: color(source.color, DEFAULT_TEXT_ANIM.color),
    colorOpacity: percent(source.colorOpacity, DEFAULT_TEXT_ANIM.colorOpacity),
    colorTransition: percent(source.colorTransition, DEFAULT_TEXT_ANIM.colorTransition),
    shadow: typeof source.shadow === 'boolean' ? source.shadow : DEFAULT_TEXT_ANIM.shadow,
    shadowColor: color(source.shadowColor, DEFAULT_TEXT_ANIM.shadowColor),
    shadowOpacity: percent(source.shadowOpacity, DEFAULT_TEXT_ANIM.shadowOpacity),
    shadowBlur: ranged(source.shadowBlur, 0, SHADOW_MAX_BLUR_PX, DEFAULT_TEXT_ANIM.shadowBlur),
    shadowOffsetX: ranged(
      source.shadowOffsetX, -SHADOW_MAX_OFFSET_PX, SHADOW_MAX_OFFSET_PX,
      DEFAULT_TEXT_ANIM.shadowOffsetX,
    ),
    shadowOffsetY: ranged(
      source.shadowOffsetY, -SHADOW_MAX_OFFSET_PX, SHADOW_MAX_OFFSET_PX,
      DEFAULT_TEXT_ANIM.shadowOffsetY,
    ),
    shadowTransition: percent(source.shadowTransition, DEFAULT_TEXT_ANIM.shadowTransition),
    fade: typeof source.fade === 'boolean' ? source.fade : DEFAULT_TEXT_ANIM.fade,
    fadeIntensity: percent(source.fadeIntensity, DEFAULT_TEXT_ANIM.fadeIntensity),
    motionBlur: typeof source.motionBlur === 'boolean'
      ? source.motionBlur
      : DEFAULT_TEXT_ANIM.motionBlur,
    motionBlurIntensity: percent(
      source.motionBlurIntensity,
      DEFAULT_TEXT_ANIM.motionBlurIntensity,
    ),
  };
}

export interface TextAnimationParts {
  textAnim: TextAnimSpec;
  from: Partial<ObjectProps>;
  to: Partial<ObjectProps>;
}

/**
 * The animation config a staged text spec turns into.
 *
 * The empty property bags are the point, not an omission.
 * `recalculateDerivedAnimations` chains each animation's `from` off the previous
 * one's `to`, so anything left in `to` here would become the starting state of
 * the next text animation on the same object — which is exactly what would stop
 * an entrance at 0s and an exit at 3s from being independent.
 */
export function buildTextAnimationParts(spec: Partial<TextAnimSpec> | undefined): TextAnimationParts {
  return { textAnim: normaliseTextAnimSpec(spec), from: {}, to: {} };
}
