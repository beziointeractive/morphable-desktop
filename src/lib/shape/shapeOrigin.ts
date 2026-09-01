/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useRuntimeStore } from '@/stores/runtimeStore';
import { useHistoryStore } from '@/stores/historyStore';
import { UpdatePropertyCommand, DISCRETE_EDIT } from '@/engine/commands/UpdatePropertyCommand';
import type { Animation } from '@/engine/Types';
import { getShapePaths, recenterShapePaths } from './shape';

// Animation keys whose values live in the coordinate space this re-center would move
const ORIGIN_BOUND_KEYS = ['x', 'y', 'paths', 'pathPoints'] as const;

function referencesOrigin(anim: Animation): boolean {
  return ORIGIN_BOUND_KEYS.some(
    (key) => (anim.from && key in anim.from) || (anim.to && key in anim.to)
  );
}

/**
 * Re-centers a shape object's origin on the middle of all its sub-paths combined.
 *
 * Points are stored relative to props.x/y, and while drawing the origin stays where the
 * very first point was clicked. Once a path is finished that origin is arbitrary, so the
 * geometry is shifted by -delta and x/y by +delta: the shape does not move on screen, but
 * props.x/y now is its true middle point (matching every other object type, which anchors
 * at its center) and rotation/scale pivot around the center.
 *
 * Skipped when an animation on the object stores coordinates in the old space (move, morph),
 * since shifting the origin underneath them would displace those keyframes.
 */
export function recenterShapeObject(objId: string): void {
  const { runtime } = useRuntimeStore.getState();
  if (!runtime) return;

  const obj = runtime.getObject(objId);
  if (!obj || obj.type !== 'shape' || !obj.props) return;

  const animations = useRuntimeStore.getState().animations.filter((a) => a.objId === objId);
  if (animations.some(referencesOrigin)) return;

  const paths = getShapePaths(obj.props);
  const result = recenterShapePaths(paths);
  if (!result) return;

  // Recentring happens once, when drawing ends.
  const cmd = new UpdatePropertyCommand(
    objId,
    {
      paths: obj.props.paths,
      pathPoints: obj.props.pathPoints,
      x: obj.props.x,
      y: obj.props.y,
    },
    {
      paths: result.paths,
      pathPoints: result.paths[0]?.pathPoints || [],
      x: (obj.props.x || 0) + result.dx,
      y: (obj.props.y || 0) + result.dy,
    },
    DISCRETE_EDIT,
  );
  useHistoryStore.getState().executeCommand(cmd);
}
