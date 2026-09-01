/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { useHistoryStore } from './historyStore';
import { BatchCommand, type Command } from '@/engine/Command';
import { useProjectStore } from './projectStore';

/** Records execute/undo calls into a shared log so ordering can be asserted. */
class TrackedCommand implements Command {
  readonly description: string;

  constructor(description: string, private log: string[]) {
    this.description = description;
  }

  execute(): void {
    this.log.push(`execute:${this.description}`);
  }

  undo(): void {
    this.log.push(`undo:${this.description}`);
  }
}

/**
 * Stands in for a property-update command: names the edit it belongs to and
 * knows how to absorb its predecessor.
 */
class PropertyLikeCommand implements Command {
  readonly description = 'Update property';
  readonly coalesceKey?: string;
  prevProps: Record<string, unknown>;
  newProps: Record<string, unknown>;

  constructor(
    prevProps: Record<string, unknown>,
    newProps: Record<string, unknown>,
    // null means "no key at all"; passing undefined would just take the default.
    key: string | null = 'props:obj-1:x',
  ) {
    this.prevProps = prevProps;
    this.newProps = newProps;
    this.coalesceKey = key ?? undefined;
  }

  execute(): void {}
  undo(): void {}

  mergeWith(older: Command): boolean {
    if (!(older instanceof PropertyLikeCommand)) return false;
    this.prevProps = { ...this.prevProps, ...older.prevProps };
    this.newProps = { ...older.newProps, ...this.newProps };
    return true;
  }
}

class MergeableCommand implements Command {
  readonly description = 'Mergeable';
  readonly coalesceKey = 'mergeable';
  merged = 0;

  constructor(private canMerge: boolean) {}

  execute(): void {}
  undo(): void {}

  mergeWith(): boolean {
    if (!this.canMerge) return false;
    this.merged += 1;
    return true;
  }
}

/** A command that represents a whole gesture and must never be absorbed. */
class GestureCommand implements Command {
  readonly description = 'Gesture';

  constructor(private log: string[], private label: string) {}

  execute(): void { this.log.push(`execute:${this.label}`); }
  undo(): void { this.log.push(`undo:${this.label}`); }

  mergeWith(): boolean { return true; }
}

/** Throws from undo, to check the stack does not desynchronise from the scene. */
class FailingCommand implements Command {
  readonly description = 'Failing';
  execute(): void {}
  undo(): void { throw new Error('undo blew up'); }
}

const store = () => useHistoryStore.getState();

describe('historyStore', () => {
  beforeEach(() => {
    useHistoryStore.getState().clearHistory();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('executes a command and makes it undoable', () => {
    const log: string[] = [];
    store().executeCommand(new TrackedCommand('A', log));

    expect(log).toEqual(['execute:A']);
    expect(store().canUndo()).toBe(true);
    expect(store().canRedo()).toBe(false);
  });

  it('undoes and redoes in last-in-first-out order', () => {
    const log: string[] = [];
    store().executeCommand(new TrackedCommand('A', log));
    store().executeCommand(new TrackedCommand('B', log));

    store().undo();
    store().undo();
    expect(log).toEqual(['execute:A', 'execute:B', 'undo:B', 'undo:A']);

    store().redo();
    store().redo();
    expect(log.slice(-2)).toEqual(['execute:A', 'execute:B']);
    expect(store().canUndo()).toBe(true);
    expect(store().canRedo()).toBe(false);
  });

  it('ignores undo and redo when the respective stack is empty', () => {
    const log: string[] = [];
    store().undo();
    store().redo();
    expect(log).toEqual([]);

    store().executeCommand(new TrackedCommand('A', log));
    store().redo();
    expect(log).toEqual(['execute:A']);
  });

  it('clears the redo stack when a new command is executed', () => {
    const log: string[] = [];
    store().executeCommand(new TrackedCommand('A', log));
    store().undo();
    expect(store().canRedo()).toBe(true);

    store().executeCommand(new TrackedCommand('B', log));
    expect(store().canRedo()).toBe(false);
  });

  it('clearHistory empties both stacks', () => {
    const log: string[] = [];
    store().executeCommand(new TrackedCommand('A', log));
    store().undo();

    store().clearHistory();
    expect(store().canUndo()).toBe(false);
    expect(store().canRedo()).toBe(false);
  });

  it('undoes a batch in reverse order', () => {
    const log: string[] = [];
    store().executeCommand(
      new BatchCommand('Batch', [new TrackedCommand('A', log), new TrackedCommand('B', log)]),
    );
    store().undo();

    expect(log).toEqual(['execute:A', 'execute:B', 'undo:B', 'undo:A']);
  });

  describe('gesture coalescing', () => {
    it('merges two property updates inside the coalesce window into one step', () => {
      store().executeCommand(new PropertyLikeCommand({ x: 0 }, { x: 10 }));
      store().executeCommand(new PropertyLikeCommand({ x: 10 }, { x: 20 }));

      expect(useHistoryStore.getState().past).toHaveLength(1);

      const merged = useHistoryStore.getState().past[0] as PropertyLikeCommand;
      expect(merged.prevProps).toEqual({ x: 0 });
      expect(merged.newProps).toEqual({ x: 20 });
    });

    it('keeps them separate once the coalesce window has elapsed', () => {
      vi.useFakeTimers();
      store().executeCommand(new PropertyLikeCommand({ x: 0 }, { x: 10 }));
      vi.advanceTimersByTime(600);
      store().executeCommand(new PropertyLikeCommand({ x: 10 }, { x: 20 }));

      expect(useHistoryStore.getState().past).toHaveLength(2);
    });

    it('does not coalesce commands of different kinds', () => {
      const log: string[] = [];
      store().executeCommand(new TrackedCommand('A', log));
      store().executeCommand(new PropertyLikeCommand({ x: 0 }, { x: 10 }));

      expect(useHistoryStore.getState().past).toHaveLength(2);
    });

    it('does not merge edits to different targets that happen to look alike', () => {
      // The store used to key coalescing on the display description, which
      // abbreviates the object id. Two objects whose labels collided had their
      // edits folded into one entry that then reverted only the later one.
      store().executeCommand(new PropertyLikeCommand({ x: 0 }, { x: 10 }, 'props:obj-1:x'));
      store().executeCommand(new PropertyLikeCommand({ x: 0 }, { x: 99 }, 'props:obj-2:x'));

      expect(useHistoryStore.getState().past).toHaveLength(2);
    });

    it('never absorbs a command that represents a whole gesture', () => {
      // Two drags made in quick succession are two undo steps, however eagerly
      // the command would merge if asked.
      const log: string[] = [];
      store().executeCommand(new GestureCommand(log, 'A'));
      store().executeCommand(new GestureCommand(log, 'B'));

      expect(useHistoryStore.getState().past).toHaveLength(2);

      store().undo();
      expect(log.slice(-1)).toEqual(['undo:B']);
    });

    it('merges a keyed edit with a matching one but not with an unkeyed neighbour', () => {
      store().executeCommand(new PropertyLikeCommand({ x: 0 }, { x: 10 }, null));
      store().executeCommand(new PropertyLikeCommand({ x: 10 }, { x: 20 }, null));

      expect(useHistoryStore.getState().past).toHaveLength(2);
    });

    it('defers to mergeWith and keeps both entries when it declines', () => {
      store().executeCommand(new MergeableCommand(true));
      store().executeCommand(new MergeableCommand(true));
      expect(useHistoryStore.getState().past).toHaveLength(1);

      store().clearHistory();
      store().executeCommand(new MergeableCommand(false));
      store().executeCommand(new MergeableCommand(false));
      expect(useHistoryStore.getState().past).toHaveLength(2);
    });
  });

  describe('a command that throws', () => {
    it('still comes off the undo stack, so the same partial revert is not applied twice', () => {
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const log: string[] = [];
      store().executeCommand(new TrackedCommand('A', log));
      store().executeCommand(new FailingCommand());

      store().undo();

      expect(store().canUndo()).toBe(true);
      expect(store().canRedo()).toBe(true);
      expect(spy).toHaveBeenCalled();

      // The entry beneath it is still reachable.
      store().undo();
      expect(log).toEqual(['execute:A', 'undo:A']);
      spy.mockRestore();
    });
  });
});

describe('a command that throws from execute', () => {
  class ThrowsOnExecute implements Command {
    readonly description = 'Throws on execute';
    execute(): never {
      throw new Error('half applied');
    }
    undo(): void {}
  }

  beforeEach(() => {
    useProjectStore.getState().markSaved();
    useHistoryStore.getState().clearHistory();
  });

  it('leaves the project marked unsaved', () => {
    // The mark used to run after the command, so the one case where the
    // document is in a state nobody designed was also the one case where the
    // title bar said it was safely on disk.
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(useProjectStore.getState().isDirty).toBe(false);
    store().executeCommand(new ThrowsOnExecute());

    expect(useProjectStore.getState().isDirty).toBe(true);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('is not pushed onto the stack', () => {
    // A command that did not finish cannot be undone as a unit, and offering
    // to would apply a partial revert to a partial edit.
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});

    store().executeCommand(new ThrowsOnExecute());

    expect(store().canUndo()).toBe(false);
    spy.mockRestore();
  });
})

/** Throws from execute, so a batch can be made to fail part way through. */
class RefusingCommand implements Command {
  readonly description: string;

  constructor(description: string, private log: string[]) {
    this.description = description;
  }

  execute(): void {
    this.log.push(`execute:${this.description}`);
    throw new Error(`${this.description} refused`);
  }

  undo(): void {
    this.log.push(`undo:${this.description}`);
  }
}

describe('BatchCommand — a child that throws', () => {
  it('puts back the children that already ran', () => {
    // The store does not push a command whose execute threw, because a partial
    // edit cannot be undone as a unit. For a batch that only holds if the batch
    // leaves nothing partial behind.
    const log: string[] = [];
    const batch = new BatchCommand('Three things', [
      new TrackedCommand('first', log),
      new TrackedCommand('second', log),
      new RefusingCommand('third', log),
    ]);

    expect(() => batch.execute()).toThrow('third refused');

    expect(log).toEqual([
      'execute:first',
      'execute:second',
      'execute:third',
      'undo:second',
      'undo:first',
    ]);
  });

  it('keeps a failed batch off the history stack', () => {
    const log: string[] = [];
    useHistoryStore.getState().executeCommand(new BatchCommand('Three things', [
      new TrackedCommand('first', log),
      new RefusingCommand('second', log),
    ]));

    expect(useHistoryStore.getState().past).toHaveLength(0);
    expect(log).toEqual(['execute:first', 'execute:second', 'undo:first']);
  });
});

describe('history — a redo that fails', () => {
  it('does not offer to undo a command that did not finish', () => {
    const log: string[] = [];
    let refuse = false;
    const flaky: Command = {
      description: 'Flaky',
      execute() {
        log.push('execute');
        if (refuse) throw new Error('refused');
      },
      undo() { log.push('undo'); },
    };

    useHistoryStore.getState().executeCommand(flaky);
    useHistoryStore.getState().undo();
    refuse = true;
    useHistoryStore.getState().redo();

    // Off `future` either way — leaving it would offer the same partial redo
    // again — but not onto `past`, which would offer to revert an edit that
    // only half happened.
    expect(useHistoryStore.getState().past).toHaveLength(0);
    expect(useHistoryStore.getState().future).toHaveLength(0);
  });

  it('records a redo that succeeded', () => {
    const log: string[] = [];
    const cmd = new TrackedCommand('ok', log);

    useHistoryStore.getState().executeCommand(cmd);
    useHistoryStore.getState().undo();
    useHistoryStore.getState().redo();

    expect(useHistoryStore.getState().past).toEqual([cmd]);
    expect(useHistoryStore.getState().future).toHaveLength(0);
  });
});
