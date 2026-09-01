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
import type { Command } from '@/engine/Command';
import { useProjectStore } from './projectStore';
import { useRuntimeStore } from './runtimeStore';

/**
 * Puts the editor back in the scene an edit belongs to, before reversing it.
 *
 * The runtime resolves an unqualified lookup against whatever scene is active,
 * so undoing an edit from elsewhere finds nothing and quietly does nothing.
 * Through the store rather than `Runtime.setActiveScene`, because the selection
 * and the published object list have to follow the switch — the store is where
 * that is already written down.
 *
 * A scene that no longer exists is left alone: deleting one is itself an
 * undoable command, so walking the stack back will restore it first.
 */
function reactivateSceneOf(cmd: Command): void {
  const sceneId = cmd._sceneId;
  if (!sceneId) return;

  const { runtime, setActiveScene } = useRuntimeStore.getState();
  if (!runtime || runtime.getActiveSceneId() === sceneId) return;
  if (!runtime.getScenes().some(scene => scene.id === sceneId)) return;

  setActiveScene(sceneId);
}

/** Two same-kind edits closer together than this are treated as one gesture. */
const COALESCE_WINDOW_MS = 500;

interface HistoryStore {
  past: Command[];
  future: Command[];
  maxSize: number;

  /** Execute a command and push it onto the history stack */
  executeCommand: (cmd: Command) => void;
  /** Undo the most recent command */
  undo: () => void;
  /** Redo the most recently undone command */
  redo: () => void;
  /** Clear all history (e.g., on project load) */
  clearHistory: () => void;
  /** Whether undo is available */
  canUndo: () => boolean;
  /** Whether redo is available */
  canRedo: () => boolean;
}

export const useHistoryStore = create<HistoryStore>((set, get) => ({
  past: [],
  future: [],
  maxSize: 200,

  executeCommand: (cmd) => {
    // Every recorded edit diverges the document from its file. Undo and redo
    // do the same: stepping back to the state that was last written is not
    // detectable from here, and claiming the project is saved when it might
    // not be is the failure that costs the user work.
    //
    // Marked *before* the command runs, and the throw is caught, for the same
    // reason `undo` catches: a command that fails half way has already changed
    // part of the scene. Running the mark afterwards meant a throw skipped it —
    // so the one case where the document is in a state nobody designed was also
    // the one case where the title bar said it was safely on disk.
    useProjectStore.getState().markDirty();

    try {
      cmd.execute();
    } catch (error) {
      console.error('[History] Command failed for', cmd.description, error);
      // Not pushed: a command that did not finish cannot be undone as a unit,
      // and offering to would apply a partial revert to a partial edit.
      return;
    }
    set((state) => {
      const past = state.past;
      const now = Date.now();
      // Stamped before the coalescing branch, so a merged entry carries it too.
      const sceneId = useRuntimeStore.getState().runtime?.getActiveSceneId();
      const lastCmd = past.length > 0 ? past[past.length - 1] : null;

      // Collapse a stream of commands standing in for one continuous edit — a
      // slider dragged across its range — into a single undo step.
      //
      // Both sides have to name the same edit explicitly. Matching on the
      // display description instead let two different objects, whose labels
      // abbreviate to the same string, merge into one entry that then reverted
      // whichever object happened to come last. A command with no key is a
      // whole gesture already and never merges with anything.
      const canCoalesce =
        !!lastCmd &&
        cmd.coalesceKey !== undefined &&
        lastCmd.coalesceKey === cmd.coalesceKey &&
        now - (lastCmd._timestamp ?? 0) < COALESCE_WINDOW_MS &&
        typeof cmd.mergeWith === 'function';

      // Only drop the previous entry when it was genuinely absorbed — otherwise
      // an unmergeable command would vanish from history.
      if (canCoalesce && lastCmd && cmd.mergeWith!(lastCmd)) {
        cmd._timestamp = now;
        cmd._sceneId = sceneId;
        const merged = [...past];
        merged[merged.length - 1] = cmd;
        return { past: merged, future: [] };
      }

      cmd._timestamp = now;
      cmd._sceneId = sceneId;
      const newPast = [...past, cmd];
      if (newPast.length > state.maxSize) {
        newPast.shift();
      }
      return { past: newPast, future: [] };
    });
  },

  undo: () => {
    const { past, future } = get();
    if (past.length === 0) return;

    const cmd = past[past.length - 1];
    useProjectStore.getState().markDirty();
    reactivateSceneOf(cmd);

    // A command that throws half way has already changed part of the scene.
    // Leaving it on the stack would offer to undo it again and apply the same
    // partial revert twice, so it comes off either way and the failure is
    // reported rather than swallowed.
    try {
      cmd.undo();
    } catch (error) {
      console.error('[History] Undo failed for', cmd.description, error);
    }

    set({
      past: past.slice(0, -1),
      future: [cmd, ...future],
    });
  },

  redo: () => {
    const { past, future } = get();
    if (future.length === 0) return;

    const cmd = future[0];
    useProjectStore.getState().markDirty();
    reactivateSceneOf(cmd);

    try {
      cmd.execute();
    } catch (error) {
      console.error('[History] Redo failed for', cmd.description, error);
      // Off `future`, but not onto `past`. That is the two rules above meeting:
      // `executeCommand` does not push a command that threw, because a partial
      // edit cannot be undone as a unit — and `undo` takes a failed entry off
      // its stack anyway, because leaving it would offer the same partial
      // revert a second time. A failed redo is both at once.
      set({ future: future.slice(1) });
      return;
    }

    set({
      // The gesture this command was part of ended when the user stepped over
      // it. Carrying its original timestamp forward left it eligible to be
      // merged into by whatever came next, so a redo and an unrelated later
      // edit could collapse into one undo step; clearing it says the entry is
      // no longer part of a live gesture, which is what the window measures.
      past: [...past, Object.assign(cmd, { _timestamp: undefined })],
      future: future.slice(1),
    });
  },

  clearHistory: () => {
    set({ past: [], future: [] });
  },

  canUndo: () => get().past.length > 0,
  canRedo: () => get().future.length > 0,
}));
