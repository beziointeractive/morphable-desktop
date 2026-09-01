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
import type { ObjectProps, ObjectType } from '../Types';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { refreshAfterEdit } from './refreshEditor';

/**
 * Changes an object's `type` together with the props that type needs, as one
 * undoable step. Used to bake an `svg` object down into an editable `shape`
 * (see lib/svgObjectToShape.ts).
 *
 * The object keeps its id, stacking position and animations — only the
 * type and the listed props change, so anything referencing the object by id
 * (timeline clips, animations, group membership) survives the conversion.
 */
export class ConvertObjectTypeCommand implements Command {
  readonly description: string;

  constructor(
    public objectId: string,
    private prevType: ObjectType,
    private prevProps: Partial<ObjectProps>,
    private newType: ObjectType,
    private newProps: Partial<ObjectProps>,
  ) {
    this.description = `Convert ${prevType} to ${newType} on ${objectId.slice(0, 8)}`;
  }

  execute(): void {
    this.apply(this.newType, this.newProps);
  }

  undo(): void {
    this.apply(this.prevType, this.prevProps);
  }

  private apply(type: ObjectType, props: Partial<ObjectProps>): void {
    const { runtime } = useRuntimeStore.getState();
    if (!runtime) return;

    const obj = runtime.getObject(this.objectId);
    if (!obj) return;

    obj.type = type;
    // runtime.update folds the values into baseProps and any leading animation's
    // initialProps too, so the object animates from its new geometry.
    runtime.update(obj, props);

    // The animations have to be republished as well as the objects.
    refreshAfterEdit();
  }
}
