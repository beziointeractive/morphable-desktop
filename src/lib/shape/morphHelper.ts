/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useEditorStore } from '@/stores/editorStore';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { useTimelineStore } from '@/stores/timelineStore';
import { useHistoryStore } from '@/stores/historyStore';
import { UpdatePropertyCommand, DISCRETE_EDIT } from '@/engine/commands/UpdatePropertyCommand';
import type { ShapePoint, ShapePath, SceneObject, Animation } from '@/engine/Types';
import { getShapePaths } from './shape';
import { STAGING_MORPH_ID } from '@/lib/core/constants';

/**
 * Extracts the morph target paths carried by an animation, if any.
 */
function getAnimTargetPaths(anim: Animation, basePaths: ShapePath[]): ShapePath[] | null {
  const targetPaths = anim.to?.paths;
  if (targetPaths && targetPaths.length > 0) return targetPaths;
  const targetPts = anim.to?.pathPoints;
  if (targetPts && targetPts.length > 0) {
    const cloned = [...basePaths];
    if (cloned.length > 0) cloned[0] = { ...cloned[0], pathPoints: targetPts };
    return cloned;
  }
  return null;
}

/**
 * Resolves the shape paths as they are AFTER every existing morph animation
 * has played: the target of the latest-ending morph on the object, or the
 * base paths when no morph exists. A newly staged morph starts from this
 * state so consecutive morphs chain instead of resetting to the base shape.
 */
export function getShapeStateAfterMorphs(
  selectedObject: SceneObject | undefined,
  animations: Animation[]
): ShapePath[] {
  if (!selectedObject || selectedObject.type !== 'shape') return [];

  const basePaths = getShapePaths(selectedObject.props);

  const isMorphAnim = (a: Animation): boolean =>
    a.type === 'morph' ||
    Boolean(a.to && (a.to.paths || a.to.pathPoints));

  const objMorphs = animations.filter((a) => a.objId === selectedObject.id && isMorphAnim(a));
  if (objMorphs.length === 0) return basePaths;

  const lastMorph = objMorphs.reduce((acc, a) =>
    (a.delay || 0) + (a.duration || 0) >= (acc.delay || 0) + (acc.duration || 0) ? a : acc
  );

  return getAnimTargetPaths(lastMorph, basePaths) || basePaths;
}

/**
 * Resolves the active target shape paths for a shape object across all sub-paths.
 * Checks whether we are in staging morph edit mode, existing morph animation edit mode, or base shape edit mode.
 */
export function getMorphTargetPaths(
  selectedObject: SceneObject | undefined,
  morphEditingAnimId: string | null,
  stagedPaths: ShapePath[] | undefined,
  animations: Animation[]
): ShapePath[] {
  if (!selectedObject || selectedObject.type !== 'shape') return [];

  const basePaths = getShapePaths(selectedObject.props);

  if (morphEditingAnimId === STAGING_MORPH_ID) {
    // A staged morph runs after every existing one, so it starts (and its
    // editable outline shows) the shape state left behind by the last morph
    return stagedPaths && stagedPaths.length > 0
      ? stagedPaths
      : getShapeStateAfterMorphs(selectedObject, animations);
  }

  if (morphEditingAnimId) {
    const anim = animations.find((a) => a.id === morphEditingAnimId);
    if (anim) {
      const targetPaths = getAnimTargetPaths(anim, basePaths);
      if (targetPaths) return targetPaths;
    }
  }

  return basePaths;
}

/** Applies an animation patch to the runtime without touching history. */
function applyAnimationLive(animId: string, updates: Partial<Animation>): void {
  const runtime = useRuntimeStore.getState().runtime;
  if (!runtime) return;
  runtime.updateAnimation(animId, updates);
  useRuntimeStore.getState().refreshAnimations();
  useTimelineStore.getState().syncAnimations(runtime.getAllAnimations());
}

export interface MorphUpdateOptions {
  /**
   * Write straight to the runtime without recording history. A drag arrives as
   * a stream of pointer moves; recording each one buries the user's real
   * history, so the gesture is committed once on release instead.
   */
  transient?: boolean;
}

/**
 * Updates morph target shape paths dynamically.
 * Synchronously writes to stagedProps, runtime animation, or history command.
 */
export function updateMorphTargetPaths(
  selectedObject: SceneObject | undefined,
  morphEditingAnimId: string | null,
  newPaths: ShapePath[],
  options: MorphUpdateOptions = {}
): void {
  if (!selectedObject || selectedObject.type !== 'shape') return;

  if (morphEditingAnimId === STAGING_MORPH_ID) {
    useEditorStore.getState().updateStagedProp('paths', newPaths);
    if (newPaths[0]) {
      useEditorStore.getState().updateStagedProp('pathPoints', newPaths[0].pathPoints);
    }
    return;
  }

  if (morphEditingAnimId) {
    const anim = useRuntimeStore.getState().animations.find((a) => a.id === morphEditingAnimId);
    if (anim) {
      // `to` alone. The same two arrays were also written to `morphPaths` and
      // `morphPoints`, a second copy of the target that every reader consulted
      // *after* `to` and that `Runtime.add` dropped on the floor — so a morph
      // built by staging had one copy and a morph edited on the canvas had two,
      // and nothing kept them in step.
      const patch: Partial<Animation> = {
        to: { ...(anim.to || {}), paths: newPaths, pathPoints: newPaths[0]?.pathPoints },
      };
      if (options.transient) {
        applyAnimationLive(anim.id, patch);
      } else {
        useRuntimeStore.getState().updateAnimation(anim.id, patch, DISCRETE_EDIT);
      }
      return;
    }
  }

  // Base shape editing
  const newProps = { paths: newPaths, pathPoints: newPaths[0]?.pathPoints };
  if (options.transient) {
    const runtime = useRuntimeStore.getState().runtime;
    const liveObj = runtime?.getObject(selectedObject.id);
    if (liveObj) {
      runtime?.update(liveObj, newProps);
      useRuntimeStore.getState().refreshObjects();
    }
    return;
  }
  const prevProps = { paths: selectedObject.props.paths, pathPoints: selectedObject.props.pathPoints };
  const cmd = new UpdatePropertyCommand(selectedObject.id, prevProps, newProps, DISCRETE_EDIT);
  useHistoryStore.getState().executeCommand(cmd);
}

/**
 * Backward-compatible helper to get target points for a specific sub-path.
 */
export function getMorphTargetPoints(
  selectedObject: SceneObject | undefined,
  morphEditingAnimId: string | null,
  stagedPathPoints: ShapePoint[] | undefined,
  animations: Animation[]
): ShapePoint[] {
  const targetPaths = getMorphTargetPaths(
    selectedObject,
    morphEditingAnimId,
    stagedPathPoints ? [{ id: 'p0', pathPoints: stagedPathPoints }] : undefined,
    animations
  );
  const activePathIdx = useEditorStore.getState().activePathIndex || 0;
  const safeIdx = Math.max(0, Math.min(activePathIdx, targetPaths.length - 1));
  return targetPaths[safeIdx]?.pathPoints || targetPaths[0]?.pathPoints || [];
}

/**
 * Backward-compatible helper to update target points for the active sub-path.
 */
export function updateMorphTargetPoints(
  selectedObject: SceneObject | undefined,
  morphEditingAnimId: string | null,
  newPoints: ShapePoint[]
): void {
  if (!selectedObject || selectedObject.type !== 'shape') return;

  const targetPaths = getMorphTargetPaths(
    selectedObject,
    morphEditingAnimId,
    useEditorStore.getState().stagedProps.paths,
    useRuntimeStore.getState().animations
  );
  const activePathIdx = useEditorStore.getState().activePathIndex || 0;
  const safeIdx = Math.max(0, Math.min(activePathIdx, targetPaths.length - 1));

  const updatedPaths = [...targetPaths];
  const targetPath = updatedPaths[safeIdx] || updatedPaths[0];
  if (targetPath) {
    updatedPaths[safeIdx] = { ...targetPath, pathPoints: newPoints };
  }

  updateMorphTargetPaths(selectedObject, morphEditingAnimId, updatedPaths);
}
