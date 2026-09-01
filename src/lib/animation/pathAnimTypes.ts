/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { AnimationType } from '@/engine/Types';

/**
 * Which animations carry an object along a path.
 *
 * `move` is the one the type picker offers today, with its four movement types
 * inside it. The three below are the compound animations it grew out of, and
 * projects are full of them: each still describes a journey with a direction,
 * so everything that follows from having one — turning the object to face the
 * way it is going, and smearing it along that way — applies to them exactly as
 * it applies to a `move`.
 *
 * The engine reads neither list when it evaluates orientation or motion blur:
 * it acts on `orientation` and `motionBlur` wherever it finds them, because
 * both are derived from the positions an animation actually produces rather
 * than from what it calls itself. Where it does consult `isPathAnimType` is
 * the anchor: a travelling animation pins its anchor to the path rather than
 * holding a pivot still, and that question is asked of the type.
 */
export const COMPOUND_PATH_ANIM_TYPES: readonly string[] = [
  AnimationType.Direct,
  AnimationType.Waypoints,
  AnimationType.Bezier,
];

/** Every travelling type, the compound three plus the movement-type `move`. */
export const PATH_ANIM_TYPES: readonly string[] = [
  AnimationType.Move,
  ...COMPOUND_PATH_ANIM_TYPES,
];

/** Whether an animation of this type travels, and so can be oriented and blurred. */
export function isPathAnimType(type: string | undefined): boolean {
  return type !== undefined && PATH_ANIM_TYPES.includes(type);
}

/**
 * Whether this is one of the standalone movements rather than a `move`.
 *
 * The two are edited by different forms — a `move` picks its movement type
 * inside itself — so the controls they share have to be placed twice.
 */
export function isCompoundPathAnimType(type: string | undefined): boolean {
  return type !== undefined && COMPOUND_PATH_ANIM_TYPES.includes(type);
}
