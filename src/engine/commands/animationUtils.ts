/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { Animation, BezierPoints } from '../Types';

/**
 * Deep-enough clone of an animation for history snapshots.
 * Copies every nested container the editor can mutate in place
 * (from/to prop bags, path points, morph targets) so an undo snapshot
 * can't be corrupted by later edits to the live animation.
 */
export function cloneAnimation(anim: Animation): Animation {
  return {
    ...anim,
    from: { ...anim.from },
    to: { ...anim.to },
    ...(anim.initialProps ? { initialProps: { ...anim.initialProps } } : {}),
    ...(anim.textAnim ? { textAnim: { ...anim.textAnim } } : {}),
    ...(anim.objectPath ? { objectPath: { ...anim.objectPath } } : {}),
    ...(anim.waypoints ? { waypoints: anim.waypoints.map(w => ({ ...w })) } : {}),
    ...(anim.bezier ? { bezier: anim.bezier.map(b => ({ ...b })) as BezierPoints } : {}),
  };
}

/**
 * Clones the subset of animation fields captured by an update command.
 * Values are cloned one level deep, which covers `from`/`to`/`waypoints`/`bezier`.
 */
export function cloneAnimationPatch(patch: Partial<Animation>): Partial<Animation> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value && typeof value === 'object') {
      out[key] = Array.isArray(value)
        ? value.map((entry: unknown) => (entry && typeof entry === 'object' ? { ...entry } : entry))
        : { ...value };
    } else {
      out[key] = value;
    }
  }
  return out as Partial<Animation>;
}
