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
import type { AnchorPoint, Animation, BezierPoints, ObjectPathSpec, ObjectProps, ObjectType, PathOrientation, Point, SceneObject, TextAnimSpec } from '../Types';
import type { EasingName } from '@/lib/core/constants';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { useTimelineStore } from '@/stores/timelineStore';
import { useEditorStore } from '@/stores/editorStore';
import { topLevelSelection } from '@/lib/scene/objectHierarchy';
import { animationConfigFrom } from '@/lib/animation/animationClipboard';

/** How far a copy lands from the original, so the two can be told apart. */
const PASTE_OFFSET = 20;

export interface SerializedAnimation {
  from: Partial<ObjectProps>;
  to: Partial<ObjectProps>;
  delay: number;
  duration: number;
  easingName?: EasingName;
  customEasing?: [number, number, number, number];
  bezier?: BezierPoints;
  waypoints?: Point[];
  pathRef?: string;
  objectPath?: ObjectPathSpec;
  orientation?: PathOrientation;
  motionBlur?: boolean;
  motionBlurIntensity?: number;
  /** Carried so a copy keeps whatever the user called it. */
  name?: string;
  /** Carried so a copy lands on the lane the original was placed on. */
  lane?: number;
  /** Carried so a pasted video keeps its freeze, which is keyed off the type. */
  type?: string;
  anchor?: AnchorPoint;
  hasCustomFrom?: boolean;
  textAnim?: TextAnimSpec;
}

export interface ClipboardItem {
  type: ObjectType;
  props: ObjectProps;
  animations: SerializedAnimation[];
  /**
   * The id this was copied from.
   *
   * Needed to rebuild the hierarchy: a copied member's `groupId` names the
   * original group, and the paste has to point it at the copy of that group
   * instead. Absent on clipboard contents written before groups were objects.
   */
  sourceId?: string;
}

export class PasteObjectsCommand implements Command {
  readonly description: string;
  private pastedObjects: {
    serializedObject: SceneObject;
    animations: Animation[];
    /** Stacking position at the time of undo, so redo restores it there */
    index?: number;
  }[] = [];
  /** What the paste leaves selected — see `selectPasted`. */
  private selectedIds: string[] = [];

  constructor(
    private clipboardItems: ClipboardItem[],
    isDuplicate: boolean = false
  ) {
    this.description = isDuplicate ? 'Duplicate Objects' : 'Paste Objects';
  }

  execute(): void {
    const { runtime } = useRuntimeStore.getState();
    if (!runtime) return;

    if (this.pastedObjects.length > 0) {
      // Redo case: restore the already generated objects and their animations
      for (const item of this.pastedObjects) {
        runtime.restoreObject(item.serializedObject, item.index);
        for (const anim of item.animations) {
          runtime.restoreAnimation(anim);
        }
      }
      useRuntimeStore.getState().refreshObjects();
      useRuntimeStore.getState().refreshAnimations();
      useTimelineStore.getState().syncAnimations(runtime.getAllAnimations());
      
      this.selectPasted();
      return;
    }

    // First execution: generate new objects and animations
    const groupIdMap: Record<string, string> = {};
    const pendingParents: { child: SceneObject; originalGroupId: string }[] = [];
    const newPasted: typeof this.pastedObjects = [];
    const newSelectedIds: string[] = [];

    for (const item of this.clipboardItems) {
      const clonedProps = { ...item.props };

      // A group's pivot travels with its position. What a group applies to its
      // contents is the difference between the two, so moving `x` alone would
      // translate the group by the offset *on top of* the offset its members
      // are already carrying — landing the copy twice as far out, with its
      // rotation centre left behind at the original. Moving both leaves that
      // difference exactly as it was, whatever transform the group had, and the
      // members' own offset is what displaces the copy.
      if (clonedProps.x !== undefined) clonedProps.x += PASTE_OFFSET;
      if (clonedProps.y !== undefined) clonedProps.y += PASTE_OFFSET;
      if (clonedProps.pivotX !== undefined) clonedProps.pivotX += PASTE_OFFSET;
      if (clonedProps.pivotY !== undefined) clonedProps.pivotY += PASTE_OFFSET;

      if (clonedProps.name) {
        if (!clonedProps.name.endsWith(' Copy')) {
          clonedProps.name = `${clonedProps.name} Copy`;
        }
      }

      // A group is an object, so the copy of a member has to point at the copy
      // of its group. Resolved after the spawn below, once that copy exists;
      // a member whose group was not part of the copy is left ungrouped rather
      // than pointing at an object that is not there.
      const originalGroupId = clonedProps.groupId;
      clonedProps.groupId = undefined;

      const spawned = runtime.spawn(item.type, clonedProps);
      if (!spawned) continue;

      if (item.sourceId) groupIdMap[item.sourceId] = spawned.id;
      if (originalGroupId) pendingParents.push({ child: spawned, originalGroupId });

      newSelectedIds.push(spawned.id);

      const addedAnims: Animation[] = [];
      for (const animConfig of item.animations) {
        runtime.add(animationConfigFrom(spawned, animConfig));

        // Retrieve the newly added animation reference
        const allAnims = runtime.getAllAnimations();
        const latest = allAnims[allAnims.length - 1];
        if (latest && latest.objId === spawned.id) {
          addedAnims.push({
            ...latest,
            from: { ...latest.from },
            to: { ...latest.to },
            ...(latest.bezier ? { bezier: latest.bezier.map(p => ({ ...p })) as BezierPoints } : {}),
            ...(latest.waypoints ? { waypoints: latest.waypoints.map(p => ({ ...p })) } : {}),
          });
        }
      }

      newPasted.push({
        serializedObject: {
          ...spawned,
          props: { ...spawned.props },
        },
        animations: addedAnims,
      });
    }

    for (const { child, originalGroupId } of pendingParents) {
      const copiedParent = groupIdMap[originalGroupId];
      // A member copied without its group is pasted loose rather than left
      // pointing at a group that is not in this scene.
      if (copiedParent) runtime.update(child, { groupId: copiedParent });
    }

    // Re-snapshot after reparenting: the props captured during the spawn loop
    // still say the copies are ungrouped, and redo restores from these.
    for (const entry of newPasted) {
      const live = runtime.getObject(entry.serializedObject.id);
      if (live) entry.serializedObject = { ...live, props: { ...live.props } };
    }

    this.pastedObjects = newPasted;
    // Resolved once, from the hierarchy the reparenting above just built.
    this.selectedIds = topLevelSelection(runtime.getAllObjects(), newSelectedIds);

    useRuntimeStore.getState().refreshObjects();
    useRuntimeStore.getState().refreshAnimations();
    useTimelineStore.getState().syncAnimations(runtime.getAllAnimations());

    this.selectPasted();
  }

  /**
   * Selects what was pasted, as a click or a marquee would have selected it.
   *
   * Only the top of the pasted hierarchy: a group and one of its own members
   * must never be selected together, because the transformer attaches to every
   * selected node and Konva would then apply the gesture to that member twice —
   * once through its own node and again through its parent's. The copy leaves
   * the canvas the moment a handle is dragged.
   */
  private selectPasted(): void {
    if (this.selectedIds.length === 0) return;

    const editor = useEditorStore.getState();
    editor.selectObject(this.selectedIds[0], false);
    for (let i = 1; i < this.selectedIds.length; i++) {
      editor.selectObject(this.selectedIds[i], true);
    }
  }

  undo(): void {
    const { runtime } = useRuntimeStore.getState();
    if (!runtime) return;

    // Record every stacking position *before* removing anything — capturing them
    // one at a time would read positions already shifted by the earlier removals.
    // Redo then re-inserts in this same ascending order to rebuild the stack.
    for (const item of this.pastedObjects) {
      const index = runtime.getObjectIndex(item.serializedObject.id);
      item.index = index === -1 ? undefined : index;
    }

    for (const item of this.pastedObjects) {
      runtime.remove(item.serializedObject);
    }

    useRuntimeStore.getState().refreshObjects();
    useRuntimeStore.getState().refreshAnimations();
    useTimelineStore.getState().syncAnimations(runtime.getAllAnimations());
    useEditorStore.getState().clearSelection();
  }
}
