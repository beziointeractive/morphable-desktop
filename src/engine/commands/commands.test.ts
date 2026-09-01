/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { sceneUpdateCommand } from './SceneCommands';
import { useEditorStore } from '@/stores/editorStore';
import { useTimelineStore } from '@/stores/timelineStore';
import { useHistoryStore } from '@/stores/historyStore';
import { BatchCommand } from '../Command';
import { AddObjectCommand } from './AddObjectCommand';
import { DeleteObjectCommand } from './DeleteObjectCommand';
import { UpdateMultiplePropertiesCommand, UpdatePropertyCommand } from './UpdatePropertyCommand';
import { AddAnimationCommand } from './AddAnimationCommand';
import { DeleteAnimationCommand, UpdateAnimationCommand } from './DeleteAnimationCommand';
import { ReorderObjectsCommand } from './ReorderObjectsCommand';
import { GroupObjectsCommand, UngroupObjectsCommand } from './GroupObjectsCommand';
import { PasteObjectsCommand } from './PasteObjectsCommand';
import { MoveObjectsCommand, moveOps } from './MoveObjectsCommand';
import { applyMatrix, composeGroupMatrix, isIdentityGroupTransform } from '@/lib/spatial/groupTransform';
import type { SceneObject } from '../Types';

/**
 * Tests for the command layer.
 *
 * Architectural decision AD-03 in Section 3.7.2 states that every state
 * mutation passes through a command, which is what makes undo a structural
 * guarantee rather than a per-feature obligation. The guarantee is only worth
 * what the commands' reversal is worth, so what these tests assert is not that
 * each command does something, but that each command's undo restores the state
 * that existed before it ran.
 *
 * The round trip is the property under test throughout: execute, undo, and
 * compare against the captured prior state. A command that applies correctly
 * and reverses incorrectly is worse than one that fails outright, because the
 * damage is silent and arrives later.
 */

function initRuntime() {
  useRuntimeStore.getState().initRuntime('youtube_video');
  return useRuntimeStore.getState().runtime!;
}

function spawn(props: Record<string, unknown> = {}): SceneObject {
  const cmd = new AddObjectCommand('box', { x: 0, y: 0, width: 100, height: 100, ...props });
  cmd.execute();
  const id = cmd.getCreatedId()!;
  return useRuntimeStore.getState().runtime!.getObject(id)!;
}

describe('AddObjectCommand', () => {
  beforeEach(() => { initRuntime(); });

  it('creates an object on execute', () => {
    const cmd = new AddObjectCommand('box', { x: 10, y: 20 });
    cmd.execute();
    const id = cmd.getCreatedId();
    expect(id).toBeTruthy();
    expect(useRuntimeStore.getState().runtime!.getObject(id!)).toBeDefined();
  });

  it('removes the object on undo', () => {
    const cmd = new AddObjectCommand('box', {});
    cmd.execute();
    const id = cmd.getCreatedId()!;
    cmd.undo();
    expect(useRuntimeStore.getState().runtime!.getObject(id)).toBeUndefined();
  });

  it('restores the same identifier on redo, so animations still resolve', () => {
    const cmd = new AddObjectCommand('box', {});
    cmd.execute();
    const id = cmd.getCreatedId()!;
    cmd.undo();
    cmd.execute();
    expect(useRuntimeStore.getState().runtime!.getObject(id)).toBeDefined();
  });

  it('restores the object at its original stacking position', () => {
    const rt = useRuntimeStore.getState().runtime!;
    const a = spawn();
    const target = new AddObjectCommand('box', {});
    target.execute();
    const targetId = target.getCreatedId()!;
    const c = spawn();

    target.undo();
    target.execute();

    expect(rt.getAllObjects().map(o => o.id)).toEqual([a.id, targetId, c.id]);
  });

  it('carries the supplied properties through a full undo and redo cycle', () => {
    const cmd = new AddObjectCommand('box', { x: 42, y: 84, width: 7 });
    cmd.execute();
    const id = cmd.getCreatedId()!;
    cmd.undo();
    cmd.execute();
    const restored = useRuntimeStore.getState().runtime!.getObject(id)!;
    expect(restored.props.x).toBe(42);
    expect(restored.props.y).toBe(84);
    expect(restored.props.width).toBe(7);
  });
});

describe('DeleteObjectCommand', () => {
  beforeEach(() => { initRuntime(); });

  it('removes the object on execute and restores it on undo', () => {
    const rt = useRuntimeStore.getState().runtime!;
    const obj = spawn({ x: 15 });

    const cmd = new DeleteObjectCommand(obj.id);
    cmd.execute();
    expect(rt.getObject(obj.id)).toBeUndefined();

    cmd.undo();
    const restored = rt.getObject(obj.id);
    expect(restored).toBeDefined();
    expect(restored!.props.x).toBe(15);
  });

  it('restores the object to its original index rather than appending it', () => {
    const rt = useRuntimeStore.getState().runtime!;
    const a = spawn();
    const b = spawn();
    const c = spawn();

    const cmd = new DeleteObjectCommand(b.id);
    cmd.execute();
    cmd.undo();

    // Appending on restore would silently change z-order, which is a visible
    // defect the user did not ask for.
    expect(rt.getAllObjects().map(o => o.id)).toEqual([a.id, b.id, c.id]);
  });

  it('is inert when the target no longer exists', () => {
    const cmd = new DeleteObjectCommand('obj_missing');
    expect(() => { cmd.execute(); cmd.undo(); }).not.toThrow();
  });
});

describe('UpdatePropertyCommand', () => {
  beforeEach(() => { initRuntime(); });

  it('applies the new properties on execute', () => {
    const rt = useRuntimeStore.getState().runtime!;
    const obj = spawn({ x: 0 });

    new UpdatePropertyCommand(obj.id, { x: 0 }, { x: 250 }).execute();
    expect(rt.getObject(obj.id)!.props.x).toBe(250);
  });

  it('restores the previous properties on undo', () => {
    const rt = useRuntimeStore.getState().runtime!;
    const obj = spawn({ x: 0, opacity: 1 });

    const cmd = new UpdatePropertyCommand(obj.id, { x: 0, opacity: 1 }, { x: 250, opacity: 0.5 });
    cmd.execute();
    cmd.undo();

    expect(rt.getObject(obj.id)!.props.x).toBe(0);
    expect(rt.getObject(obj.id)!.props.opacity).toBe(1);
  });

  it('leaves properties it does not name untouched', () => {
    const rt = useRuntimeStore.getState().runtime!;
    const obj = spawn({ x: 5, y: 9 });

    new UpdatePropertyCommand(obj.id, { x: 5 }, { x: 11 }).execute();
    expect(rt.getObject(obj.id)!.props.y).toBe(9);
  });

  it('survives repeated execute and undo without drift', () => {
    const rt = useRuntimeStore.getState().runtime!;
    const obj = spawn({ x: 0 });
    const cmd = new UpdatePropertyCommand(obj.id, { x: 0 }, { x: 100 });

    for (let i = 0; i < 5; i++) {
      cmd.execute();
      expect(rt.getObject(obj.id)!.props.x).toBe(100);
      cmd.undo();
      expect(rt.getObject(obj.id)!.props.x).toBe(0);
    }
  });

  it('carries a description naming the changed properties', () => {
    const cmd = new UpdatePropertyCommand('obj_abc12345', { x: 0 }, { x: 1 });
    // The history store's coalescing test uses description identity to decide
    // whether two commands are one gesture, so it must be stable and specific.
    expect(cmd.description).toContain('x');
  });
});

describe('AddAnimationCommand and DeleteAnimationCommand', () => {
  beforeEach(() => { initRuntime(); });

  it('adds an animation on execute and removes it on undo', () => {
    const rt = useRuntimeStore.getState().runtime!;
    const obj = spawn();

    const cmd = new AddAnimationCommand({
      obj, type: 'move', from: { x: 0 }, to: { x: 100 }, delay: 0, duration: 1000,
    });
    cmd.execute();
    expect(rt.getAllAnimations()).toHaveLength(1);

    cmd.undo();
    expect(rt.getAllAnimations()).toHaveLength(0);
  });

  it('restores an animation that still drives the scene after undo and redo', () => {
    const rt = useRuntimeStore.getState().runtime!;
    const obj = spawn({ x: 0 });

    const cmd = new AddAnimationCommand({
      obj, type: 'move', from: { x: 0 }, to: { x: 100 }, delay: 0, duration: 1000,
    });
    cmd.execute();
    cmd.undo();
    cmd.execute();

    // A restored animation that no longer evaluates is worse than one that is
    // absent, because the timeline shows it and the canvas does not honour it.
    rt.seekAll(500);
    expect(rt.getObject(obj.id)!.props.x).toBeCloseTo(50, 5);
  });

  it('deletes an animation and restores it at its original index', () => {
    const rt = useRuntimeStore.getState().runtime!;
    const obj = spawn();

    const first = rt.add({ obj, type: 'move', from: { x: 0 }, to: { x: 10 }, delay: 0, duration: 100 });
    const second = rt.add({ obj, type: 'opacity', from: { opacity: 1 }, to: { opacity: 0 }, delay: 200, duration: 100 });
    const third = rt.add({ obj, type: 'rotate', from: { rotate: 0 }, to: { rotate: 90 }, delay: 400, duration: 100 });

    const cmd = new DeleteAnimationCommand(second.id);
    cmd.execute();
    expect(rt.getAllAnimations().map(a => a.id)).toEqual([first.id, third.id]);

    cmd.undo();
    expect(rt.getAllAnimations().map(a => a.id)).toEqual([first.id, second.id, third.id]);
  });

  it('restores a deleted animation with its timing intact', () => {
    const rt = useRuntimeStore.getState().runtime!;
    const obj = spawn({ x: 0 });
    const anim = rt.add({ obj, type: 'move', from: { x: 0 }, to: { x: 200 }, delay: 1000, duration: 1000 });

    const cmd = new DeleteAnimationCommand(anim.id);
    cmd.execute();
    cmd.undo();

    const restored = rt.getAllAnimations()[0];
    expect(restored.delay).toBe(1000);
    expect(restored.duration).toBe(1000);

    // Easing is a function and cannot survive serialisation; a restored
    // animation that lost it would evaluate linearly and silently change.
    rt.seekAll(1500);
    expect(rt.getObject(obj.id)!.props.x).toBeCloseTo(100, 5);
  });

  it('is inert when the animation no longer exists', () => {
    const cmd = new DeleteAnimationCommand('anim_missing');
    expect(() => { cmd.execute(); cmd.undo(); }).not.toThrow();
  });
});

describe('ReorderObjectsCommand', () => {
  beforeEach(() => { initRuntime(); });

  it('applies the new order on execute and restores the previous on undo', () => {
    const rt = useRuntimeStore.getState().runtime!;
    const a = spawn();
    const b = spawn();
    const c = spawn();

    const prev = [a.id, b.id, c.id];
    const next = [c.id, a.id, b.id];

    const cmd = new ReorderObjectsCommand(prev, next);
    cmd.execute();
    expect(rt.getAllObjects().map(o => o.id)).toEqual(next);

    cmd.undo();
    expect(rt.getAllObjects().map(o => o.id)).toEqual(prev);
  });

  it('preserves object properties across a reorder', () => {
    const rt = useRuntimeStore.getState().runtime!;
    const a = spawn({ x: 1 });
    const b = spawn({ x: 2 });

    new ReorderObjectsCommand([a.id, b.id], [b.id, a.id]).execute();
    expect(rt.getObject(a.id)!.props.x).toBe(1);
    expect(rt.getObject(b.id)!.props.x).toBe(2);
  });
});

describe('BatchCommand', () => {
  beforeEach(() => { initRuntime(); });

  it('executes its constituents in order', () => {
    const order: string[] = [];
    const make = (name: string) => ({
      description: name,
      execute: () => { order.push(`do:${name}`); },
      undo: () => { order.push(`undo:${name}`); },
    });

    new BatchCommand('batch', [make('a'), make('b'), make('c')]).execute();
    expect(order).toEqual(['do:a', 'do:b', 'do:c']);
  });

  it('undoes its constituents in reverse order', () => {
    const order: string[] = [];
    const make = (name: string) => ({
      description: name,
      execute: () => { order.push(`do:${name}`); },
      undo: () => { order.push(`undo:${name}`); },
    });

    const batch = new BatchCommand('batch', [make('a'), make('b'), make('c')]);
    batch.execute();
    order.length = 0;
    batch.undo();

    // Reverse order is required, not cosmetic: a later command may depend on
    // state an earlier one established, so unwinding forwards can reverse a
    // command whose precondition has already been removed.
    expect(order).toEqual(['undo:c', 'undo:b', 'undo:a']);
  });

  it('reverses a multi-object deletion as a single step', () => {
    const rt = useRuntimeStore.getState().runtime!;
    const a = spawn();
    const b = spawn();
    const c = spawn();

    const batch = new BatchCommand('Delete 2 objects', [
      new DeleteObjectCommand(a.id),
      new DeleteObjectCommand(c.id),
    ]);

    batch.execute();
    expect(rt.getAllObjects().map(o => o.id)).toEqual([b.id]);

    batch.undo();
    expect(rt.getAllObjects().map(o => o.id).sort()).toEqual([a.id, b.id, c.id].sort());
  });
});

describe('Command layer — cross-command state consistency', () => {
  beforeEach(() => { initRuntime(); });

  it('leaves the store object list in step with the runtime after each command', () => {
    const rt = useRuntimeStore.getState().runtime!;
    const obj = spawn();

    const del = new DeleteObjectCommand(obj.id);
    del.execute();
    expect(useRuntimeStore.getState().objects).toHaveLength(rt.getAllObjects().length);

    del.undo();
    expect(useRuntimeStore.getState().objects).toHaveLength(rt.getAllObjects().length);
  });

  it('does not orphan animations when their object is deleted and restored', () => {
    const rt = useRuntimeStore.getState().runtime!;
    const obj = spawn({ x: 0 });
    rt.add({ obj, type: 'move', from: { x: 0 }, to: { x: 100 }, delay: 0, duration: 1000 });

    const del = new DeleteObjectCommand(obj.id);
    del.execute();
    del.undo();

    // Every surviving animation must reference an object that exists; a
    // dangling reference is the condition the project validator rejects a file
    // for, so the runtime must not be able to reach it through undo either.
    for (const anim of rt.getAllAnimations()) {
      expect(rt.getObject(anim.objId), `animation ${anim.id} references a missing object`).toBeDefined();
    }
  });
});

describe('UpdatePropertyCommand — gesture coalescing', () => {
  beforeEach(initRuntime);

  it('names the object and the exact properties it touches', () => {
    const obj = spawn();
    const cmd = new UpdatePropertyCommand(obj.id, { x: 0 }, { x: 10 });

    // The store used to infer this from the description, which abbreviates the
    // identifier and so could not distinguish two objects reliably.
    expect(cmd.coalesceKey).toBe(`props:${obj.id}:x`);
  });

  it('gives the same key whatever order the properties were written in', () => {
    const obj = spawn();
    const a = new UpdatePropertyCommand(obj.id, {}, { x: 1, y: 2 });
    const b = new UpdatePropertyCommand(obj.id, {}, { y: 2, x: 1 });

    expect(a.coalesceKey).toBe(b.coalesceKey);
  });

  it('carries no key when the caller already commits one gesture at a time', () => {
    const obj = spawn();
    expect(new UpdatePropertyCommand(obj.id, { x: 0 }, { x: 10 }, { coalesce: false }).coalesceKey)
      .toBeUndefined();
  });

  it('keeps the oldest before-values when absorbing its predecessor', () => {
    const obj = spawn();
    const first = new UpdatePropertyCommand(obj.id, { x: 0 }, { x: 10 });
    const second = new UpdatePropertyCommand(obj.id, { x: 10 }, { x: 20 });

    expect(second.mergeWith(first)).toBe(true);
    expect(second.prevProps).toEqual({ x: 0 });
    expect(second.newProps).toEqual({ x: 20 });
  });

  it('undoes a merged pair back to where the gesture started', () => {
    const obj = spawn({ x: 0 });
    const first = new UpdatePropertyCommand(obj.id, { x: 0 }, { x: 10 });
    first.execute();
    const second = new UpdatePropertyCommand(obj.id, { x: 10 }, { x: 20 });
    second.execute();
    second.mergeWith(first);

    second.undo();
    expect(useRuntimeStore.getState().runtime!.getObject(obj.id)!.props.x).toBe(0);
  });

  it('refuses to merge across two different objects', () => {
    // Merging here would discard one object's original values entirely, so the
    // check is made outright rather than left to the key.
    const a = spawn();
    const b = spawn();
    const first = new UpdatePropertyCommand(a.id, { x: 0 }, { x: 10 });
    const second = new UpdatePropertyCommand(b.id, { x: 0 }, { x: 99 });

    expect(second.mergeWith(first)).toBe(false);
  });
});

describe('UpdateAnimationCommand', () => {
  beforeEach(initRuntime);

  function spawnAnimation() {
    const obj = spawn();
    const add = new AddAnimationCommand({
      obj, type: 'move', from: { x: 0, y: 0 }, to: { x: 100, y: 0 }, delay: 0, duration: 1000,
    });
    add.execute();
    const anim = useRuntimeStore.getState().runtime!.getAllAnimations()[0];
    return { obj, anim };
  }

  it('names the animation and the fields it writes', () => {
    const { anim } = spawnAnimation();
    expect(new UpdateAnimationCommand(anim.id, { to: { x: 5, y: 5 } }).coalesceKey)
      .toBe(`anim:${anim.id}:to`);
  });

  it('carries no key when a caller commits the whole gesture itself', () => {
    const { anim } = spawnAnimation();
    expect(new UpdateAnimationCommand(anim.id, { to: { x: 5, y: 5 } }, { coalesce: false }).coalesceKey)
      .toBeUndefined();
  });

  it('reverts to a supplied prior state rather than to what it finds', () => {
    // A path drag applies its moves straight to the runtime and records them
    // afterwards, by which point the runtime no longer holds the start values.
    const { anim } = spawnAnimation();
    const runtime = useRuntimeStore.getState().runtime!;
    runtime.updateAnimation(anim.id, { to: { x: 900, y: 900 } });

    const cmd = new UpdateAnimationCommand(
      anim.id,
      { to: { x: 900, y: 900 } },
      { coalesce: false, previousState: { to: { x: 100, y: 0 } } },
    );
    cmd.execute();
    cmd.undo();

    const reverted = runtime.getAllAnimations().find(a => a.id === anim.id)!;
    expect(reverted.to).toEqual({ x: 100, y: 0 });
  });
});

describe('GroupObjectsCommand', () => {
  beforeEach(() => { initRuntime(); });

  const runtime = () => useRuntimeStore.getState().runtime!;

  it('creates one group object holding every member', () => {
    const a = spawn({ x: 0 });
    const b = spawn({ x: 100 });
    const cmd = new GroupObjectsCommand([a.id, b.id]);
    cmd.execute();

    const group = runtime().getObject(cmd.groupId!)!;
    expect(group.type).toBe('group');
    expect(runtime().getObject(a.id)!.props.groupId).toBe(group.id);
    expect(runtime().getObject(b.id)!.props.groupId).toBe(group.id);
  });

  it('pivots the group on the centre of its members', () => {
    const a = spawn({ x: 0, y: 0, width: 100, height: 100 });
    const b = spawn({ x: 200, y: 0, width: 100, height: 100 });
    const cmd = new GroupObjectsCommand([a.id, b.id]);
    cmd.execute();

    const group = runtime().getObject(cmd.groupId!)!;
    expect(group.props.pivotX).toBe(100);
    expect(group.props.pivotY).toBe(0);
    // Position and pivot must be assigned from the same value; the group's
    // transform is only an exact identity while the two agree.
    expect(group.props.x).toBe(group.props.pivotX);
    expect(group.props.y).toBe(group.props.pivotY);
  });

  it('leaves members exactly where they were', () => {
    const a = spawn({ x: 37, y: -12 });
    new GroupObjectsCommand([a.id]).execute();

    expect(runtime().getObject(a.id)!.props.x).toBe(37);
    expect(runtime().getObject(a.id)!.props.y).toBe(-12);
  });

  it('restores every prior parent on undo', () => {
    const a = spawn();
    const b = spawn();
    const outer = new GroupObjectsCommand([a.id, b.id]);
    outer.execute();
    const inner = new GroupObjectsCommand([a.id]);
    inner.execute();

    inner.undo();

    expect(runtime().getObject(a.id)!.props.groupId).toBe(outer.groupId);
    expect(runtime().getObject(inner.groupId!)).toBeUndefined();
  });

  it('reuses the same group id on redo, so animations still resolve', () => {
    const a = spawn();
    const cmd = new GroupObjectsCommand([a.id]);
    cmd.execute();
    const firstId = cmd.groupId!;
    cmd.undo();
    cmd.execute();

    expect(cmd.groupId).toBe(firstId);
    expect(runtime().getObject(firstId)).toBeDefined();
  });

  it('nests the new group under the group its members shared', () => {
    const a = spawn();
    const b = spawn();
    const outer = new GroupObjectsCommand([a.id, b.id]);
    outer.execute();

    const inner = new GroupObjectsCommand([a.id, b.id]);
    inner.execute();

    expect(runtime().getObject(inner.groupId!)!.props.groupId).toBe(outer.groupId);
  });

  it('does not tear a child out of a group it is grouping wholesale', () => {
    const a = spawn();
    const existing = new GroupObjectsCommand([a.id]);
    existing.execute();

    const cmd = new GroupObjectsCommand([existing.groupId!, a.id]);
    cmd.execute();

    // `a` stays inside the group it was already in; only that group moves.
    expect(runtime().getObject(a.id)!.props.groupId).toBe(existing.groupId);
    expect(runtime().getObject(existing.groupId!)!.props.groupId).toBe(cmd.groupId);
  });
});

describe('grouping leaves the group selected', () => {
  beforeEach(() => { initRuntime(); });

  it('selects the group it just made', () => {
    // The group is what the user was building, so it is what the handles and
    // the property panel should be on — not the members it now owns.
    const a = spawn({ x: 0 });
    const b = spawn({ x: 200 });

    useRuntimeStore.getState().groupObjects([a.id, b.id]);

    const groupId = useRuntimeStore.getState().objects.find(o => o.type === 'group')!.id;
    expect(useEditorStore.getState().selectedIds).toEqual([groupId]);
  });
});

describe('UngroupObjectsCommand', () => {
  beforeEach(() => { initRuntime(); });

  const runtime = () => useRuntimeStore.getState().runtime!;

  it('dissolves the group and frees its children', () => {
    const a = spawn();
    const group = new GroupObjectsCommand([a.id]);
    group.execute();

    new UngroupObjectsCommand([group.groupId!]).execute();

    expect(runtime().getObject(group.groupId!)).toBeUndefined();
    expect(runtime().getObject(a.id)).toBeDefined();
    expect(runtime().getObject(a.id)!.props.groupId).toBeUndefined();
  });

  it('accepts a member and dissolves the group around it', () => {
    const a = spawn();
    const group = new GroupObjectsCommand([a.id]);
    group.execute();

    new UngroupObjectsCommand([a.id]).execute();

    expect(runtime().getObject(group.groupId!)).toBeUndefined();
  });

  it('leaves a member untouched when the group never moved', () => {
    const a = spawn({ x: 40, y: 90, rotate: 15, scale: 2 });
    const group = new GroupObjectsCommand([a.id]);
    group.execute();

    new UngroupObjectsCommand([group.groupId!]).execute();

    const props = runtime().getObject(a.id)!.props;
    expect(props.x).toBe(40);
    expect(props.y).toBe(90);
    expect(props.rotate).toBe(15);
    expect(props.scale).toBe(2);
  });

  it('folds a moved group into its children so nothing jumps', () => {
    const a = spawn({ x: 100, y: 0, width: 100, height: 100 });
    const group = new GroupObjectsCommand([a.id]);
    group.execute();
    const g = runtime().getObject(group.groupId!)!;
    runtime().update(g, { x: (g.props.x ?? 0) + 50 });

    new UngroupObjectsCommand([group.groupId!]).execute();

    expect(runtime().getObject(a.id)!.props.x).toBe(150);
  });

  it('bakes the authored position of an animated child, not the frame on screen', () => {
    // It read `child.props` — the evaluated frame — while taking the group's
    // own transform from `baseProps` one line above. So ungrouping while an
    // animation had the child mid-flight baked in wherever it happened to be at
    // that instant, and the undo snapshot captured the same wrong source, so
    // undo put the frame back rather than the value the user authored.
    const a = spawn({ x: 100, y: 0, width: 100, height: 100 });
    const group = new GroupObjectsCommand([a.id]);
    group.execute();
    const g = runtime().getObject(group.groupId!)!;
    runtime().update(g, { x: (g.props.x ?? 0) + 50 });

    runtime().add({ obj: runtime().getObject(a.id)!, type: 'move', to: { x: 900 }, delay: 0, duration: 1000 });
    runtime().seekAll(500);
    expect(runtime().getObject(a.id)!.props.x).not.toBe(100);

    new UngroupObjectsCommand([group.groupId!]).execute();

    // The authored 100 plus the group's 50, whatever the animation was showing.
    expect(runtime().getObject(a.id)!.baseProps!.x).toBe(150);
  });

  it('carries an animation target out of the group with the object', () => {
    // Ungroup preserved the pose and lost the motion. A box at group-local x=0
    // with a move to x=400, in a group dragged 200 right, travels 200 to 600 on
    // screen; ungrouped, its baseline was rebased to 200 and its target was
    // left at 400, so the same move travelled 200 to 400 — half the distance,
    // ending somewhere the object had never been, and saved that way.
    const a = spawn({ x: 0, y: 0, width: 100, height: 100 });
    const group = new GroupObjectsCommand([a.id]);
    group.execute();
    const g = runtime().getObject(group.groupId!)!;
    runtime().update(g, { x: (g.props.x ?? 0) + 200 });
    runtime().add({ obj: runtime().getObject(a.id)!, type: 'move', to: { x: 400 }, delay: 0, duration: 1000 });

    new UngroupObjectsCommand([group.groupId!]).execute();

    const moved = runtime().getAllAnimations().find(x => x.objId === a.id)!;
    expect(moved.to.x).toBe(600);
    expect(runtime().getObject(a.id)!.baseProps!.x).toBe(200);
  });

  it('carries a waypoint path out with it', () => {
    const a = spawn({ x: 0, y: 0, width: 100, height: 100 });
    const group = new GroupObjectsCommand([a.id]);
    group.execute();
    const g = runtime().getObject(group.groupId!)!;
    runtime().update(g, { x: (g.props.x ?? 0) + 200 });
    runtime().add({
      obj: runtime().getObject(a.id)!, type: 'move', to: {}, delay: 0, duration: 1000,
      waypoints: [{ x: 0, y: 0 }, { x: 50, y: 25 }],
    });

    new UngroupObjectsCommand([group.groupId!]).execute();

    const moved = runtime().getAllAnimations().find(x => x.objId === a.id)!;
    expect(moved.waypoints).toEqual([{ x: 200, y: 0 }, { x: 250, y: 25 }]);
  });

  it('leaves an animation alone when the group never moved', () => {
    // The common case: a group made and dissolved without being touched must
    // leave every animation byte-identical.
    const a = spawn({ x: 10, y: 20, width: 100, height: 100 });
    const group = new GroupObjectsCommand([a.id]);
    group.execute();
    runtime().add({ obj: runtime().getObject(a.id)!, type: 'move', to: { x: 400 }, delay: 0, duration: 1000 });

    const before = runtime().getAllAnimations().find(x => x.objId === a.id)!;

    new UngroupObjectsCommand([group.groupId!]).execute();

    const after = runtime().getAllAnimations().find(x => x.objId === a.id)!;
    expect(after.to.x).toBe(400);
    expect(after.delay).toBe(before.delay);
    expect(after.duration).toBe(before.duration);
  });

  it('hands a nested group back to the group above it', () => {
    const a = spawn();
    const outer = new GroupObjectsCommand([a.id]);
    outer.execute();
    const wrapper = new GroupObjectsCommand([outer.groupId!]);
    wrapper.execute();

    new UngroupObjectsCommand([outer.groupId!]).execute();

    expect(runtime().getObject(a.id)!.props.groupId).toBe(wrapper.groupId);
  });

  it('restores the group and its own animations on undo', () => {
    const a = spawn();
    const group = new GroupObjectsCommand([a.id]);
    group.execute();
    const g = runtime().getObject(group.groupId!)!;
    runtime().add({ obj: g, type: 'move', to: { x: 10 }, delay: 0, duration: 100 });

    const cmd = new UngroupObjectsCommand([group.groupId!]);
    cmd.execute();
    expect(runtime().getObjectAnimations(group.groupId!)).toHaveLength(0);

    cmd.undo();

    expect(runtime().getObject(group.groupId!)).toBeDefined();
    expect(runtime().getObjectAnimations(group.groupId!)).toHaveLength(1);
    expect(runtime().getObject(a.id)!.props.groupId).toBe(group.groupId);
  });
});

describe('DeleteObjectCommand — subtrees', () => {
  beforeEach(() => { initRuntime(); });

  const runtime = () => useRuntimeStore.getState().runtime!;

  it('restores a whole group, its children and their animations', () => {
    const a = spawn({ x: 11 });
    const b = spawn({ x: 22 });
    const group = new GroupObjectsCommand([a.id, b.id]);
    group.execute();
    runtime().add({ obj: runtime().getObject(a.id)!, type: 'move', to: { x: 99 }, delay: 0, duration: 100 });

    const cmd = new DeleteObjectCommand(group.groupId!);
    cmd.execute();
    expect(runtime().getAllObjects()).toHaveLength(0);

    cmd.undo();

    expect(runtime().getObject(group.groupId!)).toBeDefined();
    expect(runtime().getObject(a.id)!.props.x).toBe(11);
    expect(runtime().getObject(b.id)!.props.groupId).toBe(group.groupId);
    expect(runtime().getObjectAnimations(a.id)).toHaveLength(1);
  });
});

describe('PasteObjectsCommand — groups', () => {
  beforeEach(() => { initRuntime(); });

  const runtime = () => useRuntimeStore.getState().runtime!;

  it('repoints a copied member at the copy of its group', () => {
    const a = spawn();
    const group = new GroupObjectsCommand([a.id]);
    group.execute();

    const source = runtime().getAllObjects();
    const clipboard = source.map(obj => ({
      sourceId: obj.id,
      type: obj.type,
      props: { ...obj.props },
      animations: [],
    }));
    new PasteObjectsCommand(clipboard).execute();

    const pasted = runtime().getAllObjects().filter(o => !source.some(s => s.id === o.id));
    const pastedGroup = pasted.find(o => o.type === 'group')!;
    const pastedMember = pasted.find(o => o.type === 'box')!;

    expect(pastedGroup.id).not.toBe(group.groupId);
    expect(pastedMember.props.groupId).toBe(pastedGroup.id);
  });

  /** Where a member lands on the canvas, through the same matrix Konva composes. */
  const renderedPosition = (memberId: string) => {
    const objects = runtime().getAllObjects();
    const member = objects.find(o => o.id === memberId)!;
    const group = objects.find(o => o.id === member.props.groupId)!;
    return applyMatrix(
      composeGroupMatrix(group.props),
      { x: member.props.x ?? 0, y: member.props.y ?? 0 },
    );
  };

  /** Copies every object in the scene, as the editor does for a group selection. */
  const copyAll = () => runtime().getAllObjects().map(obj => ({
    sourceId: obj.id,
    type: obj.type,
    props: { ...obj.props },
    animations: [],
  }));

  it('lands a pasted group one offset from the original, not two', () => {
    const a = spawn({ x: 100, y: 100 });
    const b = spawn({ x: 300, y: 200 });
    new GroupObjectsCommand([a.id, b.id]).execute();

    const before = renderedPosition(a.id);
    const source = runtime().getAllObjects();
    new PasteObjectsCommand(copyAll()).execute();

    const pastedMember = runtime().getAllObjects()
      .find(o => o.type === 'box' && !source.some(s => s.id === o.id))!;
    const after = renderedPosition(pastedMember.id);

    // The group's own displacement and its members' must not compound.
    expect(after.x - before.x).toBe(20);
    expect(after.y - before.y).toBe(20);
  });

  it('keeps a pasted group scene-aligned, so its members still hold scene coordinates', () => {
    const a = spawn({ x: 100, y: 100 });
    new GroupObjectsCommand([a.id]).execute();

    const source = runtime().getAllObjects();
    new PasteObjectsCommand(copyAll()).execute();

    const pastedGroup = runtime().getAllObjects()
      .find(o => o.type === 'group' && !source.some(s => s.id === o.id))!;
    expect(isIdentityGroupTransform(pastedGroup.props)).toBe(true);
  });

  it('preserves the transform of a group that had been moved before it was copied', () => {
    const a = spawn({ x: 100, y: 100 });
    const group = new GroupObjectsCommand([a.id]);
    group.execute();
    // A moved group carries its displacement as the gap between x and its pivot.
    new MoveObjectsCommand([{ objectId: group.groupId!, ops: moveOps(140, 90) }]).execute();

    const before = renderedPosition(a.id);
    const source = runtime().getAllObjects();
    new PasteObjectsCommand(copyAll()).execute();

    const pastedMember = runtime().getAllObjects()
      .find(o => o.type === 'box' && !source.some(s => s.id === o.id))!;
    const after = renderedPosition(pastedMember.id);

    expect(after.x - before.x).toBe(20);
    expect(after.y - before.y).toBe(20);
  });

  it('selects the pasted group alone, never a group together with its own members', () => {
    const a = spawn();
    const b = spawn();
    new GroupObjectsCommand([a.id, b.id]).execute();

    const source = runtime().getAllObjects();
    const cmd = new PasteObjectsCommand(copyAll());
    cmd.execute();

    const pastedGroup = runtime().getAllObjects()
      .find(o => o.type === 'group' && !source.some(s => s.id === o.id))!;
    // Selecting both would attach the transformer to a node and its parent,
    // and Konva would apply the gesture to the member twice.
    expect(useEditorStore.getState().selectedIds).toEqual([pastedGroup.id]);

    cmd.undo();
    cmd.execute();
    expect(useEditorStore.getState().selectedIds).toEqual([pastedGroup.id]);
  });

  it('selects every pasted object when none of them are grouped', () => {
    const a = spawn();
    const b = spawn();

    const source = runtime().getAllObjects();
    new PasteObjectsCommand(copyAll()).execute();

    const pasted = runtime().getAllObjects().filter(o => !source.some(s => s.id === o.id));
    expect(pasted).toHaveLength(2);
    expect(useEditorStore.getState().selectedIds).toEqual(pasted.map(o => o.id));
    void a; void b;
  });

  it('pastes a member loose when its group was not copied', () => {
    const a = spawn();
    new GroupObjectsCommand([a.id]).execute();

    const member = runtime().getObject(a.id)!;
    new PasteObjectsCommand([{
      sourceId: member.id,
      type: member.type,
      props: { ...member.props },
      animations: [],
    }]).execute();

    const pasted = runtime().getAllObjects().find(o => o.type === 'box' && o.id !== a.id)!;
    expect(pasted.props.groupId).toBeUndefined();
  });
});

describe('UpdateMultiplePropertiesCommand — one gesture, one entry', () => {
    it('keeps two different sliders over the same selection apart', () => {
        // Keyed on the object ids alone, an opacity drag and then a rotation
        // drag over the same multi-selection produced the same key and merged
        // into a single entry that then reverted both.
        const opacity = new UpdateMultiplePropertiesCommand([
            { objectId: 'a', prevProps: { opacity: 1 }, newProps: { opacity: 0.5 } },
        ]);
        const rotate = new UpdateMultiplePropertiesCommand([
            { objectId: 'a', prevProps: { rotate: 0 }, newProps: { rotate: 45 } },
        ]);

        expect(opacity.coalesceKey).not.toBe(rotate.coalesceKey);
    });

    it('still collapses one slider dragged across its range', () => {
        const first = new UpdateMultiplePropertiesCommand([
            { objectId: 'a', prevProps: { opacity: 1 }, newProps: { opacity: 0.8 } },
        ]);
        const second = new UpdateMultiplePropertiesCommand([
            { objectId: 'a', prevProps: { opacity: 0.8 }, newProps: { opacity: 0.5 } },
        ]);

        expect(first.coalesceKey).toBe(second.coalesceKey);
    });

    it('carries the whole gesture into the merged entry', () => {
        // Only `prevProps` was merged, so redoing the collapsed entry applied
        // the newer half alone and left everything touched earlier at its
        // starting value.
        const older = new UpdateMultiplePropertiesCommand([
            { objectId: 'a', prevProps: { x: 0, y: 0 }, newProps: { x: 10, y: 20 } },
        ]);
        const newer = new UpdateMultiplePropertiesCommand([
            { objectId: 'a', prevProps: { x: 10 }, newProps: { x: 30 } },
        ]);

        expect(newer.mergeWith(older)).toBe(true);
        expect(newer.updates[0].newProps).toEqual({ x: 30, y: 20 });
        expect(newer.updates[0].prevProps).toEqual({ x: 0, y: 0 });
    });
});

describe('DeleteObjectCommand — the animation panel after an undo', () => {
    it('puts each animation back in the slot it held', () => {
        // The slot is a position in one list the whole scene shares, so
        // restoring per object put every animation on the end — and a delete
        // followed by an undo reordered the panel, though nothing about the
        // animations had changed.
        const rt = initRuntime();
        const first = spawn({ x: 0 });
        const doomed = spawn({ x: 100 });
        const last = spawn({ x: 200 });

        rt.add({ obj: first, type: 'move', to: { x: 5 }, delay: 0, duration: 100 });
        rt.add({ obj: doomed, type: 'move', to: { x: 105 }, delay: 0, duration: 100 });
        rt.add({ obj: last, type: 'move', to: { x: 205 }, delay: 0, duration: 100 });

        const before = rt.getAllAnimations().map(anim => anim.objId);

        const cmd = new DeleteObjectCommand(doomed.id);
        cmd.execute();
        cmd.undo();

        expect(rt.getAllAnimations().map(anim => anim.objId)).toEqual(before);
    });
});

describe('editorStore — an action reaches the stack before the next one runs', () => {
    it('steps twice for two restacks in a row', () => {
        // These actions used to reach the history stack a microtask later,
        // through a dynamic import. Two presses of the shortcut before the
        // chunk resolved both read the order neither had changed yet, so they
        // pushed two identical commands and the object moved one step.
        initRuntime();
        const a = spawn({ x: 0 });
        const b = spawn({ x: 100 });
        const c = spawn({ x: 200 });
        const order = () => useRuntimeStore.getState().runtime!.getAllObjects().map(o => o.id);

        expect(order()).toEqual([a.id, b.id, c.id]);
        useEditorStore.getState().selectObject(a.id, false);

        useEditorStore.getState().reorderSelected('forward');
        useEditorStore.getState().reorderSelected('forward');

        expect(order()).toEqual([b.id, c.id, a.id]);
    });

    it('deletes synchronously, so the selection is settled on return', () => {
        initRuntime();
        const doomed = spawn({ x: 0 });
        useEditorStore.getState().selectObject(doomed.id, false);

        useEditorStore.getState().deleteObjects([doomed.id]);

        expect(useRuntimeStore.getState().runtime!.getObject(doomed.id)).toBeUndefined();
        expect(useEditorStore.getState().selectedIds).toEqual([]);
    });
});

describe('a property edit republishes the animations it re-derived', () => {
    it('leaves no stale animation in the store after an authored change', () => {
        // `runtime.update` on the authored path calls
        // `recalculateDerivedAnimations`, which replaces entries in the list
        // with new animation objects carrying a new `from`. Republishing the
        // objects alone left the store holding the pre-edit ones — so typing a
        // new X moved the object and left the motion path drawn from where it
        // used to be.
        const rt = initRuntime();
        const obj = spawn({ x: 0 });
        rt.add({ obj, type: 'move', to: { x: 300 }, delay: 0, duration: 1000 });
        useRuntimeStore.getState().refreshAnimations();

        new UpdatePropertyCommand(obj.id, { x: 0 }, { x: 120 }).execute();

        const published = useRuntimeStore.getState().animations;
        expect(published).toEqual(rt.getAllAnimations());
        expect(published[0].from?.x).toBe(120);
    });

    it('republishes them on undo as well', () => {
        const rt = initRuntime();
        const obj = spawn({ x: 0 });
        rt.add({ obj, type: 'move', to: { x: 300 }, delay: 0, duration: 1000 });

        const cmd = new UpdatePropertyCommand(obj.id, { x: 0 }, { x: 120 });
        cmd.execute();
        cmd.undo();

        expect(useRuntimeStore.getState().animations).toEqual(rt.getAllAnimations());
        expect(useRuntimeStore.getState().animations[0].from?.x).toBe(0);
    });
});

describe('UpdatePropertyCommand — an edit against the document, not the frame', () => {
    it('lets evaluation decide the frame after an edit to an animated property', () => {
        // `update` writes props and baseProps together, which is right only
        // while nothing is animating the object. On an animated one it put the
        // typed value straight on screen — 42 here — so the canvas contradicted
        // the evaluated frame until the next seek. Written as a baseline
        // instead, the animation's derived start rebuilds from it and the
        // frame at the halfway point is halfway from 42 to 300.
        const rt = initRuntime();
        const obj = spawn({ x: 0 });
        rt.add({ obj, type: 'move', from: { x: 0 }, to: { x: 300 }, delay: 0, duration: 1000 });
        // The playhead is what an edit lands at, so the two clocks are set
        // together here the way the editor keeps them.
        useTimelineStore.getState().setCurrentTime(500);
        rt.seekAll(500);
        expect(rt.getObject(obj.id)!.props.x).toBeCloseTo(150, 6);

        new UpdatePropertyCommand(obj.id, { x: 0 }, { x: 42 }).execute();

        expect(rt.getObject(obj.id)!.baseProps!.x).toBe(42);
        expect(rt.getObject(obj.id)!.props.x).toBeCloseTo(171, 6);
    });

    it('still writes the frame for an object nothing animates', () => {
        // Evaluation only visits objects that own an animation, so for the rest
        // the document is the frame and has to be written here.
        const rt = initRuntime();
        const obj = spawn({ x: 0 });

        new UpdatePropertyCommand(obj.id, { x: 0 }, { x: 42 }).execute();

        expect(rt.getObject(obj.id)!.props.x).toBe(42);
        expect(rt.getObject(obj.id)!.baseProps!.x).toBe(42);
    });

    it('reverses both halves on undo', () => {
        const rt = initRuntime();
        const obj = spawn({ x: 0 });

        const cmd = new UpdatePropertyCommand(obj.id, { x: 0 }, { x: 42 });
        cmd.execute();
        cmd.undo();

        expect(rt.getObject(obj.id)!.props.x).toBe(0);
        expect(rt.getObject(obj.id)!.baseProps!.x).toBe(0);
    });
});

describe('UpdatePropertyCommand — the moment an edit lands at', () => {
    it('re-evaluates at the playhead, not at the engine clock', () => {
        // The two agree during playback and part company once it ends: the
        // engine stops advancing as soon as nothing depends on time any more,
        // while the playhead carries on. An edit belongs where the user is
        // looking, and the panel's edits used to land wherever the engine had
        // stopped.
        const rt = initRuntime();
        const obj = spawn({ x: 0 });
        rt.add({ obj, type: 'move', from: { x: 0 }, to: { x: 400 }, delay: 0, duration: 1000 });

        // The engine's clock is left at 0; the user is looking at 1000.
        useTimelineStore.getState().setCurrentTime(1000);

        new UpdatePropertyCommand(obj.id, { opacity: 1 }, { opacity: 0.5 }).execute();

        // The frame is the one at 1000ms — the end of the move — not the one
        // the engine's own clock would have given.
        expect(rt.getObject(obj.id)!.props.x).toBeCloseTo(400, 6);
    });
});

describe('history — an edit belongs to the scene it was made in', () => {
    it('undoes in the scene the object was added to, not the one being viewed', () => {
        // The runtime resolves an unqualified lookup against whatever scene is
        // active, and the history stack is document-wide. Undone from another
        // scene, `AddObjectCommand.undo` found nothing, skipped its whole body,
        // and the undo was consumed having done nothing — after which redo
        // added the object to the scene the user had switched to, leaving one
        // object in two scenes.
        const rt = initRuntime();
        const sceneOne = rt.getActiveSceneId();
        const cmd = new AddObjectCommand('box', { x: 0, y: 0, width: 10, height: 10 });
        useHistoryStore.getState().executeCommand(cmd);
        const created = cmd.getCreatedId()!;

        const sceneTwo = rt.addScene({ name: 'Scene 2' }).id;
        useRuntimeStore.getState().setActiveScene(sceneTwo);
        expect(rt.getAllObjects()).toHaveLength(0);

        useHistoryStore.getState().undo();

        // The editor followed the edit back to where it was made, and the
        // object is gone from there.
        expect(rt.getActiveSceneId()).toBe(sceneOne);
        expect(rt.getObject(created)).toBeUndefined();
    });

    it('redoes into the scene it came from, not the one being viewed', () => {
        const rt = initRuntime();
        const sceneOne = rt.getActiveSceneId();
        const cmd = new AddObjectCommand('box', { x: 0, y: 0, width: 10, height: 10 });
        useHistoryStore.getState().executeCommand(cmd);
        const created = cmd.getCreatedId()!;

        const sceneTwo = rt.addScene({ name: 'Scene 2' }).id;
        useHistoryStore.getState().undo();
        useRuntimeStore.getState().setActiveScene(sceneTwo);

        useHistoryStore.getState().redo();

        expect(rt.getActiveSceneId()).toBe(sceneOne);
        expect(rt.getObject(created)).toBeDefined();

        // And exactly once, in one scene.
        useRuntimeStore.getState().setActiveScene(sceneTwo);
        expect(rt.getAllObjects()).toHaveLength(0);
    });
});

describe('the scene backend, driven end to end', () => {
    const scenes = () => useRuntimeStore.getState().runtime!.getScenes();
    const activeId = () => useRuntimeStore.getState().runtime!.getActiveSceneId();

    it('adds a scene without moving the user off the one they were editing', () => {
        // `Runtime.addScene` states this and a test pins it. Execute, undo and
        // redo therefore all leave the active scene alone, which is what makes
        // them symmetric — a switch on one side only is what an earlier attempt
        // at this got wrong.
        const rt = initRuntime();
        const first = activeId();

        const created = useRuntimeStore.getState().addScene({ name: 'Scene 2' });

        expect(created).toBeTruthy();
        expect(scenes()).toHaveLength(2);
        expect(activeId()).toBe(first);

        useHistoryStore.getState().undo();

        expect(scenes()).toHaveLength(1);
        expect(activeId()).toBe(first);
        expect(rt.getScenes()[0].id).toBe(first);
    });

    it('deletes a scene with everything in it, and brings it all back', () => {
        initRuntime();
        const created = useRuntimeStore.getState().addScene({ name: 'Scene 2' })!;
        useRuntimeStore.getState().setActiveScene(created);
        const inSecond = spawn({ x: 42 });

        useRuntimeStore.getState().deleteScene(created);

        expect(scenes()).toHaveLength(1);

        useHistoryStore.getState().undo();

        expect(scenes()).toHaveLength(2);
        useRuntimeStore.getState().setActiveScene(created);
        expect(useRuntimeStore.getState().runtime!.getObject(inSecond.id)!.props.x).toBe(42);
    });

    it('refuses to delete the last scene rather than clearing the redo stack', () => {
        // A command that runs and does nothing still lands on the stack, and
        // pushing clears the redo stack with it.
        initRuntime();
        const only = activeId();
        useRuntimeStore.getState().addScene({ name: 'Scene 2' });
        useHistoryStore.getState().undo();
        expect(useHistoryStore.getState().future).toHaveLength(1);

        useRuntimeStore.getState().deleteScene(only);

        expect(scenes()).toHaveLength(1);
        expect(useHistoryStore.getState().future).toHaveLength(1);
    });

    it('renames a scene and puts the old name back', () => {
        const rt = initRuntime();
        const id = activeId();

        useRuntimeStore.getState().updateScene(id, { name: 'Titles' }, { coalesce: false });
        expect(rt.getScene(id)!.name).toBe('Titles');

        useHistoryStore.getState().undo();
        expect(rt.getScene(id)!.name).toBe('Scene 1');
    });

    it('keeps the objects of each scene to itself across a switch', () => {
        const rt = initRuntime();
        const first = activeId();
        const inFirst = spawn({ x: 1 });

        const second = useRuntimeStore.getState().addScene({ name: 'Scene 2' })!;
        useRuntimeStore.getState().setActiveScene(second);
        const inSecond = spawn({ x: 2 });

        expect(rt.getAllObjects().map(o => o.id)).toEqual([inSecond.id]);
        useRuntimeStore.getState().setActiveScene(first);
        expect(rt.getAllObjects().map(o => o.id)).toEqual([inFirst.id]);
        useRuntimeStore.getState().setActiveScene(second);
        expect(rt.getAllObjects().map(o => o.id)).toEqual([inSecond.id]);
    });
});

describe('reordering and duplicating a scene', () => {
    const names = () => useRuntimeStore.getState().runtime!.getScenes().map(s => s.name);

    it('moves a scene and puts it back on undo', () => {
        initRuntime();
        useRuntimeStore.getState().addScene({ name: 'Second' });
        const third = useRuntimeStore.getState().addScene({ name: 'Third' })!;

        useRuntimeStore.getState().moveScene(third, 0);
        expect(names()).toEqual(['Third', 'Scene 1', 'Second']);

        useHistoryStore.getState().undo();
        expect(names()).toEqual(['Scene 1', 'Second', 'Third']);
    });

    it('refuses a move that changes nothing rather than clearing the redo stack', () => {
        initRuntime();
        const second = useRuntimeStore.getState().addScene({ name: 'Second' })!;
        useHistoryStore.getState().undo();
        expect(useHistoryStore.getState().future).toHaveLength(1);

        useRuntimeStore.getState().moveScene(second, 0);

        expect(useHistoryStore.getState().future).toHaveLength(1);
    });

    it('duplicates a scene beside the original, and removes it on undo', () => {
        const rt = initRuntime();
        const original = rt.getActiveSceneId();
        const box = spawn({ x: 9 });

        const copy = useRuntimeStore.getState().duplicateScene(original)!;

        expect(rt.getScenes()).toHaveLength(2);
        // Leaves the user where they were, on the same terms as adding one.
        expect(rt.getActiveSceneId()).toBe(original);

        useRuntimeStore.getState().setActiveScene(copy);
        expect(rt.getAllObjects()[0].id).not.toBe(box.id);
        expect(rt.getAllObjects()[0].props.x).toBe(9);

        useRuntimeStore.getState().setActiveScene(original);
        useHistoryStore.getState().undo();

        expect(rt.getScenes()).toHaveLength(1);
        expect(rt.getActiveSceneId()).toBe(original);
        expect(rt.getObject(box.id)).toBeDefined();
    });

    it('restores the same copy on redo rather than minting a second', () => {
        const rt = initRuntime();
        const original = rt.getActiveSceneId();
        spawn({ x: 9 });

        const copy = useRuntimeStore.getState().duplicateScene(original)!;
        useHistoryStore.getState().undo();
        useHistoryStore.getState().redo();

        expect(rt.getScenes()).toHaveLength(2);
        expect(rt.getScenes().map(s => s.id)).toContain(copy);
    });
});

describe('leaving a scene drops what belonged to it', () => {
    it('clears a selection naming objects the deleted scene held', () => {
        // `removeScene` moves off a scene it has just deleted, and the
        // selection and the shape editor are scoped to a scene — left alone
        // they went on naming objects that exist in no scene at all, and the
        // property panel and transformer then described ghosts.
        const rt = initRuntime();
        const doomed = useRuntimeStore.getState().addScene({ name: 'Scene 2' })!;
        useRuntimeStore.getState().setActiveScene(doomed);
        const inDoomed = spawn({ x: 1 });
        useEditorStore.getState().selectObject(inDoomed.id, false);
        expect(useEditorStore.getState().selectedIds).toEqual([inDoomed.id]);

        useRuntimeStore.getState().deleteScene(doomed);

        expect(rt.getObject(inDoomed.id)).toBeUndefined();
        expect(useEditorStore.getState().selectedIds).toEqual([]);
    });
});

describe('retiming a scene', () => {
    beforeEach(() => { useHistoryStore.getState().clearHistory(); });

    const rtOf = () => useRuntimeStore.getState().runtime!;
    const activeScene = () => rtOf().getActiveSceneId();
    const durationOf = () => rtOf().getScene(activeScene())!.duration;
    const timingOf = (id: string) => {
        const anim = rtOf().getAllAnimations().find(a => a.id === id)!;
        return { delay: anim.delay, duration: anim.duration };
    };

    /** An animation running from `delay` to 5000, past any duration set below. */
    const spawnOverrun = (delay = 0) => {
        const obj = spawn();
        return rtOf().add({ obj, type: 'move', to: { x: 100 }, delay, duration: 5000 - delay });
    };

    const retime = (duration: number) =>
        useRuntimeStore.getState().updateScene(activeScene(), { duration }, { coalesce: false });

    it('trims the animations a shortening leaves hanging past the end', () => {
        // What the project settings window did on its own. It was the only
        // caller that did, so the same edit from anywhere else left animations
        // running past a scene that had already ended.
        initRuntime();
        const overrun = spawnOverrun();

        retime(1000);

        expect(durationOf()).toBe(1000);
        expect(timingOf(overrun.id).duration).toBe(1000);
    });

    it('puts the timings back when the shortening is undone', () => {
        // The trim had no history entry on either path, so undoing a shortening
        // restored the duration and left every trimmed animation trimmed. The
        // numbers were simply gone.
        initRuntime();
        const overrun = spawnOverrun();
        const past = spawnOverrun(2000);

        retime(1000);
        useHistoryStore.getState().undo();

        expect(durationOf()).toBe(10000);
        expect(timingOf(overrun.id)).toEqual({ delay: 0, duration: 5000 });
        expect(timingOf(past.id)).toEqual({ delay: 2000, duration: 3000 });
    });

    it('undoes the duration and the trim as one entry', () => {
        initRuntime();
        const overrun = spawnOverrun();

        retime(1000);

        expect(useHistoryStore.getState().past).toHaveLength(1);
        useHistoryStore.getState().undo();
        expect(durationOf()).toBe(10000);
        expect(timingOf(overrun.id).duration).toBe(5000);
    });

    it('trims again on redo', () => {
        initRuntime();
        const overrun = spawnOverrun();

        retime(1000);
        useHistoryStore.getState().undo();
        useHistoryStore.getState().redo();

        expect(durationOf()).toBe(1000);
        expect(timingOf(overrun.id).duration).toBe(1000);
    });

    it('keeps a growing scene as one coalescing update', () => {
        // A batch carries no coalesce key, so wrapping an update that has
        // nothing to trim would cost a gesture its merging — one history entry
        // per pointer move — to buy a trim that does nothing.
        const grow = sceneUpdateCommand('scene-1', { duration: 1000 }, { duration: 2000 });
        const shrink = sceneUpdateCommand('scene-1', { duration: 2000 }, { duration: 1000 });

        expect(grow.coalesceKey).toBeDefined();
        expect(shrink.coalesceKey).toBeUndefined();
    });

    it('leaves the animations alone when the scene grows', () => {
        // Everything that fit inside the shorter scene fits inside the longer
        // one, so there is nothing to trim and no reason to spend an entry.
        initRuntime();
        const inside = rtOf().add({ obj: spawn(), type: 'move', to: { x: 1 }, delay: 0, duration: 1000 });
        const before = rtOf().getAllAnimations().find(a => a.id === inside.id);

        retime(19000);

        expect(durationOf()).toBe(19000);
        expect(rtOf().getAllAnimations().find(a => a.id === inside.id)).toBe(before);
    });

    it('spends no history entry on a save that changed nothing', () => {
        // The settings window sends its whole form on Save, so pressing it
        // without touching anything arrives as a patch of what the scene
        // already is — and an entry pushed for it clears the redo stack.
        const rt = initRuntime();
        const id = activeScene();
        useRuntimeStore.getState().updateScene(id, { name: 'Titles' }, { coalesce: false });
        useHistoryStore.getState().undo();
        expect(useHistoryStore.getState().future).toHaveLength(1);

        useRuntimeStore.getState().updateScene(
            id,
            { duration: rt.getScene(id)!.duration, name: rt.getScene(id)!.name },
            { coalesce: false },
        );

        expect(useHistoryStore.getState().future).toHaveLength(1);
        expect(useHistoryStore.getState().past).toHaveLength(0);
    });

    it('retimes a scene the user is not standing in', () => {
        const rt = initRuntime();
        const first = activeScene();
        const overrun = spawnOverrun();
        const second = useRuntimeStore.getState().addScene({ name: 'Scene 2' })!;
        useRuntimeStore.getState().setActiveScene(second);

        useRuntimeStore.getState().updateScene(first, { duration: 1000 }, { coalesce: false });

        expect(rt.getScene(first)!.duration).toBe(1000);
        useRuntimeStore.getState().setActiveScene(first);
        expect(timingOf(overrun.id).duration).toBe(1000);
    });
});
