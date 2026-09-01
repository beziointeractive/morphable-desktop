/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { describe, it, expect } from 'vitest';
import type { Animation, ObjectProps } from '@/engine/Types';
import { sceneLeftovers, serializableAnimation, serializableProps } from './sceneSerialize';

function makeAnimation(overrides: Partial<Animation> = {}): Animation {
  return {
    id: 'anim_1',
    objId: 'obj_1',
    type: 'scale',
    from: { scale: 1 },
    to: { scale: 2 },
    delay: 0,
    duration: 500,
    easing: (t: number) => t,
    done: true,
    paused: true,
    ...overrides,
  };
}

function makeProps(overrides: Partial<ObjectProps> = {}): ObjectProps {
  return { x: 960, y: 540, ...overrides } as ObjectProps;
}

describe('serializableProps', () => {
  it('drops the renderer list the engine rewrites every frame', () => {
    // It reached disk carrying a `progress` frozen at the save playhead, which
    // the first evaluation after a load overwrote.
    const props = makeProps({
      textAnimations: [{ animId: 'a', progress: 0.125 }] as never,
    });

    expect(serializableProps(props)).not.toHaveProperty('textAnimations');
  });

  it('keeps everything the user authored', () => {
    const props = makeProps({ text: 'New Text', fontSize: 150, opacity: 0.5 });

    expect(serializableProps(props)).toEqual(props);
  });

  it('leaves the runtime holding an untouched object', () => {
    // The live object is the one on screen; a save must not be able to change it.
    const props = makeProps({ textAnimations: [] as never });
    serializableProps(props);

    expect(props.textAnimations).toBeDefined();
  });
});

describe('serializableAnimation', () => {
  it('drops the playback state a finished animation left behind', () => {
    // `done` and `paused` describe a session, not a document, and the restore
    // sets both regardless. The three clock fields that used to be checked here
    // — `startTime`, `pauseTime`, `elapsedBeforePause` — no longer exist: every
    // one was written and none was ever read.
    const stored = serializableAnimation(makeAnimation());

    for (const key of ['done', 'paused', 'startTime', 'pauseTime', 'elapsedBeforePause']) {
      expect(stored).not.toHaveProperty(key);
    }
  });

  it('drops the fields that cannot survive JSON', () => {
    const stored = serializableAnimation(makeAnimation({ path: (t: number) => ({ x: t }) }));

    expect(stored).not.toHaveProperty('easing');
    expect(stored).not.toHaveProperty('path');
  });

  it('keeps everything that describes the animation', () => {
    const stored = serializableAnimation(makeAnimation({ name: 'Grow', lane: 2 }));

    expect(stored).toMatchObject({
      id: 'anim_1',
      objId: 'obj_1',
      type: 'scale',
      name: 'Grow',
      lane: 2,
      from: { scale: 1 },
      to: { scale: 2 },
      delay: 0,
      duration: 500,
    });
  });

  it('narrows the object snapshot to the keys a reader can reach', () => {
    // It stored the whole object once per animation — a third of a project file
    // that nothing could ever read back.
    const stored = serializableAnimation(makeAnimation({
      initialProps: {
        scale: 1, x: 960, y: 540, paths: [] as never,
        fontSize: 150, opacity: 1, gradientColor1: '#ffffff',
      },
    }));

    expect(Object.keys(stored.initialProps ?? {}).sort())
      .toEqual(['paths', 'scale', 'x', 'y']);
  });

  it('keeps a snapshot key the animation pins only in `from`', () => {
    // The interpolator reads the union of both halves, not just the target.
    const stored = serializableAnimation(makeAnimation({
      from: { opacity: 0 },
      to: { scale: 2 },
      initialProps: { opacity: 1, scale: 1, fontSize: 150 },
    }));

    expect(Object.keys(stored.initialProps ?? {}).sort()).toEqual(['opacity', 'scale']);
  });

  it('leaves a text animation with only the point the path editor asks for', () => {
    // A text animation carries its spec instead of a from/to pair, so nothing
    // else in its snapshot is reachable.
    const stored = serializableAnimation(makeAnimation({
      type: 'text',
      from: {},
      to: {},
      initialProps: { x: 960, y: 540, scale: 2.2, text: 'New Text' },
    }));

    expect(stored.initialProps).toEqual({ x: 960, y: 540 });
  });

  it('does not invent a snapshot for an animation that has none', () => {
    expect(serializableAnimation(makeAnimation())).not.toHaveProperty('initialProps');
  });

  it('leaves the runtime holding an untouched snapshot', () => {
    const anim = makeAnimation({ initialProps: { scale: 1, fontSize: 150 } });
    serializableAnimation(anim);

    expect(anim.initialProps).toEqual({ scale: 1, fontSize: 150 });
  });
});

describe('sceneLeftovers', () => {
    it('keeps a scene field this build has no reader for', () => {
        // A scene is the one part of the document rebuilt from named fields
        // rather than copied through, so without this a field a later release
        // added to a scene is gone from the next save.
        expect(sceneLeftovers({ id: 's1', name: 'Scene 1', sceneFps: 48 }))
            .toEqual({ sceneFps: 48 });
    });

    it('keeps none of the record this build writes itself', () => {
        expect(sceneLeftovers({
            id: 's1', name: 'Scene 1', x: 0, y: 0, duration: 5000,
            aspectRatio: 'youtube_video', objects: {}, paths: {}, animations: [],
        })).toEqual({});
    });
});
