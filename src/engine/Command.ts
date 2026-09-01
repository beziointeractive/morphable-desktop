/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
/**
 * Base contract for all undoable operations.
 * Each command captures the minimal delta needed to undo/redo.
 */
export interface Command {
  /** Human-readable label for the history panel */
  readonly description: string;
  /**
   * Identity of the continuous edit this command belongs to.
   *
   * Two commands may only collapse into one undo step when their keys match
   * exactly and they arrive inside the coalescing window. This exists because
   * the store used to compare `description` instead, which is a display string:
   * it abbreviates the object id, so two different objects could produce the
   * same label and have their edits merged into a single entry that then undid
   * the wrong one.
   *
   * Leaving it undefined means "never coalesce", which is what a command that
   * already represents a whole gesture — a completed drag, a finished
   * transform — wants. Only a stream of separate commands standing in for one
   * continuous edit, such as a slider firing per input event, should set it.
   */
  readonly coalesceKey?: string;
  execute(): void;
  /**
   * Revert to the state as it stood immediately before `execute()` ran.
   *
   * Which is the rule about *when* a command may capture that state, and the
   * one thing the two styles in this folder have to agree on. Some commands are
   * handed their before-state by the caller — `UpdatePropertyCommand` takes
   * `prevProps` — and some read it inside `execute` — `MoveObjectsCommand`
   * snapshots there. Either is sound on its own; what is not is a caller that
   * captures, lets the scene change, and only then executes, because the
   * command then holds an "after" it will faithfully restore.
   *
   * A `BatchCommand` makes this sharper rather than softer: its children run in
   * order, so a child handed its before-state up front holds the state as it
   * was before the *batch*, not before itself. That is still correct to undo —
   * the reverse order walks back through it — but only while every child in the
   * batch was captured against the same moment.
   */
  undo(): void;
  /**
   * Coalescing hook. Called on the newer command with the previous entry on the
   * history stack when both carry the same {@link coalesceKey} and arrived
   * inside the window. Absorb `older` and return true to collapse both into
   * this single undo step; return false to keep them separate.
   */
  mergeWith?(older: Command): boolean;
  /** Set by the history store when the command lands on the stack; drives gesture coalescing. */
  _timestamp?: number;
  /**
   * The scene this edit belongs to. Set by the history store, like `_timestamp`.
   *
   * The runtime keeps objects and animations per scene, and its unqualified
   * accessors — `getObject`, `getAllAnimations`, `restorePosition` — mean "in
   * whichever scene is active right now". The history stack is document-wide.
   * So a command undone while a different scene is active looked in the wrong
   * place: `AddObjectCommand.undo` missed, skipped its whole body, and the undo
   * was consumed having done nothing — after which redo added the object to the
   * scene the user had switched to, leaving one object in two scenes.
   *
   * Recorded here rather than by each command class so there is one rule and
   * one place that applies it.
   */
  _sceneId?: string;
}

/**
 * Groups multiple commands into a single undoable transaction.
 * Used for bulk operations like "Delete 5 selected objects" or
 * multi-property updates from a single gesture.
 */
export class BatchCommand implements Command {
  readonly description: string;
  private commands: Command[];

  constructor(description: string, commands: Command[]) {
    this.description = description;
    this.commands = commands;
  }

  /**
   * Runs the children in order, and puts back what ran if one of them throws.
   *
   * Without the rollback a failed batch left the scene holding every child that
   * had already finished, with nothing offering to revert them: the history
   * store does not push a command whose `execute` threw, precisely because a
   * partial edit cannot be undone as a unit. For a batch that reasoning only
   * holds if the batch leaves nothing partial behind.
   *
   * The throw is re-raised once the rollback is done, so the store still
   * refuses the entry rather than recording an edit that did not happen.
   */
  execute(): void {
    const applied: Command[] = [];

    try {
      for (const cmd of this.commands) {
        cmd.execute();
        applied.push(cmd);
      }
    } catch (error) {
      for (const cmd of [...applied].reverse()) {
        try {
          cmd.undo();
        } catch (rollbackError) {
          // Reported and carried on with: one child that will not revert must
          // not strand the ones after it, which still can.
          console.error('[Batch] Rollback failed for', cmd.description, rollbackError);
        }
      }
      throw error;
    }
  }

  undo(): void {
    [...this.commands].reverse().forEach(cmd => cmd.undo());
  }
}
