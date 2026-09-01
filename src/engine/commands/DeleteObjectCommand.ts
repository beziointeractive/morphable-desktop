/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { Command } from '../Command';
import type { SceneObject, Animation } from '../Types';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { useTimelineStore } from '@/stores/timelineStore';
import { cloneAnimation } from './animationUtils';
import { getDescendantIds } from '@/lib/scene/objectHierarchy';

/**
 * The animations these objects own, each with the slot it holds in the list.
 *
 * Read before anything is removed, for the reason the object indices are: every
 * removal shifts the ones after it.
 */
function animationSlots(
  animations: readonly Animation[],
  doomed: ReadonlySet<string>,
): { anim: Animation; index: number }[] {
  return animations
    .map((anim, index) => ({ anim, index }))
    .filter(({ anim }) => doomed.has(anim.objId))
    .map(({ anim, index }) => ({ anim: cloneAnimation(anim), index }));
}

export class DeleteObjectCommand implements Command {
  readonly description: string;
  /**
   * The deleted object and everything nested inside it, shallowest first.
   *
   * `Runtime.remove` cascades into a group's contents, so capturing only the
   * object named here would restore an empty group on undo.
   */
  private removed: { obj: SceneObject; index: number }[] = [];

  /**
   * Every animation the removal takes, each with its slot in the scene's list.
   *
   * Held apart from the objects rather than beside them, because the slot is a
   * position in one list the whole scene shares: restoring per object put every
   * animation back on the end, so a delete and an undo reordered the animation
   * panel even though nothing about the animations had changed.
   *
   * Ascending, so each one lands in the slot it held before any of the others
   * were put back.
   */
  private removedAnimations: { anim: Animation; index: number }[] = [];

  constructor(
    private objectId: string,
  ) {
    this.description = `Delete ${objectId.slice(0, 8)}`;
  }

  execute(): void {
    const { runtime } = useRuntimeStore.getState();
    if (!runtime) return;

    const obj = runtime.getObject(this.objectId);
    if (!obj) return;

    // Every index is read before anything is removed, because each removal
    // shifts the ones after it.
    const doomed = [this.objectId, ...getDescendantIds(runtime.getAllObjects(), this.objectId)];
    this.removed = doomed
      .map(id => ({ id, index: runtime.getObjectIndex(id) }))
      .sort((a, b) => a.index - b.index)
      .map(({ id, index }) => ({
        obj: { ...runtime.getObject(id)!, props: { ...runtime.getObject(id)!.props } },
        index,
      }));
    this.removedAnimations = animationSlots(runtime.getAllAnimations(), new Set(doomed));

    // Removes the subtree, and with it every animation targeting any of it.
    runtime.remove(obj);
    useRuntimeStore.getState().refreshObjects();
    useRuntimeStore.getState().refreshAnimations();
    useTimelineStore.getState().syncAnimations(runtime.getAllAnimations());
  }

  undo(): void {
    const { runtime } = useRuntimeStore.getState();
    if (!runtime || this.removed.length === 0) return;

    // Ascending index, so each object lands in the slot it held before any of
    // its siblings were put back.
    for (const entry of this.removed) {
      runtime.restoreObject(entry.obj, entry.index);
    }
    // After every object, because an animation naming one that is not back yet
    // has nothing to attach to.
    for (const { anim, index } of this.removedAnimations) {
      runtime.restoreAnimation(anim, index);
    }

    useRuntimeStore.getState().refreshObjects();
    useRuntimeStore.getState().refreshAnimations();
    useTimelineStore.getState().syncAnimations(runtime.getAllAnimations());
  }
}
