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
import { AddObjectCommand } from './AddObjectCommand';
import { AddSceneCommand, DeleteSceneCommand, UpdateSceneCommand } from './SceneCommands';

/**
 * The scene commands, held to the same standard as every other command: what
 * undo restores must be the state that existed before the command ran, not an
 * approximation of it.
 *
 * A scene is a heavier thing to reverse than an object — it carries contents, a
 * position in the order, and possibly the user's place in the document — so the
 * round trip is asserted on all three.
 */
function initRuntime() {
  useRuntimeStore.getState().initRuntime('youtube_video');
  return useRuntimeStore.getState().runtime!;
}

describe('AddSceneCommand', () => {
  beforeEach(() => { initRuntime(); });

  it('adds a scene without moving the user off the one they were editing', () => {
    const runtime = useRuntimeStore.getState().runtime!;
    const before = runtime.getActiveSceneId();

    new AddSceneCommand({ name: 'Second' }).execute();

    expect(runtime.getScenes().map(s => s.name)).toEqual(['Scene 1', 'Second']);
    expect(runtime.getActiveSceneId()).toBe(before);
  });

  it('removes it again on undo', () => {
    const runtime = useRuntimeStore.getState().runtime!;
    const cmd = new AddSceneCommand({ name: 'Second' });

    cmd.execute();
    cmd.undo();

    expect(runtime.getScenes()).toHaveLength(1);
  });

  it('keeps the same identifier across undo and redo', () => {
    // Anything still naming the scene — a later command, a selection — would
    // otherwise be left pointing at a scene that no longer exists.
    const runtime = useRuntimeStore.getState().runtime!;
    const cmd = new AddSceneCommand({ name: 'Second' });

    cmd.execute();
    const id = cmd.getCreatedId()!;
    cmd.undo();
    cmd.execute();

    expect(runtime.getScenes()[1].id).toBe(id);
  });

  it('mirrors the new scene into the store', () => {
    new AddSceneCommand({ name: 'Second' }).execute();
    expect(useRuntimeStore.getState().scenes.map(s => s.name)).toEqual(['Scene 1', 'Second']);
  });
});

describe('DeleteSceneCommand', () => {
  beforeEach(() => { initRuntime(); });

  it('restores the scene, its contents and its place in the order', () => {
    const runtime = useRuntimeStore.getState().runtime!;
    const second = new AddSceneCommand({ name: 'Second' });
    second.execute();
    new AddSceneCommand({ name: 'Third' }).execute();

    const secondId = second.getCreatedId()!;
    useRuntimeStore.getState().setActiveScene(secondId);
    const add = new AddObjectCommand('box', { x: 33, y: 0 });
    add.execute();
    const objectId = add.getCreatedId()!;

    const cmd = new DeleteSceneCommand(secondId);
    cmd.execute();
    expect(runtime.getScenes().map(s => s.name)).toEqual(['Scene 1', 'Third']);

    cmd.undo();
    expect(runtime.getScenes().map(s => s.name)).toEqual(['Scene 1', 'Second', 'Third']);

    useRuntimeStore.getState().setActiveScene(secondId);
    expect(runtime.getObject(objectId)?.props.x).toBe(33);
  });

  it('returns the user to the scene they were on', () => {
    const runtime = useRuntimeStore.getState().runtime!;
    const second = new AddSceneCommand({ name: 'Second' });
    second.execute();
    const secondId = second.getCreatedId()!;
    useRuntimeStore.getState().setActiveScene(secondId);

    const cmd = new DeleteSceneCommand(secondId);
    cmd.execute();
    expect(runtime.getActiveSceneId()).not.toBe(secondId);

    cmd.undo();
    expect(runtime.getActiveSceneId()).toBe(secondId);
  });

  it('does nothing when asked to remove the only scene', () => {
    const runtime = useRuntimeStore.getState().runtime!;
    const only = runtime.getActiveSceneId();

    const cmd = new DeleteSceneCommand(only);
    cmd.execute();
    expect(runtime.getScenes()).toHaveLength(1);

    // And its undo must not conjure a duplicate of a scene that never left.
    cmd.undo();
    expect(runtime.getScenes()).toHaveLength(1);
    expect(runtime.getActiveSceneId()).toBe(only);
  });
});

describe('UpdateSceneCommand', () => {
  beforeEach(() => { initRuntime(); });

  it('applies and reverses a rename', () => {
    const runtime = useRuntimeStore.getState().runtime!;
    const id = runtime.getActiveSceneId();

    const cmd = new UpdateSceneCommand(id, { name: 'Scene 1' }, { name: 'Intro' }, { coalesce: false });
    cmd.execute();
    expect(runtime.getScene(id)!.name).toBe('Intro');

    cmd.undo();
    expect(runtime.getScene(id)!.name).toBe('Scene 1');
  });

  it('collapses a drag into one step that undoes to where it began', () => {
    // A drag arrives as a command per pointer move; undo has to return to the
    // position the gesture started from, not to its previous increment.
    const runtime = useRuntimeStore.getState().runtime!;
    const id = runtime.getActiveSceneId();
    const origin = { x: 0, y: 0 };

    const first = new UpdateSceneCommand(id, origin, { x: 10, y: 5 });
    first.execute();
    const second = new UpdateSceneCommand(id, origin, { x: 120, y: 60 });
    second.execute();

    expect(second.mergeWith(first)).toBe(true);
    expect(runtime.getScene(id)).toMatchObject({ x: 120, y: 60 });

    second.undo();
    expect(runtime.getScene(id)).toMatchObject({ x: 0, y: 0 });
  });

  it('refuses to merge across scenes', () => {
    const runtime = useRuntimeStore.getState().runtime!;
    const other = new AddSceneCommand({ name: 'Second' });
    other.execute();

    const a = new UpdateSceneCommand(runtime.getActiveSceneId(), { x: 0 }, { x: 10 });
    const b = new UpdateSceneCommand(other.getCreatedId()!, { x: 0 }, { x: 10 });

    expect(b.mergeWith(a)).toBe(false);
  });

  it('does not coalesce a discrete edit', () => {
    // A rename and a drag of the same scene are two decisions, and one undo
    // must not take back both.
    const id = useRuntimeStore.getState().runtime!.getActiveSceneId();
    const rename = new UpdateSceneCommand(id, { name: 'a' }, { name: 'b' }, { coalesce: false });

    expect(rename.coalesceKey).toBeUndefined();
  });
});
