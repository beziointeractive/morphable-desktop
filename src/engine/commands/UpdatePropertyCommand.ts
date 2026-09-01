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
import type { ObjectProps } from '../Types';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { playheadTime, refreshAfterEdit } from './refreshEditor';

/** One object's before/after property delta inside a batch update. */
export interface PropertyUpdate {
  objectId: string;
  prevProps: Partial<ObjectProps>;
  newProps: Partial<ObjectProps>;
}

/**
 * How a command should behave when several of them describe one edit.
 */
export interface CommandOptions {
  /**
   * Whether consecutive commands may collapse into one undo step.
   *
   * True suits a control that emits a command per input event — a slider, a
   * colour picker — where the user thinks of the whole sweep as one change.
   * A call site that already commits once per gesture must pass false, or two
   * separate gestures made in quick succession would fold together and undo
   * would jump back further than the user asked.
   */
  coalesce?: boolean;
}

/**
 * Marks an edit that a single click completes — a switch, a select, a preset
 * button, a rename committed on blur. Without it two uses of the same control
 * inside the coalescing window collapse into one history entry whose before and
 * after match, and undo appears to do nothing. Sliders, drags and text fields
 * want the default.
 */
export const DISCRETE_EDIT: CommandOptions = { coalesce: false };

/**
 * Handles any property update on a scene object.
 * Captures both previous and new property values for exact reversal.
 * Works for drag/transform, PropertyPanel edits, color changes, etc.
 */
export class UpdatePropertyCommand implements Command {
  readonly description: string;
  readonly coalesceKey?: string;

  constructor(
    public objectId: string,
    public prevProps: Partial<ObjectProps>,
    public newProps: Partial<ObjectProps>,
    options: CommandOptions = {},
  ) {
    const keys = Object.keys(newProps);
    const label = keys.length <= 3 ? keys.join(', ') : `${keys.length} properties`;
    this.description = `Update ${label} on ${objectId.slice(0, 8)}`;
    if (options.coalesce !== false) {
      // The full identifier and the exact property set: an abbreviated label
      // is not specific enough to tell two concurrent edits apart.
      this.coalesceKey = `props:${objectId}:${[...keys].sort().join(',')}`;
    }
  }

  execute(): void {
    const { runtime } = useRuntimeStore.getState();
    if (!runtime) return;
    const obj = runtime.getObject(this.objectId);
    if (obj) {
      // `updateAuthored`, not `update`. This command carries an edit the user
      // made against the document — a typed value, a committed gesture — and
      // `update` writes `props` and `baseProps` together, which is right only
      // while nothing is animating the object. On an animated one it puts the
      // authored value straight on screen, so the canvas disagrees with the
      // evaluated frame until the next seek. `updateAuthored` writes the
      // document and lets evaluation decide the frame, which is the order the
      // rest of the editor already relies on.
      runtime.updateAuthored(obj, this.newProps, playheadTime());
      refreshAfterEdit();
    }
  }

  undo(): void {
    const { runtime } = useRuntimeStore.getState();
    if (!runtime) return;
    const obj = runtime.getObject(this.objectId);
    if (obj) {
      runtime.updateAuthored(obj, this.prevProps, playheadTime());
      refreshAfterEdit();
    }
  }

  /**
   * Absorbs the preceding update from the same edit, keeping the oldest "before"
   * values so undo returns to where the edit started rather than to the previous
   * increment of it.
   */
  mergeWith(older: Command): boolean {
    if (!(older instanceof UpdatePropertyCommand)) return false;
    // The key already implies this, but a merge across objects would silently
    // discard one object's original values, so it is checked outright.
    if (older.objectId !== this.objectId) return false;

    this.prevProps = { ...this.prevProps, ...older.prevProps };
    this.newProps = { ...older.newProps, ...this.newProps };
    return true;
  }
}

/**
 * Handles batch property updates across multiple objects.
 * Used when the user multi-selects and changes a shared property.
 */
export class UpdateMultiplePropertiesCommand implements Command {
  readonly description: string;
  readonly coalesceKey?: string;

  constructor(
    public updates: PropertyUpdate[],
    options: CommandOptions = {},
  ) {
    this.description = `Update ${updates.length} objects`;
    if (options.coalesce !== false) {
      // The identifiers *and* each one's exact property set — the same rule
      // the single-object command above states. Keyed on the identifiers
      // alone, an opacity slider and then a rotation slider dragged over the
      // same multi-selection produced the same key and merged into one entry.
      const parts = updates
        .map(u => `${u.objectId}:${Object.keys(u.newProps).sort().join(',')}`)
        .sort()
        .join('|');
      this.coalesceKey = `props-multi:${parts}`;
    }
  }

  execute(): void {
    const { runtime } = useRuntimeStore.getState();
    if (!runtime) return;
    // One edit, not one per object: each `updateAuthored` re-evaluates every
    // scene, so a slider dragged over eight objects paid for eight full
    // document evaluations on every input event.
    const at = playheadTime();
    runtime.asOneEdit(() => {
      for (const { objectId, newProps } of this.updates) {
        const obj = runtime.getObject(objectId);
        // Authored, for the reason the single-object command above gives.
        if (obj) runtime.updateAuthored(obj, newProps, at);
      }
    });
    refreshAfterEdit();
  }

  undo(): void {
    const { runtime } = useRuntimeStore.getState();
    if (!runtime) return;
    const at = playheadTime();
    runtime.asOneEdit(() => {
      for (const { objectId, prevProps } of this.updates) {
        const obj = runtime.getObject(objectId);
        if (obj) runtime.updateAuthored(obj, prevProps, at);
      }
    });
    refreshAfterEdit();
  }

  /**
   * Absorbs the preceding batch update from the same gesture, keeping each
   * object's original "before" values so undo jumps back to the gesture's start
   * rather than the last mouse-move increment.
   */
  mergeWith(older: Command): boolean {
    if (!(older instanceof UpdateMultiplePropertiesCommand)) return false;

    const merged = this.updates.map(update => {
      const previous = older.updates.find(u => u.objectId === update.objectId);
      return previous
        ? {
            ...update,
            // The oldest "before" and the newest "after", which is what one
            // gesture means. Only `prevProps` was merged, so a redo of the
            // collapsed entry re-applied the newer half alone and left every
            // property the gesture had touched earlier at its starting value.
            prevProps: { ...update.prevProps, ...previous.prevProps },
            newProps: { ...previous.newProps, ...update.newProps },
          }
        : update;
    });

    // Objects only touched by the older command still need reverting on undo.
    for (const previous of older.updates) {
      if (!merged.some(u => u.objectId === previous.objectId)) {
        merged.push(previous);
      }
    }

    this.updates = merged;
    return true;
  }
}
