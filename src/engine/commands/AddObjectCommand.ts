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
import type { ObjectType, ObjectProps, SceneObject } from '../Types';
import { useRuntimeStore } from '@/stores/runtimeStore';

/**
 * Command for adding a new scene object.
 * Stores the full object data so it can be removed on undo
 * and re-added on redo.
 */
export class AddObjectCommand implements Command {
  readonly description: string;
  private createdId: string | null = null;
  private serializedObject: SceneObject | null = null;
  private objectIndex: number | null = null;

  constructor(
    private objectType: ObjectType,
    private objectProps: Partial<ObjectProps>,
  ) {
    this.description = `Add ${objectType}`;
  }

  execute(): void {
    const { runtime } = useRuntimeStore.getState();
    if (!runtime) return;

    if (this.serializedObject) {
      // Re-add (redo case) — restore the exact same object, in the stacking
      // position it held when it was undone (it may have been reordered since).
      runtime.restoreObject(this.serializedObject, this.objectIndex ?? undefined);
    } else {
      // First execution — spawn new
      const obj = runtime.spawn(this.objectType, this.objectProps as ObjectProps);
      if (obj) {
        this.createdId = obj.id;
        this.serializedObject = { ...obj, props: { ...obj.props } };
      }
    }
    useRuntimeStore.getState().refreshObjects();
  }

  undo(): void {
    if (!this.createdId) return;
    const { runtime } = useRuntimeStore.getState();
    if (!runtime) return;
    const obj = runtime.getObject(this.createdId);
    if (obj) {
      // Re-snapshotted rather than reused from the spawn: `runtime.update`
      // rewrites `props` and `baseProps` on the live object in place, so the
      // copy taken then is stale by now.
      //
      // Animations are deliberately not in it, even though `runtime.remove`
      // below prunes them. The only thing that adds one is a command sitting
      // above this on a LIFO stack, so it has already taken its own animation
      // off before this runs and puts it back on the way forward.
      this.serializedObject = {
        ...obj,
        props: { ...obj.props },
      };
      this.objectIndex = runtime.getObjectIndex(this.createdId);
      runtime.remove(obj);
    }
    useRuntimeStore.getState().refreshObjects();
  }

  getCreatedId(): string | null {
    return this.createdId;
  }
}
