/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { create } from 'zustand';
import type Konva from 'konva';
import Runtime from '@/engine/Runtime';
import type { AnimationConfig, SceneObject, Animation, ObjectType, ObjectProps, SceneMeta } from '@/engine/Types';
import { AspectRatio } from '@/lib/core/constants';
import { useEditorStore } from './editorStore';
import { useHistoryStore } from './historyStore';
import { useProjectStore } from './projectStore';
import { AddAnimationCommand } from '@/engine/commands/AddAnimationCommand';
import { DeleteAnimationCommand, UpdateAnimationCommand, type UpdateAnimationOptions } from '@/engine/commands/DeleteAnimationCommand';
import { BatchCommand, type Command } from '@/engine/Command';
import { GroupObjectsCommand, UngroupObjectsCommand, groupsUngroupedBy } from '@/engine/commands/GroupObjectsCommand';
import { ungroupWarning } from '@/lib/scene/ungroupWarning';
import { hasTilt } from '@/lib/spatial/perspective3d';
import { sceneRowLabel } from '@/lib/scene/sceneTree';
import { groupScaleX, groupScaleY } from '@/lib/spatial/groupTransform';
import {
  AddSceneCommand,
  DeleteSceneCommand,
  DuplicateSceneCommand,
  MoveSceneCommand,
  sceneUpdateCommand,
} from '@/engine/commands/SceneCommands';
import { getObjectSizeFromProps } from '@/lib/spatial/objectSize';
import { canGroup, findCommonAncestor, topLevelSelection } from '@/lib/scene/objectHierarchy';
import { emptiedGroupIds } from '@/lib/scene/sceneTree';
import { DeleteObjectCommand } from '@/engine/commands/DeleteObjectCommand';
import { MAX_GROUP_DEPTH } from '@/lib/core/constants';

declare global {
  interface Window {
    /** Live Runtime instance, exposed for debugging from the devtools console. */
    runtime?: Runtime;
  }
}

interface RuntimeStore {
  runtime: Runtime | null;
  stage: Konva.Stage | null;
  selectedObject: SceneObject | null;
  /**
   * The active scene's objects and animations.
   *
   * These mirror one scene, not the document: everything that renders, selects
   * or animates works on the scene the user is in, so widening them would make
   * every consumer filter by scene for no benefit today.
   */
  objects: SceneObject[];
  animations: Animation[];
  /** Every scene's identity and placement, in presentation order. */
  scenes: SceneMeta[];
  activeSceneId: string | null;
  pendingProjectPath: string | null;
  activeGradientObjId: string | null;

  initRuntime: (aspectRatio: AspectRatio) => void;
  setStage: (stage: Konva.Stage | null) => void;
  setSelectedObject: (obj: SceneObject | null) => void;
  setActiveGradientObjId: (id: string | null) => void;
  refreshObjects: () => void;
  refreshAnimations: () => void;
  /** Re-reads the scene list and which one is active. */
  refreshScenes: () => void;
  /** Switches the scene the editor is working in. */
  setActiveScene: (id: string) => void;
  /** Adds a scene and moves to it. Returns its id, or null with no runtime. */
  addScene: (init?: Partial<Omit<SceneMeta, 'id'>>) => string | null;
  /** Removes a scene and everything in it. The last scene cannot go. */
  deleteScene: (id: string) => void;
  /** Renames, moves, retimes or resizes a scene. */
  updateScene: (
    id: string,
    patch: Partial<Omit<SceneMeta, 'id'>>,
    options?: { coalesce?: boolean },
  ) => void;
  /** Moves a scene to a new place in the document's order. */
  moveScene: (id: string, toIndex: number) => void;
  /** Copies a scene beside the original. Does not move to it. */
  duplicateScene: (id: string) => string | null;
  spawnObject: (type: ObjectType, opts: Partial<ObjectProps>) => SceneObject | null;
  removeObject: (obj: SceneObject) => void;
  updateObject: (obj: SceneObject, props: Partial<ObjectProps>) => void;
  updateObjects: (ids: string[], props: Partial<ObjectProps>) => void;
  reorderObjects: (orderedIds: string[]) => void;
  destroy: () => void;
  /** Adds one animation as a single undoable step */
  addAnimation: (config: AnimationConfig) => void;
  /** Adds several animations as one undoable step (multi-select) */
  addAnimations: (configs: AnimationConfig[]) => void;
  updateAnimation: (id: string, updates: Partial<Animation>, options?: UpdateAnimationOptions) => void;
  removeAnimation: (id: string) => void;
  groupObjects: (ids: string[]) => void;
  ungroupObjects: (ids: string[]) => void;
  setPendingProjectPath: (path: string | null) => void;
}

/**
 * The scene the editor is working in, or null before a runtime exists.
 *
 * A selector rather than a field so it cannot drift from `scenes` — the entry
 * returned is the same object the list holds, which also keeps its identity
 * stable across renders that did not change it.
 */
export function useActiveScene(): SceneMeta | null {
    return useRuntimeStore(s => s.scenes.find(scene => scene.id === s.activeSceneId) ?? null);
}

/** The active scene outside React render scope. */
export function getActiveScene(): SceneMeta | null {
    const { scenes, activeSceneId } = useRuntimeStore.getState();
    return scenes.find(scene => scene.id === activeSceneId) ?? null;
}

/**
 * The grouping, plus the removal of any group it leaves holding nothing.
 *
 * Pulling a group's last member into a new group strands the old one exactly as
 * deleting that member would. The members are modelled here as landing in their
 * common ancestor rather than in the new group, whose id does not exist until
 * the command runs: for the question being asked the two are the same, since
 * the ancestor is where the new group itself is about to sit and so cannot be
 * left empty either way.
 *
 * The removals go after the grouping, so undo — which replays a batch in
 * reverse — restores each group before the members that name it come back.
 */
function groupedWithCleanup(
    runtime: Runtime | null,
    ids: readonly string[],
    command: GroupObjectsCommand,
): Command {
    if (!runtime) return command;

    const objects = runtime.getAllObjects();
    const members = topLevelSelection(objects, ids);
    const ancestor = findCommonAncestor(objects, members);
    const moved = new Map(members.map(id => [id, ancestor]));

    const stranded = emptiedGroupIds(objects, { moved });
    if (stranded.length === 0) return command;

    return new BatchCommand('Group Objects', [
        command,
        ...stranded.map(id => new DeleteObjectCommand(id)),
    ]);
}

export const useRuntimeStore = create<RuntimeStore>((set, get) => ({
  runtime: null,
  stage: null,
  selectedObject: null,
  objects: [],
  animations: [],
  scenes: [],
  activeSceneId: null,
  pendingProjectPath: null,
  activeGradientObjId: null,

  setActiveGradientObjId: (id: string | null) => set({ activeGradientObjId: id }),

  addAnimation: (config: AnimationConfig) => {
    get().addAnimations([config]);
  },

  addAnimations: (configs: AnimationConfig[]) => {
    const { runtime } = get();
    if (!runtime || configs.length === 0) return;

    const commands = configs.map(config => new AddAnimationCommand(config));
    const cmd = commands.length === 1
      ? commands[0]
      : new BatchCommand(`Add ${commands.length} animations`, commands);

    useHistoryStore.getState().executeCommand(cmd);
  },

  updateAnimation: (id: string, updates: Partial<Animation>, options: UpdateAnimationOptions = {}) => {
    const { runtime } = get();
    if (!runtime) return;
    useHistoryStore.getState().executeCommand(new UpdateAnimationCommand(id, updates, options));
  },

  removeAnimation: (id: string) => {
    const { runtime } = get();
    if (!runtime) return;
    useHistoryStore.getState().executeCommand(new DeleteAnimationCommand(id));
  },

  initRuntime: (aspectRatio: AspectRatio) => {
    console.log("Init Runtime", aspectRatio)
    const runtime = new Runtime(aspectRatio);
    // Anchored transforms need to know how big an object actually renders, and
    // text only knows that by laying itself out through Konva. The engine holds
    // no Konva, so the measurement is handed to it from here, where there is a
    // DOM to do it in.
    runtime.setSizeMeasure(getObjectSizeFromProps);
    set({ runtime });
    // Devtools convenience only. Guarded so the store carries no browser
    // requirement of its own: the command layer is testable outside a webview
    // precisely because nothing below the presentation layer assumes one.
    if (typeof window !== 'undefined') {
      window.runtime = runtime;
    }
    get().refreshObjects();
    get().refreshScenes();
  },

  refreshScenes: () => {
    const { runtime } = get();
    if (runtime) {
      set({ scenes: runtime.getScenes(), activeSceneId: runtime.getActiveSceneId() });
    }
  },

  setActiveScene: (id: string) => {
    const { runtime } = get();
    if (!runtime || runtime.getActiveSceneId() === id) return;

    runtime.setActiveScene(id);
    // Selection, group entry and shape editing all name objects belonging to
    // the scene being left, so they cannot survive the switch.
    useEditorStore.getState().clearSelection();
    useEditorStore.getState().setEditingShapeId(null);
    get().refreshScenes();
    get().refreshObjects();
    get().refreshAnimations();
  },

  addScene: (init: Partial<Omit<SceneMeta, 'id'>> = {}) => {
    const { runtime } = get();
    if (!runtime) return null;

    // Does not move the user to the new scene: `Runtime.addScene` states that
    // and a test pins it, so a caller that wants to land there calls
    // `setActiveScene` itself and owns the decision. Putting the switch here
    // made execute and redo disagree, which is worse than either answer.
    const command = new AddSceneCommand(init);
    useHistoryStore.getState().executeCommand(command);
    return command.getCreatedId();
  },

  deleteScene: (id: string) => {
    const { runtime } = get();
    // Refused here rather than deeper, for the reason `groupObjects` gives: a
    // command that runs and does nothing still clears the redo stack.
    if (!runtime || !runtime.getScene(id) || runtime.getScenes().length <= 1) return;

    useHistoryStore.getState().executeCommand(new DeleteSceneCommand(id));
  },

  updateScene: (
    id: string,
    patch: Partial<Omit<SceneMeta, 'id'>>,
    options: { coalesce?: boolean } = {},
  ) => {
    const { runtime } = get();
    const current = runtime?.getScene(id);
    if (!current) return;

    const keys = Object.keys(patch) as (keyof Omit<SceneMeta, 'id'>)[];
    // Refused here rather than deeper, for the reason `deleteScene` gives: a
    // command that runs and does nothing still clears the redo stack. The
    // project settings window sends its whole form on Save, so pressing it
    // without changing anything arrives here as a patch of what the scene
    // already is.
    if (keys.every(key => current[key] === patch[key])) return;

    // Only the keys the patch names, so undo restores what this edit changed
    // and not whatever else the scene happened to be carrying.
    const prev = Object.fromEntries(
      keys.map(key => [key, current[key]]),
    ) as Partial<Omit<SceneMeta, 'id'>>;

    useHistoryStore.getState().executeCommand(
      sceneUpdateCommand(id, prev, patch, options),
    );
  },

  moveScene: (id: string, toIndex: number) => {
    const { runtime } = get();
    // Refused here rather than deeper, for the reason `deleteScene` gives: a
    // command that runs and does nothing still clears the redo stack.
    const from = runtime?.getSceneIndex(id) ?? -1;
    if (from === -1 || from === toIndex) return;
    if (toIndex < 0 || toIndex >= (runtime?.getScenes().length ?? 0)) return;

    useHistoryStore.getState().executeCommand(new MoveSceneCommand(id, toIndex));
  },

  duplicateScene: (id: string) => {
    const { runtime } = get();
    if (!runtime || !runtime.getScene(id)) return null;

    // Leaves the active scene alone, on the same terms as `addScene`.
    const command = new DuplicateSceneCommand(id);
    useHistoryStore.getState().executeCommand(command);
    return command.getCreatedId();
  },

  setStage: (stage: Konva.Stage | null) => {
    set({ stage });
  },

  setSelectedObject: (obj: SceneObject | null) => {
    set({ selectedObject: obj, activeGradientObjId: null });

    // Sync with editorStore
    const editorStore = useEditorStore.getState();
    if (obj) {
      if (!editorStore.selectedIds.includes(obj.id)) {
        editorStore.selectObject(obj.id);
      }
    } else {
      if (editorStore.selectedIds.length > 0) {
        editorStore.clearSelection();
      }
    }
  },

  refreshObjects: () => {
    const { runtime } = get();
    if (runtime) {
      set({ objects: runtime.getAllObjects() });
    }
  },

  refreshAnimations: () => {
    const { runtime } = get();
    if (runtime) {
      set({ animations: runtime.getAllAnimations() });
    }
  },

  spawnObject: (type: ObjectType, opts: Partial<ObjectProps>) => {
    const { runtime } = get();
    if (!runtime) return null;
    const obj = runtime.spawn(type, opts);
    useProjectStore.getState().markDirty();
    get().refreshObjects();
    return obj;
  },

  removeObject: (obj: SceneObject) => {
    const { runtime, selectedObject } = get();
    if (!runtime) return;
    runtime.remove(obj);
    useProjectStore.getState().markDirty();
    if (selectedObject?.id === obj.id) {
      set({ selectedObject: null });
    }
    get().refreshObjects();
  },

  updateObject: (obj: SceneObject, props: Partial<ObjectProps>) => {
    const { runtime } = get();
    if (!runtime) return;
    runtime.update(obj, props);
    useProjectStore.getState().markDirty();
    get().refreshObjects();
  },

  updateObjects: (ids: string[], props: Partial<ObjectProps>) => {
    const { runtime, objects } = get();
    if (!runtime) return;
    ids.forEach(id => {
      const obj = objects.find(o => o.id === id);
      if (obj) {
        runtime.update(obj, props);
      }
    });
    useProjectStore.getState().markDirty();
    get().refreshObjects();
  },

  reorderObjects: (orderedIds: string[]) => {
    const { runtime } = get();
    if (runtime) {
      runtime.setObjectsOrder(orderedIds);
      useProjectStore.getState().markDirty();
    }
    get().refreshObjects();
  },

  destroy: () => {
    const { runtime } = get();
    if (runtime) {
      runtime.destroy();
    }
    set({ runtime: null, objects: [], selectedObject: null });
  },

  groupObjects: (ids: string[]) => {
    const { runtime } = get();
    // Nothing to group is not an edit. A command that runs and does nothing
    // still lands on the history stack, and pushing clears the redo stack — so
    // Ctrl+G on a selection that groups nothing threw away everything the user
    // could still redo.
    if (runtime && topLevelSelection(runtime.getAllObjects(), ids).length === 0) return;
    // Refused here rather than deeper, so nothing reaches the history stack:
    // a command that ran and did nothing would still be an undo step. The
    // ceiling used to be enforced only by the loader, which enforces it by
    // dropping the too-deep object at the scene root — so the nesting was
    // accepted, saved, and the artwork went missing on the next open.
    if (runtime && !canGroup(runtime.getAllObjects(), topLevelSelection(runtime.getAllObjects(), ids))) {
      // Imported at the point of use, not at module scope: `lib/tauri` reaches
      // for the webview's window object as it loads, which the store's own
      // tests have no DOM for.
      void import('@/lib/platform/tauri').then(({ showDialogWindow }) => showDialogWindow(
        `Groups can nest ${MAX_GROUP_DEPTH} deep. Ungroup something first.`,
        'warning',
      ));
      return;
    }

    const command = new GroupObjectsCommand(ids);
    useHistoryStore.getState().executeCommand(groupedWithCleanup(runtime, ids, command));

    // The group is what the user just made, so it is what they are working on:
    // selecting it puts the transform handles around the whole thing and the
    // property panel on the group rather than leaving the members selected
    // inside something that now owns them.
    const groupId = command.groupId;
    if (groupId) {
      get().refreshObjects();
      useEditorStore.getState().selectObject(groupId, false);
    }
  },

  ungroupObjects: (ids: string[]) => {
    // Refused here for the reason `groupObjects` gives: an ungroup that
    // resolves to no group is not an edit, and the redo stack is what it costs.
    const { runtime } = get();
    const dissolving = runtime ? groupsUngroupedBy(runtime.getAllObjects(), ids) : [];
    if (runtime && dissolving.length === 0) return;

    // Said here rather than in the command, which re-runs on redo and would
    // raise the same dialog again every time the user stepped forward.
    const warning = runtime && ungroupWarning(dissolving.map(group => {
      const resting = group.baseProps ?? group.props;
      return {
        name: sceneRowLabel(group),
        animated: runtime.getObjectAnimations(group.id).length > 0,
        unevenlyScaled: groupScaleX(resting) !== groupScaleY(resting),
        tilted: hasTilt(resting),
      };
    }));
    if (warning) {
      // Imported at the point of use for the reason `groupObjects` gives.
      void import('@/lib/platform/tauri').then(({ showDialogWindow }) => showDialogWindow(warning, 'warning'));
    }

    useHistoryStore.getState().executeCommand(new UngroupObjectsCommand(ids));
  },

  setPendingProjectPath: (path: string | null) => {
    set({ pendingProjectPath: path });
  },
}));