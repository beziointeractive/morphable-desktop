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
import { BatchCommand } from '../Command';
import type { Animation, SceneMeta, SerializedScene } from '../Types';
import { useRuntimeStore } from '../../stores/runtimeStore';
import { enterScene, leaveScene, refreshAfterSceneEdit } from './refreshEditor';



/**
 * Adds a scene, leaving the user where they were.
 *
 * Undo captures the scene before removing it, so a redo restores the same
 * identifier rather than minting a second one. Anything that named the scene in
 * between — a later command, a selection — would otherwise be left pointing at
 * a scene that no longer exists.
 */
export class AddSceneCommand implements Command {
  readonly description = 'Add scene';
  private createdId: string | null = null;
  private snapshot: SerializedScene | null = null;
  private index = -1;

  constructor(private init: Partial<Omit<SceneMeta, 'id'>> = {}) {}

  execute(): void {
    const { runtime } = useRuntimeStore.getState();
    if (!runtime) return;

    if (this.snapshot) {
      runtime.restoreScene(this.snapshot, this.index);
    } else {
      this.createdId = runtime.addScene(this.init).id;
    }
    // Deliberately does not move the user to the new scene, which `addScene`
    // states and a test pins. Execute, undo and redo therefore all leave the
    // active scene alone, which is what makes them symmetric — a switch on one
    // side only is what an earlier attempt at this got wrong.
    refreshAfterSceneEdit();
  }

  undo(): void {
    const { runtime } = useRuntimeStore.getState();
    if (!runtime || !this.createdId) return;

    this.snapshot = runtime.serializeScene(this.createdId) ?? null;
    this.index = runtime.getSceneIndex(this.createdId);
    if (!runtime.removeScene(this.createdId)) {
      // Refused — the last scene cannot go, so nothing was undone. Dropping the
      // snapshot keeps a redo from restoring a scene that never left, which
      // would put its id into the order a second time.
      this.snapshot = null;
      return;
    }
    refreshAfterSceneEdit();
  }

  getCreatedId(): string | null {
    return this.createdId;
  }
}

/**
 * Removes a scene and everything in it.
 *
 * The whole scene is captured before it goes, because undo has to restore its
 * contents and its place in the order, not merely a scene by the same name.
 */
export class DeleteSceneCommand implements Command {
  readonly description = 'Delete scene';
  private snapshot: SerializedScene | null = null;
  private index = -1;
  private wasActive = false;

  constructor(private sceneId: string) {}

  execute(): void {
    const { runtime } = useRuntimeStore.getState();
    if (!runtime) return;

    this.snapshot = runtime.serializeScene(this.sceneId) ?? null;
    this.index = runtime.getSceneIndex(this.sceneId);
    this.wasActive = runtime.getActiveSceneId() === this.sceneId;

    if (!runtime.removeScene(this.sceneId)) {
      // Refused — the last scene cannot go. Drop the snapshot so undo does not
      // restore a duplicate of a scene that never left.
      this.snapshot = null;
      return;
    }
    // `removeScene` moves off a scene it has just deleted, and moving is what
    // the selection and the shape editor are scoped to — left alone they went
    // on naming objects that no longer exist in any scene.
    if (this.wasActive) leaveScene();
    refreshAfterSceneEdit();
  }

  undo(): void {
    const { runtime } = useRuntimeStore.getState();
    if (!runtime || !this.snapshot) return;
    runtime.restoreScene(this.snapshot, this.index);
    if (this.wasActive) enterScene(this.snapshot.id);
    refreshAfterSceneEdit();
  }
}

/**
 * Renames, moves, retimes or resizes a scene.
 *
 * Coalesces by default so that dragging a scene across the workspace is one
 * history entry rather than one per pointer move; a rename or a settings change
 * passes `coalesce: false`, since two of those in quick succession are two
 * separate decisions.
 */
export class UpdateSceneCommand implements Command {
  readonly description: string;
  readonly coalesceKey?: string;

  constructor(
    private sceneId: string,
    private prev: Partial<Omit<SceneMeta, 'id'>>,
    private next: Partial<Omit<SceneMeta, 'id'>>,
    options: { coalesce?: boolean } = {},
  ) {
    const keys = Object.keys(next);
    this.description = `Update scene ${keys.join(', ')}`;
    if (options.coalesce !== false) {
      this.coalesceKey = `scene:${sceneId}:${[...keys].sort().join(',')}`;
    }
  }

  execute(): void {
    const { runtime } = useRuntimeStore.getState();
    if (!runtime) return;
    runtime.updateScene(this.sceneId, this.next);
    useRuntimeStore.getState().refreshScenes();
  }

  undo(): void {
    const { runtime } = useRuntimeStore.getState();
    if (!runtime) return;
    runtime.updateScene(this.sceneId, this.prev);
    useRuntimeStore.getState().refreshScenes();
  }

  /**
   * Absorbs the preceding update from the same gesture, keeping the oldest
   * "before" values so undo returns to where the gesture started.
   */
  mergeWith(older: Command): boolean {
    if (!(older instanceof UpdateSceneCommand)) return false;
    if (older.sceneId !== this.sceneId) return false;
    this.prev = { ...this.prev, ...older.prev };
    this.next = { ...older.next, ...this.next };
    return true;
  }
}

/**
 * Moves a scene to a new place in the document's order.
 *
 * The index it came from is captured on the way, because undoing a move is
 * putting it back where it was rather than reversing the direction — those are
 * the same only when nothing else has shifted, and a batch can shift things.
 */
export class MoveSceneCommand implements Command {
  readonly description = 'Reorder scenes';
  private from = -1;

  constructor(private sceneId: string, private toIndex: number) {}

  execute(): void {
    const { runtime } = useRuntimeStore.getState();
    if (!runtime) return;

    this.from = runtime.getSceneIndex(this.sceneId);
    if (!runtime.moveScene(this.sceneId, this.toIndex)) return;
    refreshAfterSceneEdit();
  }

  undo(): void {
    const { runtime } = useRuntimeStore.getState();
    if (!runtime || this.from === -1) return;

    runtime.moveScene(this.sceneId, this.from);
    refreshAfterSceneEdit();
  }
}

/**
 * Copies a scene and everything in it, beside the original.
 *
 * The copy is made once and remembered, so a redo restores the same scene with
 * the same identifiers rather than minting a second set — anything that named
 * the copy in between would otherwise be left pointing at nothing. That is the
 * reason `AddSceneCommand` keeps a snapshot too.
 */
export class DuplicateSceneCommand implements Command {
  readonly description = 'Duplicate scene';
  private createdId: string | null = null;
  private snapshot: SerializedScene | null = null;
  private index = -1;

  constructor(private sceneId: string) {}

  execute(): void {
    const { runtime } = useRuntimeStore.getState();
    if (!runtime) return;

    if (this.snapshot) {
      runtime.restoreScene(this.snapshot, this.index);
    } else {
      this.createdId = runtime.duplicateScene(this.sceneId)?.id ?? null;
      if (!this.createdId) return;
    }
    // Leaves the active scene alone, on the same terms as `AddSceneCommand`.
    refreshAfterSceneEdit();
  }

  undo(): void {
    const { runtime } = useRuntimeStore.getState();
    if (!runtime || !this.createdId) return;

    this.snapshot = runtime.serializeScene(this.createdId) ?? null;
    this.index = runtime.getSceneIndex(this.createdId);
    if (!runtime.removeScene(this.createdId)) {
      // Refused — the last scene cannot go, so nothing was undone. Dropping the
      // snapshot keeps a later redo from restoring a scene that never left.
      this.snapshot = null;
      return;
    }
    refreshAfterSceneEdit();
  }

  getCreatedId(): string | null {
    return this.createdId;
  }
}

/**
 * Trims a scene's animations to its new, shorter duration.
 *
 * Paired with `UpdateSceneCommand` in a batch rather than folded into it: the
 * scene update carries `Partial<SceneMeta>` and has nowhere to put the
 * animations it rewrote, so an undo through it alone restored the duration and
 * left every truncated timing truncated. That is what shortening a project did
 * — the numbers were gone, and no undo brought them back.
 *
 * Nothing to do when the scene grows: an animation inside the old end is inside
 * the new one too.
 */
export class ClampAnimationsCommand implements Command {
  readonly description = 'Trim animations to the scene';
  private replaced: Animation[] = [];

  constructor(private sceneId: string, private duration: number) {}

  execute(): void {
    const { runtime } = useRuntimeStore.getState();
    if (!runtime) return;

    this.replaced = runtime.clampAnimationsToDuration(this.duration, this.sceneId);
    // Refreshes even when nothing was trimmed. The timeline is drawn against
    // the duration that changed either way, and the path this replaces
    // refreshed unconditionally — skipping it on the quiet case would be a
    // behaviour change rather than a saving.
    refreshAfterSceneEdit();
  }

  undo(): void {
    const { runtime } = useRuntimeStore.getState();
    if (!runtime) return;

    runtime.restoreAnimationTimings(this.replaced, this.sceneId);
    refreshAfterSceneEdit();
  }
}

/** What the history list calls a shortening, which is an update and a trim. */
const RETIME_DESCRIPTION = 'Retime scene';

/**
 * The command for a scene update — with the trim, when the update shortens it.
 *
 * The two halves have to travel together: the duration is what the timeline
 * draws against and the trim is what keeps the animations inside it, and a
 * document where one has happened and the other has not is one neither caller
 * intended. There were two callers and they disagreed — the settings window
 * trimmed, `UpdateSceneCommand` did not — so which one a user got depended on
 * where they had changed the number. Deciding it here means there is nowhere
 * left to decide it differently.
 *
 * Only a shortening. A scene that grows still contains every animation that fit
 * inside the shorter one, so the trim would have nothing to do and the batch
 * would only cost the update its coalescing.
 */
export function sceneUpdateCommand(
  sceneId: string,
  prev: Partial<Omit<SceneMeta, 'id'>>,
  next: Partial<Omit<SceneMeta, 'id'>>,
  options: { coalesce?: boolean } = {},
): Command {
  const update = new UpdateSceneCommand(sceneId, prev, next, options);

  const { duration } = next;
  if (duration === undefined || prev.duration === undefined) return update;
  if (duration >= prev.duration) return update;

  return new BatchCommand(RETIME_DESCRIPTION, [update, new ClampAnimationsCommand(sceneId, duration)]);
}
