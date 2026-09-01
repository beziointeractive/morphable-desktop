/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { ObjectPathSpec, PathOrientation } from '@/engine/Types';
import { PATH_ORIENTATIONS } from '@/engine/Types';

/**
 * Reading and defaulting the spec a move animation follows another shape with.
 *
 * The sampler reads every field without a fallback of its own and multiplies
 * two of them into the traversal, so this is the one place a stored spec
 * becomes a trustworthy one. Kept apart from the sampler so the load paths can
 * validate without pulling the geometry maths in.
 *
 * Orientation is deliberately not part of the spec: it belongs to the move, not
 * to the shape one kind of move borrows its geometry from, so it sits on the
 * animation where the other three movement types can reach it too.
 */

/** Keeping the object's own angle is the unsurprising half of the choice. */
export const DEFAULT_PATH_ORIENTATION: PathOrientation = 'global';

/** One traversal over the animation's duration, which is the neutral choice. */
export const DEFAULT_PATH_SPEED = 1;

/** Zero speed parks the object on the first point, which is a usable pose. */
export const PATH_SPEED_MIN = 0;

/** Typed ceiling. High values are laps, so a tight orbit wants room. */
export const PATH_SPEED_MAX = 20;

/** The slider covers the useful range; the box reaches the rest. */
export const PATH_SPEED_SLIDER_MAX = 5;

/** Off by default, so an animation authored before this is unchanged. */
export const DEFAULT_PATH_MOMENTUM = 0;

export const PATH_MOMENTUM_MAX = 100;

/** Total, so adding an orientation fails to compile until it is named. */
export const PATH_ORIENTATION_LABELS: Record<PathOrientation, string> = {
  global: 'Global (keep rotation)',
  local: 'Local (follow path)',
};

/** A known orientation, or the default when the stored one is absent or unknown. */
export function normalisePathOrientation(raw: unknown): PathOrientation {
  return PATH_ORIENTATIONS.find(option => option === raw) ?? DEFAULT_PATH_ORIENTATION;
}

function isFilledString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

/** A finite number inside the bounds, or the fallback when it is neither. */
function ranged(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

/**
 * A usable spec, or undefined when the stored one names no shape or no path.
 *
 * Undefined rather than a patched-up default: the two ids have no sensible
 * fallback, and an animation that silently rode *some* path would be worse than
 * one that visibly rides none.
 */
export function normaliseObjectPathSpec(raw: unknown): ObjectPathSpec | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;

  const spec = raw as Partial<ObjectPathSpec>;
  if (!isFilledString(spec.shapeId) || !isFilledString(spec.pathId)) return undefined;

  return {
    shapeId: spec.shapeId,
    pathId: spec.pathId,
    // A spec saved before these existed arrives without them while the type
    // says they are numbers, and the sampler multiplies by both — so an older
    // project would put every glyph of the motion at NaN and draw nothing.
    speed: ranged(spec.speed, PATH_SPEED_MIN, PATH_SPEED_MAX, DEFAULT_PATH_SPEED),
    momentum: ranged(spec.momentum, 0, PATH_MOMENTUM_MAX, DEFAULT_PATH_MOMENTUM),
  };
}
