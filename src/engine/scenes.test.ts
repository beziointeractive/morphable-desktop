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
import Runtime from './Runtime';
import type { SceneObject } from './Types';

/**
 * Multiple scenes in one document.
 *
 * The property under test throughout is isolation: a scene owns its objects,
 * layers, paths and animations, and nothing done to one may reach another. That
 * matters most where the two share a namespace — object identifiers, which the
 * selection, the timeline and the command stack all use unqualified — and at the
 * document boundary, where every scene has to survive a round trip through a
 * file, not just the one that happened to be open.
 */
describe('scenes', () => {
  let rt: Runtime;

  beforeEach(() => {
    rt = new Runtime('youtube_video');
  });

  const spawnBox = (props: Record<string, unknown> = {}): SceneObject =>
    rt.spawn('box', { x: 0, y: 0, width: 100, height: 100, ...props });

  describe('the document always has a scene', () => {
    it('starts with exactly one, which is active', () => {
      expect(rt.getScenes()).toHaveLength(1);
      expect(rt.getActiveSceneId()).toBe(rt.getScenes()[0].id);
    });

    it('takes its canvas from the ratio it was constructed with', () => {
      expect(new Runtime('tiktok_video').getActiveScene().aspectRatio).toBe('tiktok_video');
    });

    it('refuses to remove the last scene', () => {
      const only = rt.getActiveSceneId();
      expect(rt.removeScene(only)).toBe(false);
      expect(rt.getScenes()).toHaveLength(1);
    });
  });

  describe('isolation', () => {
    it('keeps the objects of each scene to itself', () => {
      const first = spawnBox({ x: 10 });
      const second = rt.addScene({ name: 'Scene 2' });

      rt.setActiveScene(second.id);
      expect(rt.getAllObjects()).toHaveLength(0);

      const other = spawnBox({ x: 20 });
      expect(rt.getAllObjects().map(o => o.id)).toEqual([other.id]);

      rt.setActiveScene(rt.getScenes()[0].id);
      expect(rt.getAllObjects().map(o => o.id)).toEqual([first.id]);
    });

    it('keeps the animations of each scene to itself', () => {
      const obj = spawnBox();
      rt.add({ obj, to: { x: 100 }, delay: 0, duration: 100 });

      const second = rt.addScene({ name: 'Scene 2' });
      rt.setActiveScene(second.id);
      expect(rt.getAllAnimations()).toHaveLength(0);
    });

    it('gives objects identifiers unique across the whole document', () => {
      // Uniqueness has to span the document because selection, timeline tracks
      // and history all name objects by bare id.
      const ids = new Set<string>();
      for (let i = 0; i < 20; i++) ids.add(spawnBox().id);

      const second = rt.addScene({ name: 'Scene 2' });
      rt.setActiveScene(second.id);
      for (let i = 0; i < 20; i++) ids.add(spawnBox().id);

      expect(ids.size).toBe(40);
    });
  });

  describe('evaluation', () => {
    it('advances a scene the user is not looking at', () => {
      // The state of a scene at a time is a function of that scene and the time
      // alone; which scene is selected must not enter into it.
      const background = rt.addScene({ name: 'Scene 2' });
      rt.setActiveScene(background.id);
      const obj = spawnBox({ x: 0 });
      rt.add({ obj, to: { x: 200 }, delay: 0, duration: 1000 });

      rt.setActiveScene(rt.getScenes()[0].id);
      rt.seekAll(1000);

      rt.setActiveScene(background.id);
      expect(rt.getObject(obj.id)!.props.x).toBe(200);
    });
  });

  describe('serialisation', () => {
    it('round trips every scene, its contents and which one was active', () => {
      const first = spawnBox({ x: 5 });
      const second = rt.addScene({ name: 'Second', x: 400, y: 250, duration: 4000, aspectRatio: 'tiktok_video' });
      rt.setActiveScene(second.id);
      const secondObj = spawnBox({ x: 15 });
      rt.add({ obj: secondObj, to: { x: 60 }, delay: 0, duration: 100 });

      const state = JSON.parse(JSON.stringify(rt.getState()));
      const restored = new Runtime('youtube_video');
      restored.setState(state);

      expect(restored.getScenes().map(s => s.name)).toEqual(['Scene 1', 'Second']);
      expect(restored.getActiveSceneId()).toBe(second.id);

      const meta = restored.getScene(second.id)!;
      expect(meta).toMatchObject({ x: 400, y: 250, duration: 4000, aspectRatio: 'tiktok_video' });

      expect(restored.getAllObjects().map(o => o.id)).toEqual([secondObj.id]);
      expect(restored.getAllAnimations()).toHaveLength(1);

      restored.setActiveScene(restored.getScenes()[0].id);
      expect(restored.getAllObjects().map(o => o.id)).toEqual([first.id]);
    });

    it('falls back to the first scene when the saved active one is gone', () => {
      spawnBox();
      const state = rt.getState();
      state.activeSceneId = 'scene_that_never_existed';

      const restored = new Runtime('youtube_video');
      restored.setState(JSON.parse(JSON.stringify(state)));
      expect(restored.getActiveSceneId()).toBe(restored.getScenes()[0].id);
    });

    it('invents a scene rather than loading a document with none', () => {
      const restored = new Runtime('youtube_video');
      restored.setState({ scenes: [], activeSceneId: '' });
      // Every unqualified operation needs somewhere to apply, so a document
      // without a scene is not a state the runtime can hold.
      expect(restored.getScenes()).toHaveLength(1);
      expect(() => restored.spawn('box', { x: 0, y: 0 })).not.toThrow();
    });
  });

  describe('removal and restoration', () => {
    it('moves off a removed scene rather than leaving none active', () => {
      const second = rt.addScene({ name: 'Scene 2' });
      rt.setActiveScene(second.id);
      rt.removeScene(second.id);

      expect(rt.getActiveSceneId()).toBe(rt.getScenes()[0].id);
    });

    it('restores a removed scene with its contents and its place in the order', () => {
      const second = rt.addScene({ name: 'Second' });
      const third = rt.addScene({ name: 'Third' });
      rt.setActiveScene(second.id);
      const obj = spawnBox({ x: 42 });

      const snapshot = rt.serializeScene(second.id)!;
      const index = rt.getSceneIndex(second.id);
      rt.removeScene(second.id);
      expect(rt.getScenes().map(s => s.name)).toEqual(['Scene 1', 'Third']);

      rt.restoreScene(snapshot, index);
      expect(rt.getScenes().map(s => s.name)).toEqual(['Scene 1', 'Second', 'Third']);
      expect(rt.getSceneIndex(third.id)).toBe(2);

      rt.setActiveScene(second.id);
      expect(rt.getObject(obj.id)!.props.x).toBe(42);
    });
  });

  describe('ordering', () => {
    it('moves a scene to a new place in the order', () => {
      rt.addScene({ name: 'Second' });
      const third = rt.addScene({ name: 'Third' });

      expect(rt.moveScene(third.id, 0)).toBe(true);

      expect(rt.getScenes().map(s => s.name)).toEqual(['Third', 'Scene 1', 'Second']);
    });

    it('refuses an index outside the list rather than clamping', () => {
      // A strip that asks for one has miscounted, and landing the scene
      // somewhere else would hide that.
      const second = rt.addScene({ name: 'Second' });

      expect(rt.moveScene(second.id, 5)).toBe(false);
      expect(rt.moveScene(second.id, -1)).toBe(false);
      expect(rt.getScenes().map(s => s.name)).toEqual(['Scene 1', 'Second']);
    });

    it('refuses a move that changes nothing', () => {
      expect(rt.moveScene(rt.getActiveSceneId(), 0)).toBe(false);
    });
  });

  describe('duplication', () => {
    it('copies the contents beside the original', () => {
      const original = rt.getActiveSceneId();
      const box = spawnBox({ x: 42 });
      rt.add({ obj: box, to: { x: 90 }, delay: 0, duration: 100 });

      const copy = rt.duplicateScene(original)!;

      expect(rt.getSceneIndex(copy.id)).toBe(rt.getSceneIndex(original) + 1);
      rt.setActiveScene(copy.id);
      expect(rt.getAllObjects()).toHaveLength(1);
      expect(rt.getAllObjects()[0].props.x).toBe(42);
      expect(rt.getAllAnimations()).toHaveLength(1);
    });

    it('gives every copied object an identifier of its own', () => {
      // Two objects under one id in two scenes is the corruption the loader's
      // own repair exists to clean up, and selection, the timeline and the
      // command stack would all read them as one object.
      const original = rt.getActiveSceneId();
      const box = spawnBox({ x: 1 });

      const copy = rt.duplicateScene(original)!;
      rt.setActiveScene(copy.id);

      expect(rt.getAllObjects()[0].id).not.toBe(box.id);
    });

    it('takes the animations with it, pointed at the copies', () => {
      const original = rt.getActiveSceneId();
      const box = spawnBox({ x: 1 });
      rt.add({ obj: box, to: { x: 90 }, delay: 0, duration: 100 });

      const copy = rt.duplicateScene(original)!;
      rt.setActiveScene(copy.id);

      const copiedObject = rt.getAllObjects()[0];
      expect(rt.getAllAnimations()[0].objId).toBe(copiedObject.id);
    });

    it('keeps a group and its members together in the copy', () => {
      const original = rt.getActiveSceneId();
      const group = rt.spawn('group', { x: 0, y: 0 });
      const member = spawnBox({ x: 5 });
      rt.update(rt.getObject(member.id)!, { groupId: group.id });

      const copy = rt.duplicateScene(original)!;
      rt.setActiveScene(copy.id);

      const objects = rt.getAllObjects();
      const copiedGroup = objects.find(o => o.type === 'group')!;
      const copiedMember = objects.find(o => o.type === 'box')!;
      expect(copiedGroup.id).not.toBe(group.id);
      expect(copiedMember.props.groupId).toBe(copiedGroup.id);
    });

    it('leaves the original untouched', () => {
      const original = rt.getActiveSceneId();
      const box = spawnBox({ x: 7 });

      rt.duplicateScene(original);

      expect(rt.getActiveSceneId()).toBe(original);
      expect(rt.getAllObjects().map(o => o.id)).toEqual([box.id]);
    });

    it('answers with nothing for a scene that is not there', () => {
      expect(rt.duplicateScene('scene_absent')).toBeUndefined();
    });
  });

  describe('default names', () => {
    it('does not repeat a name after one is deleted', () => {
      // Counting gave the same name twice as soon as one had gone, so any list
      // showing scenes would show two identically labelled rows.
      const second = rt.addScene();
      rt.addScene();
      expect(rt.getScenes().map(s => s.name)).toEqual(['Scene 1', 'Scene 2', 'Scene 3']);

      rt.removeScene(second.id);
      rt.addScene();

      expect(rt.getScenes().map(s => s.name)).toEqual(['Scene 1', 'Scene 3', 'Scene 4']);
    });

    it('still honours a name the caller supplies', () => {
      expect(rt.addScene({ name: 'Titles' }).name).toBe('Titles');
    });
  });

  describe('restoring a scene that is already there', () => {
    it('refuses rather than listing it twice', () => {
      // A caller undoing a removal the runtime refused would otherwise put the
      // same id into the order a second time.
      const only = rt.getActiveSceneId();
      const snapshot = rt.serializeScene(only)!;

      expect(rt.restoreScene(snapshot, 0)).toBe(false);
      expect(rt.getScenes()).toHaveLength(1);
    });
  });

  describe('scene properties', () => {
    it('renames, moves and retimes without touching contents', () => {
      const obj = spawnBox({ x: 7 });
      const id = rt.getActiveSceneId();

      rt.updateScene(id, { name: 'Intro', x: 120, y: -40, duration: 2500 });

      expect(rt.getScene(id)).toMatchObject({ name: 'Intro', x: 120, y: -40, duration: 2500 });
      expect(rt.getObject(obj.id)!.props.x).toBe(7);
    });

    it('resizes the active scene through setAspectRatio', () => {
      rt.setAspectRatio('instagram_post');
      expect(rt.getActiveScene().aspectRatio).toBe('instagram_post');
    });
  });

  describe('trimming animations to a scene', () => {
    /** An animation ending at 5000, in whichever scene is active. */
    const spawnOverrun = (delay: number) => {
      const obj = spawnBox();
      return rt.add({ obj, type: 'move', to: { x: 100 }, delay, duration: 5000 - delay });
    };

    it('trims the scene it is given, not the one in front of the user', () => {
      // A scene list can retime a scene the user is not standing in, and the
      // trim used to write `this.animations` — the active scene's list — so it
      // reached past its own scene and left the named one untrimmed.
      const first = rt.getActiveSceneId();
      const overrun = spawnOverrun(0);
      const second = rt.addScene({ name: 'Scene 2' });
      rt.setActiveScene(second.id);
      const bystander = spawnOverrun(0);

      rt.clampAnimationsToDuration(1000, first);

      rt.setActiveScene(first);
      expect(rt.getAllAnimations().find(a => a.id === overrun.id)!.duration).toBe(1000);
      rt.setActiveScene(second.id);
      expect(rt.getAllAnimations().find(a => a.id === bystander.id)!.duration).toBe(5000);
    });

    it('trims the active scene when no scene is named', () => {
      const overrun = spawnOverrun(0);

      rt.clampAnimationsToDuration(1000);

      expect(rt.getAllAnimations().find(a => a.id === overrun.id)!.duration).toBe(1000);
    });

    it('answers with the animations it replaced, as they were', () => {
      const overrun = spawnOverrun(0);
      const past = spawnOverrun(2000);
      const inside = rt.add({ obj: spawnBox(), type: 'move', to: { x: 1 }, delay: 0, duration: 500 });

      const replaced = rt.clampAnimationsToDuration(1000);

      expect(replaced.map(a => a.id).sort()).toEqual([overrun.id, past.id].sort());
      expect(replaced.find(a => a.id === overrun.id)!.duration).toBe(5000);
      expect(replaced.map(a => a.id)).not.toContain(inside.id);
    });

    it('starts an animation that begins past the end, ended and empty', () => {
      const past = spawnOverrun(2000);

      rt.clampAnimationsToDuration(1000);

      const after = rt.getAllAnimations().find(a => a.id === past.id)!;
      expect(after).toMatchObject({ delay: 1000, duration: 0, done: true });
    });

    it('puts back what a trim replaced', () => {
      const overrun = spawnOverrun(0);
      const past = spawnOverrun(2000);

      const replaced = rt.clampAnimationsToDuration(1000);
      rt.restoreAnimationTimings(replaced);

      const timings = rt.getAllAnimations().map(a => [a.id, a.delay, a.duration]);
      expect(timings).toContainEqual([overrun.id, 0, 5000]);
      expect(timings).toContainEqual([past.id, 2000, 3000]);
    });

    it('puts them back by identity, not by position', () => {
      // Anything the user does between the trim and the undo may reorder the
      // list, and restoring by index would then rewrite the wrong animation.
      const overrun = spawnOverrun(0);
      const replaced = rt.clampAnimationsToDuration(1000);
      const later = rt.add({ obj: spawnBox(), type: 'move', to: { x: 1 }, delay: 0, duration: 100 });
      rt.remove(rt.getObject(rt.getAllAnimations()[0].objId)!);

      rt.restoreAnimationTimings(replaced);

      expect(rt.getAllAnimations().find(a => a.id === overrun.id)).toBeUndefined();
      expect(rt.getAllAnimations().find(a => a.id === later.id)!.duration).toBe(100);
    });

    it('puts them back in the scene it is given', () => {
      const first = rt.getActiveSceneId();
      const overrun = spawnOverrun(0);
      const replaced = rt.clampAnimationsToDuration(1000, first);
      rt.setActiveScene(rt.addScene({ name: 'Scene 2' }).id);

      rt.restoreAnimationTimings(replaced, first);

      rt.setActiveScene(first);
      expect(rt.getAllAnimations().find(a => a.id === overrun.id)!.duration).toBe(5000);
    });

    it('does nothing for a scene that is not there', () => {
      const overrun = spawnOverrun(0);

      expect(rt.clampAnimationsToDuration(1000, 'no-such-scene')).toEqual([]);
      expect(rt.getAllAnimations().find(a => a.id === overrun.id)!.duration).toBe(5000);
    });
  });
});
