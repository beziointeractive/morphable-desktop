/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Runtime from './Runtime';
import type { SceneObject } from './Types';
import { DEFAULT_TEXT_ANIM } from '@/lib/text/textAnimSpec';
import { applyMatrix, composeGroupMatrix } from '@/lib/spatial/groupTransform';

/**
 * Tests for the deterministic evaluation core.
 *
 * The system's principal technical claim is that scene state at a given
 * timestamp is a pure function of the project data and that timestamp:
 *
 *     S = E(P, t)
 *
 * Everything else rests on it. Preview, scrubbing and export are the same
 * operation applied at different cadences only if E is deterministic, stateless
 * with respect to time, and total over the composition. These tests assert each
 * of those properties directly rather than inferring them from export output.
 *
 * The suite runs without a canvas, a webview or an operating system, which is
 * the practical consequence of keeping rendering out of the domain layer.
 */

const ASPECT = { width: 1920, height: 1080, label: '16:9' } as never;

function makeRuntime(): Runtime {
  return new Runtime(ASPECT);
}

function spawnBox(rt: Runtime, props: Record<string, unknown> = {}): SceneObject {
  return rt.spawn('box', { x: 0, y: 0, width: 100, height: 100, ...props });
}

describe('Runtime — object lifecycle', () => {
  let rt: Runtime;
  beforeEach(() => { rt = makeRuntime(); });

  it('spawns an object with the supplied properties', () => {
    const obj = spawnBox(rt, { x: 50 });
    expect(obj.type).toBe('box');
    expect(obj.props.x).toBe(50);
    expect(rt.getObject(obj.id)).toBe(obj);
  });

  it('assigns unique identifiers', () => {
    const ids = new Set(Array.from({ length: 50 }, () => spawnBox(rt).id));
    expect(ids.size).toBe(50);
  });

  it('assigns unique identifiers at a scale that defeats a random scheme', () => {
    // A four-digit random identifier collides with better than even odds around
    // this count. The regression this guards is silent object loss: `objects` is
    // keyed by identifier, so a collision overwrites a live object.
    const ids = new Set(Array.from({ length: 2000 }, () => spawnBox(rt).id));
    expect(ids.size).toBe(2000);
    expect(rt.getAllObjects()).toHaveLength(2000);
  });

  it('does not reissue an identifier restored from a project file', () => {
    const restored = makeRuntime();
    // Carrying `layer` and `layers` deliberately: this is the shape a document
    // written before stacking became the object order has, and it has to load.
    restored.setState({
      objects: {
        obj_1abc: { id: 'obj_1abc', type: 'box', props: { x: 0, y: 0 }, layer: 0 },
      },
      layers: [0],
      animations: [],
      paths: {},
    } as never);

    const fresh = Array.from({ length: 200 }, () => spawnBox(restored).id);
    expect(fresh).not.toContain('obj_1abc');
    expect(new Set(fresh).size).toBe(200);
  });

  it('assigns unique animation identifiers within a single millisecond', () => {
    const obj = spawnBox(rt);
    const ids = new Set(
      Array.from({ length: 200 }, () =>
        rt.add({ obj, type: 'move', from: { x: 0 }, to: { x: 1 }, delay: 0, duration: 10 }).id,
      ),
    );
    expect(ids.size).toBe(200);
  });

  it('removes an object and forgets it', () => {
    const obj = spawnBox(rt);
    rt.remove(obj);
    expect(rt.getObject(obj.id)).toBeUndefined();
    expect(rt.getAllObjects()).toHaveLength(0);
  });

  it('preserves insertion order, which is the z-order contract', () => {
    const a = spawnBox(rt);
    const b = spawnBox(rt);
    const c = spawnBox(rt);
    expect(rt.getAllObjects().map(o => o.id)).toEqual([a.id, b.id, c.id]);
  });

  it('restores a deleted object at its original index', () => {
    const a = spawnBox(rt);
    const b = spawnBox(rt);
    const c = spawnBox(rt);
    const index = rt.getObjectIndex(b.id);
    const serialized = JSON.parse(JSON.stringify(b));
    rt.remove(b);
    rt.restoreObject(serialized, index);
    expect(rt.getAllObjects().map(o => o.id)).toEqual([a.id, b.id, c.id]);
  });
});

describe('Runtime — determinism of evaluation', () => {
  let rt: Runtime;
  let obj: SceneObject;

  beforeEach(() => {
    rt = makeRuntime();
    obj = spawnBox(rt, { x: 0 });
    rt.add({ obj, type: 'move', from: { x: 0 }, to: { x: 100 }, delay: 0, duration: 1000 });
  });

  it('produces the same state for the same timestamp on repeated evaluation', () => {
    rt.seekAll(500);
    const first = rt.getObject(obj.id)!.props.x;
    rt.seekAll(500);
    const second = rt.getObject(obj.id)!.props.x;
    expect(second).toBe(first);
  });

  it('produces the same state irrespective of the order timestamps are visited', () => {
    rt.seekAll(750);
    const forwardOrder = rt.getObject(obj.id)!.props.x;

    const rt2 = makeRuntime();
    const obj2 = spawnBox(rt2, { x: 0 });
    rt2.add({ obj: obj2, type: 'move', from: { x: 0 }, to: { x: 100 }, delay: 0, duration: 1000 });
    rt2.seekAll(200);
    rt2.seekAll(900);
    rt2.seekAll(750);

    expect(rt2.getObject(obj2.id)!.props.x).toBe(forwardOrder);
  });

  it('does not depend on prior evaluations when seeking backwards', () => {
    rt.seekAll(1000);
    rt.seekAll(0);
    expect(rt.getObject(obj.id)!.props.x).toBe(0);
  });

  it('is total over the composition, not only at frame boundaries', () => {
    for (const t of [0, 1, 333, 499.5, 500, 837.21, 1000]) {
      rt.seekAll(t);
      const x = rt.getObject(obj.id)!.props.x;
      expect(Number.isFinite(x)).toBe(true);
    }
  });

  it('interpolates linearly at the midpoint under linear easing', () => {
    rt.seekAll(500);
    expect(rt.getObject(obj.id)!.props.x).toBeCloseTo(50, 5);
  });

  it('clamps progress at the animation end rather than overshooting', () => {
    rt.seekAll(5000);
    expect(rt.getObject(obj.id)!.props.x).toBeCloseTo(100, 5);
  });

  it('holds the baseline before the animation delay elapses', () => {
    const rt2 = makeRuntime();
    const o = spawnBox(rt2, { x: 10 });
    rt2.add({ obj: o, type: 'move', from: { x: 10 }, to: { x: 200 }, delay: 1000, duration: 1000 });
    rt2.seekAll(500);
    expect(rt2.getObject(o.id)!.props.x).toBe(10);
  });

  it('treats a zero-duration animation as complete once its delay has passed', () => {
    const rt2 = makeRuntime();
    const o = spawnBox(rt2, { x: 0 });
    rt2.add({ obj: o, type: 'move', from: { x: 0 }, to: { x: 42 }, delay: 0, duration: 0 });
    rt2.seekAll(0);
    expect(rt2.getObject(o.id)!.props.x).toBeCloseTo(42, 5);
  });
});

describe('Runtime — composition and ordering of animations', () => {
  it('applies later animations after earlier ones on the same property', () => {
    const rt = makeRuntime();
    const obj = spawnBox(rt, { x: 0 });
    rt.add({ obj, type: 'move', from: { x: 0 }, to: { x: 100 }, delay: 0, duration: 1000 });
    rt.add({ obj, type: 'move', from: { x: 100 }, to: { x: 0 }, delay: 1000, duration: 1000 });

    rt.seekAll(1000);
    expect(rt.getObject(obj.id)!.props.x).toBeCloseTo(100, 5);
    rt.seekAll(2000);
    expect(rt.getObject(obj.id)!.props.x).toBeCloseTo(0, 5);
  });

  it('evaluates independent properties independently', () => {
    const rt = makeRuntime();
    const obj = spawnBox(rt, { x: 0, opacity: 1 });
    rt.add({ obj, type: 'move', from: { x: 0 }, to: { x: 100 }, delay: 0, duration: 1000 });
    rt.add({ obj, type: 'opacity', from: { opacity: 1 }, to: { opacity: 0 }, delay: 0, duration: 1000 });

    rt.seekAll(500);
    const props = rt.getObject(obj.id)!.props;
    expect(props.x).toBeCloseTo(50, 5);
    expect(props.opacity).toBeCloseTo(0.5, 5);
  });

  it('evaluates multiple objects in one pass', () => {
    const rt = makeRuntime();
    const a = spawnBox(rt, { x: 0 });
    const b = spawnBox(rt, { x: 0 });
    rt.add({ obj: a, type: 'move', from: { x: 0 }, to: { x: 100 }, delay: 0, duration: 1000 });
    rt.add({ obj: b, type: 'move', from: { x: 0 }, to: { x: 200 }, delay: 0, duration: 1000 });

    rt.seekAll(500);
    expect(rt.getObject(a.id)!.props.x).toBeCloseTo(50, 5);
    expect(rt.getObject(b.id)!.props.x).toBeCloseTo(100, 5);
  });
});

describe('Runtime — animation chaining', () => {
  it('derives a follow-on animation start value from its predecessor end value', () => {
    const rt = makeRuntime();
    const obj = spawnBox(rt, { x: 0 });
    rt.add({ obj, type: 'move', from: { x: 0 }, to: { x: 100 }, delay: 0, duration: 1000 });
    // No explicit `from`: the engine must derive it as 100.
    rt.add({ obj, type: 'move', to: { x: 300 }, delay: 1000, duration: 1000 });

    rt.seekAll(1500);
    // Halfway through the second animation: 100 -> 300 gives 200.
    expect(rt.getObject(obj.id)!.props.x).toBeCloseTo(200, 5);
  });

  it('recomputes derivation when a predecessor is retimed, leaving no stale values', () => {
    const rt = makeRuntime();
    const obj = spawnBox(rt, { x: 0 });
    const first = rt.add({ obj, type: 'move', from: { x: 0 }, to: { x: 100 }, delay: 0, duration: 1000 });
    rt.add({ obj, type: 'move', to: { x: 300 }, delay: 1000, duration: 1000 });

    rt.updateAnimation(first.id, { to: { x: 50 } });
    rt.recalculateDerivedAnimations(obj.id);

    rt.seekAll(1500);
    // Predecessor now ends at 50, so the midpoint of 50 -> 300 is 175.
    expect(rt.getObject(obj.id)!.props.x).toBeCloseTo(175, 5);
  });

  it('respects an explicitly supplied start value rather than deriving one', () => {
    const rt = makeRuntime();
    const obj = spawnBox(rt, { x: 0 });
    rt.add({ obj, type: 'move', from: { x: 0 }, to: { x: 100 }, delay: 0, duration: 1000 });
    rt.add({ obj, type: 'move', from: { x: 0 }, to: { x: 200 }, delay: 1000, duration: 1000, hasCustomFrom: true });

    rt.seekAll(1500);
    expect(rt.getObject(obj.id)!.props.x).toBeCloseTo(100, 5);
  });
});

describe('Runtime — easing application', () => {
  it('applies a named easing curve rather than linear interpolation', () => {
    const rt = makeRuntime();
    const obj = spawnBox(rt, { x: 0 });
    rt.add({
      obj, type: 'move', from: { x: 0 }, to: { x: 100 },
      delay: 0, duration: 1000, easingName: 'easeInQuad',
    });

    rt.seekAll(500);
    // Quadratic ease-in is below the linear midpoint.
    expect(rt.getObject(obj.id)!.props.x).toBeLessThan(50);
  });

  it('anchors every easing curve at both endpoints', () => {
    for (const easingName of ['linear', 'easeInQuad', 'easeOutCubic', 'easeInOutExpo'] as const) {
      const rt = makeRuntime();
      const obj = spawnBox(rt, { x: 0 });
      rt.add({ obj, type: 'move', from: { x: 0 }, to: { x: 100 }, delay: 0, duration: 1000, easingName });

      rt.seekAll(0);
      expect(rt.getObject(obj.id)!.props.x, `${easingName} at t=0`).toBeCloseTo(0, 3);
      rt.seekAll(1000);
      expect(rt.getObject(obj.id)!.props.x, `${easingName} at t=1`).toBeCloseTo(100, 3);
    }
  });
});

describe('Runtime — animation removal', () => {
  it('removes an animation and reverts its effect', () => {
    const rt = makeRuntime();
    const obj = spawnBox(rt, { x: 0 });
    const anim = rt.add({ obj, type: 'move', from: { x: 0 }, to: { x: 100 }, delay: 0, duration: 1000 });

    rt.seekAll(1000);
    expect(rt.getObject(obj.id)!.props.x).toBeCloseTo(100, 5);

    rt.removeAnimation(anim.id);
    rt.seekAll(1000);
    expect(rt.getObject(obj.id)!.props.x).toBe(0);
  });

  it('drops an object\'s animations when the object is removed', () => {
    const rt = makeRuntime();
    const obj = spawnBox(rt);
    rt.add({ obj, type: 'move', from: { x: 0 }, to: { x: 100 }, delay: 0, duration: 1000 });
    rt.remove(obj);
    rt.seekAll(500);
    expect(rt.getAllAnimations().filter(a => a.objId === obj.id)).toHaveLength(0);
  });
});

describe('Runtime — serialisation round trip', () => {
  it('restores objects and animations unchanged', () => {
    const rt = makeRuntime();
    const obj = spawnBox(rt, { x: 25, y: 75 });
    rt.add({ obj, type: 'move', from: { x: 25 }, to: { x: 125 }, delay: 100, duration: 900 });

    const state = JSON.parse(JSON.stringify(rt.getState()));

    const restored = makeRuntime();
    restored.setState(state);

    expect(restored.getAllObjects()).toHaveLength(1);
    expect(restored.getAllAnimations()).toHaveLength(1);
    const restoredObj = restored.getAllObjects()[0];
    expect(restoredObj.props.x).toBe(25);
    expect(restoredObj.props.y).toBe(75);
  });

  it('preserves object identifiers so animation references survive', () => {
    const rt = makeRuntime();
    const obj = spawnBox(rt);
    rt.add({ obj, type: 'move', from: { x: 0 }, to: { x: 10 }, delay: 0, duration: 100 });

    const state = JSON.parse(JSON.stringify(rt.getState()));
    const restored = makeRuntime();
    restored.setState(state);

    const anim = restored.getAllAnimations()[0];
    expect(restored.getObject(anim.objId)).toBeDefined();
  });

  it('produces identical evaluation after a round trip', () => {
    const rt = makeRuntime();
    const obj = spawnBox(rt, { x: 0 });
    rt.add({ obj, type: 'move', from: { x: 0 }, to: { x: 100 }, delay: 0, duration: 1000, easingName: 'easeInOutCubic' });
    rt.seekAll(600);
    const before = rt.getObject(obj.id)!.props.x;

    const restored = makeRuntime();
    restored.setState(JSON.parse(JSON.stringify(rt.getState())));
    restored.seekAll(600);
    const after = restored.getAllObjects()[0].props.x;

    expect(after).toBeCloseTo(before as number, 5);
  });

  it('carries the authored baseline through a save made mid-animation', () => {
    // `props` holds whatever the playhead was showing when the file was
    // written. Taking that as the baseline on load made the animated snapshot
    // the new authored state.
    const rt = makeRuntime();
    const obj = spawnBox(rt, { x: 0 });
    rt.add({ obj, type: 'move', to: { x: 100 }, delay: 0, duration: 1000, easingName: 'linear' });
    rt.seekAll(500);
    expect(rt.getObject(obj.id)!.props.x).toBeCloseTo(50, 5);

    const restored = makeRuntime();
    restored.setState(JSON.parse(JSON.stringify(rt.getState())));

    expect(restored.getAllObjects()[0].baseProps?.x).toBe(0);
    restored.seekAll(0);
    expect(restored.getAllObjects()[0].props.x).toBeCloseTo(0, 5);
  });

  it('rebuilds derived start values so a reopened project chains as it did', () => {
    const rt = makeRuntime();
    const obj = spawnBox(rt, { x: 0 });
    rt.add({ obj, type: 'move', to: { x: 100 }, delay: 0, duration: 500, easingName: 'linear' });
    rt.add({ obj, type: 'move', to: { x: 300 }, delay: 500, duration: 500, easingName: 'linear' });
    rt.seekAll(750);
    const before = rt.getObject(obj.id)!.props.x;

    const restored = makeRuntime();
    restored.setState(JSON.parse(JSON.stringify(rt.getState())));

    // The second animation starts where the first one left off, not from the
    // object's baseline, and that has to survive the round trip.
    const second = restored.getAllAnimations().find(a => a.to?.x === 300)!;
    expect(second.from?.x).toBe(100);
    restored.seekAll(750);
    expect(restored.getAllObjects()[0].props.x).toBeCloseTo(before as number, 5);
  });

  it('falls back to the saved props for a file written before baselines existed', () => {
    const rt = makeRuntime();
    const obj = spawnBox(rt, { x: 40 });
    rt.add({ obj, type: 'move', to: { x: 90 }, delay: 0, duration: 100 });

    const state = JSON.parse(JSON.stringify(rt.getState()));
    delete state.scenes[0].objects[obj.id].baseProps;

    const restored = makeRuntime();
    restored.setState(state);
    expect(restored.getAllObjects()[0].baseProps?.x).toBe(40);
  });

  it('stamps the writing application version into metadata', () => {
    const rt = makeRuntime();
    spawnBox(rt);
    expect(rt.getState().metadata?.version).toBeTruthy();
  });

  it('does not serialise runtime-only easing functions', () => {
    const rt = makeRuntime();
    const obj = spawnBox(rt);
    rt.add({ obj, type: 'move', from: { x: 0 }, to: { x: 1 }, delay: 0, duration: 10, easingName: 'linear' });
    const serialised = JSON.stringify(rt.getState());
    expect(serialised).not.toContain('function');
  });

  it('does not serialise the playback state an animation left behind', () => {
    // `done` and `paused` describe a session rather than a document, and the
    // restore sets both regardless. The other three are checked because they
    // used to exist: `startTime` was a `performance.now()` reading measured
    // against a clock that stops with the process, `pauseTime` the same, and
    // `elapsedBeforePause` was computed from them and read by nothing. All
    // three are gone from `Animation`; this keeps them from coming back.
    const rt = makeRuntime();
    const obj = spawnBox(rt);
    rt.add({ obj, type: 'move', from: { x: 0 }, to: { x: 1 }, delay: 0, duration: 10 });
    rt.seekAll(10);

    const stored = rt.getState().scenes[0].animations[0] as unknown as Record<string, unknown>;

    for (const key of ['startTime', 'done', 'paused', 'pauseTime', 'elapsedBeforePause']) {
      expect(stored).not.toHaveProperty(key);
    }
  });

  it('does not serialise the text frame list', () => {
    // Written by every evaluation and authored by nobody, so it went to disk
    // carrying a progress frozen at whatever the playhead happened to be on.
    const rt = makeRuntime();
    const text = rt.spawn('text', { x: 0, y: 0, text: 'hello there' });
    rt.add({ obj: text, type: 'text', textAnim: { ...DEFAULT_TEXT_ANIM }, delay: 0, duration: 1000 });
    rt.seekAll(500);
    expect(rt.getObject(text.id)!.props.textAnimations).toBeDefined();

    const stored = rt.getState().scenes[0].objects[text.id];

    expect(stored.props).not.toHaveProperty('textAnimations');
    expect(stored.baseProps).not.toHaveProperty('textAnimations');
  });

  it('stores only the snapshot keys an animation can read back', () => {
    // It stored the object's whole property bag once per animation, which was a
    // third of a project file and unreachable by any of the three readers.
    const rt = makeRuntime();
    const obj = spawnBox(rt, { x: 40, y: 60, opacity: 0.5 });
    rt.add({ obj, type: 'scale', from: { scale: 1 }, to: { scale: 2 }, delay: 0, duration: 100 });

    const stored = rt.getState().scenes[0].animations[0];

    expect(Object.keys(stored.initialProps ?? {}).sort()).toEqual(['scale', 'x', 'y']);
  });

  it('evaluates a trimmed document exactly as the runtime that wrote it', () => {
    // The whole claim of the trim, asserted directly rather than inferred from
    // what each removed field was believed to do.
    const rt = makeRuntime();
    const mover = spawnBox(rt, { x: 0, y: 10 });
    rt.add({ obj: mover, type: 'move', to: { x: 100 }, delay: 0, duration: 500, easingName: 'linear' });
    rt.add({ obj: mover, type: 'move', to: { x: 300 }, delay: 500, duration: 500, easingName: 'linear' });

    // `rotate` is named in `to` and pinned nowhere, and this is the first
    // animation on the object, so the interpolator has nothing but the stored
    // snapshot to start it from — the one path that actually reads `initialProps`.
    const pinned = spawnBox(rt, { x: 500, opacity: 1, rotate: 30 });
    rt.add({
      obj: pinned, type: 'opacity', from: { opacity: 0.25 }, to: { opacity: 1, rotate: 90 },
      hasCustomFrom: true, delay: 100, duration: 400, easingName: 'easeInOutCubic',
    });

    const text = rt.spawn('text', { x: 20, y: 30, text: 'hello there' });
    rt.add({ obj: text, type: 'text', textAnim: { ...DEFAULT_TEXT_ANIM }, delay: 0, duration: 800 });

    const restored = makeRuntime();
    restored.setState(JSON.parse(JSON.stringify(rt.getState())));

    for (const time of [0, 120, 375, 500, 640, 1000]) {
      rt.seekAll(time);
      restored.seekAll(time);

      for (const before of rt.getAllObjects()) {
        const after = restored.getObject(before.id);
        expect(after, `object ${before.id} at ${time}ms`).toBeDefined();
        expect(after!.props, `object ${before.id} at ${time}ms`).toEqual(before.props);
      }
    }
  });

  it('keeps the date a document was first written', () => {
    // Both fields were stamped with `now` on every save, so `created` was only
    // ever a second copy of `modified`.
    const rt = makeRuntime();
    spawnBox(rt);
    const created = rt.getState().metadata?.created;

    const reopened = makeRuntime();
    reopened.setState(JSON.parse(JSON.stringify(rt.getState())));
    spawnBox(reopened);

    expect(reopened.getState().metadata?.created).toBe(created);
  });

  it('stamps a document that has never been written', () => {
    const rt = makeRuntime();
    spawnBox(rt);
    const { created, modified } = rt.getState().metadata!;

    expect(created).toBeTruthy();
    expect(Date.parse(created)).toBeLessThanOrEqual(Date.parse(modified));
  });

  it('stamps a document that arrived without a usable date', () => {
    // Every project written before the date was carried forward.
    const rt = makeRuntime();
    spawnBox(rt);
    const state = JSON.parse(JSON.stringify(rt.getState()));
    delete state.metadata;

    const restored = makeRuntime();
    restored.setState(state);

    expect(restored.getState().metadata?.created).toBeTruthy();
  });
});

/**
 * A controllable frame clock.
 *
 * Playback is normally driven by the browser: `requestAnimationFrame` decides
 * when a frame happens and `performance.now()` says when that was. Neither
 * exists usefully under a test runner, and neither is deterministic where it
 * does. Replacing both makes a frame something the test advances by hand, which
 * is what lets playback be compared against scrubbing at an exact timestamp.
 */
function installFrameClock() {
  let now = 1000;
  let queued: Array<() => void> = [];

  vi.stubGlobal('performance', { now: () => now });
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
    queued.push(cb);
    return queued.length;
  });

  return {
    /** Advance the clock by `ms` and run whatever frame was waiting on it. */
    step(ms: number) {
      now += ms;
      const due = queued;
      queued = [];
      due.forEach(cb => cb());
    },
    get pending() {
      return queued.length;
    },
  };
}

/**
 * What the runtime believes the time is once a play has finished.
 *
 * Nothing consulted the clock after playback until edits began re-evaluating
 * the scene at "now", at which point a stale reading rewound everything to the
 * start of the play — an object that had just animated across the stage sprang
 * back the moment it was touched.
 */
describe('Runtime — the clock after playback ends', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('holds an object at its finished state when it is edited afterwards', () => {
    const clock = installFrameClock();
    const rt = makeRuntime();
    const obj = spawnBox(rt, { x: 0 });
    rt.add({ obj, type: 'move', to: { x: 300 }, delay: 0, duration: 1000 });

    rt.resumeAll(0);
    // Past the end of the animation, so playback has run itself out.
    clock.step(1200);
    expect(rt.getAllObjects()[0].props.x).toBeCloseTo(300, 6);

    // An edit made now re-evaluates the scene. It must do so where playback
    // left off, not where it began.
    rt.updateAuthored(rt.getObject(obj.id)!, { opacity: 0.5 });

    expect(rt.getAllObjects()[0].props.x).toBeCloseTo(300, 6);
  });

  it('keeps a move made after playback from rewinding the object', () => {
    const clock = installFrameClock();
    const rt = makeRuntime();
    const obj = spawnBox(rt, { x: 0 });
    rt.add({ obj, type: 'move', to: { x: 300 }, delay: 0, duration: 1000 });

    rt.resumeAll(0);
    clock.step(1200);

    rt.translateObject(obj.id, 40, 0);

    // The whole animation shifted by the drag, and the object stayed at its
    // finished state rather than snapping back to the start.
    expect(rt.getAllObjects()[0].props.x).toBeCloseTo(340, 6);
  });
});

/** Scene state in a form two runtimes can be compared by. */
function snapshot(rt: Runtime): string {
  return JSON.stringify(
    rt.getAllObjects().map(obj => {
      const props = obj.props as unknown as Record<string, unknown>;
      const ordered: Record<string, unknown> = {};
      for (const key of Object.keys(props).sort()) {
        if (props[key] !== undefined) ordered[key] = props[key];
      }
      return ordered;
    }),
  );
}

/** A scene with animations that start, overlap, and finish at different times. */
function buildScene(rt: Runtime) {
  const a = spawnBox(rt, { x: 0, y: 0, opacity: 1 });
  const b = spawnBox(rt, { x: 500, y: 200, opacity: 1, color: '#ff0000' });

  rt.add({ obj: a, type: 'move', from: { x: 0 }, to: { x: 400 }, delay: 0, duration: 300 });
  rt.add({ obj: a, type: 'opacity', from: { opacity: 1 }, to: { opacity: 0.2 }, delay: 200, duration: 400, easingName: 'easeInOutCubic' });
  rt.add({ obj: b, type: 'move', to: { y: 800 }, delay: 400, duration: 500, easingName: 'easeOutCubic' });
  rt.add({ obj: b, type: 'color', from: { color: '#ff0000' }, to: { color: '#0000ff' }, delay: 100, duration: 200 });
}

describe('Runtime — playback and scrubbing are one evaluation', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  /**
   * The claim under test is that preview is scrubbing repeated, not a second
   * implementation that happens to agree. A per-frame comparison against a
   * runtime that only ever seeks is the direct form of that claim: any frame
   * where playback computes something of its own fails here.
   */
  it('produces the same scene playing as seeking, on every frame', () => {
    const clock = installFrameClock();

    const played = makeRuntime();
    buildScene(played);
    const seeked = makeRuntime();
    buildScene(seeked);

    played.resumeAll(0);

    let elapsed = 0;
    for (let frame = 0; frame < 60; frame++) {
      clock.step(16);
      elapsed += 16;
      seeked.seekAll(elapsed);
      expect(snapshot(played), `frame ${frame} at t=${elapsed}ms`).toBe(snapshot(seeked));
    }
  });

  it('still agrees after an animation is deleted mid-playback', () => {
    const clock = installFrameClock();

    const played = makeRuntime();
    buildScene(played);
    const seeked = makeRuntime();
    buildScene(seeked);

    played.resumeAll(0);

    let elapsed = 0;
    const advance = (frames: number) => {
      for (let i = 0; i < frames; i++) {
        clock.step(16);
        elapsed += 16;
      }
    };

    advance(10);

    // Deleting during playback re-seeks internally. That is the point at which
    // the timeline clock used to be advanced twice: once by the elapsed frames
    // and again by the seek that followed them.
    played.removeAnimation(played.getAllAnimations()[1].id);
    seeked.removeAnimation(seeked.getAllAnimations()[1].id);

    advance(20);
    seeked.seekAll(elapsed);

    expect(snapshot(played)).toBe(snapshot(seeked));
  });

  it('holds a finished animation\'s end value while a later one runs', () => {
    const clock = installFrameClock();
    const rt = makeRuntime();
    const obj = spawnBox(rt, { x: 0, opacity: 1 });
    rt.add({ obj, type: 'move', from: { x: 0 }, to: { x: 100 }, delay: 0, duration: 100 });
    rt.add({ obj, type: 'opacity', from: { opacity: 1 }, to: { opacity: 0 }, delay: 300, duration: 200 });

    rt.resumeAll(0);
    for (let i = 0; i < 25; i++) clock.step(16);

    // 400ms in: the move finished long ago and must not have been reset by the
    // baseline the later animation's frame also seeds.
    expect(rt.getObject(obj.id)!.props.x).toBeCloseTo(100, 5);
    expect(rt.getObject(obj.id)!.props.opacity).toBeLessThan(1);
  });

  it('stops requesting frames once the scene is exhausted', () => {
    // The scene's length, not its last animation. Playback ends where the
    // transport ends; a scene with a static tail is still running through it.
    const clock = installFrameClock();
    const rt = makeRuntime();
    rt.updateScene(rt.getActiveSceneId(), { duration: 200 });
    const obj = spawnBox(rt, { x: 0 });
    rt.add({ obj, type: 'move', from: { x: 0 }, to: { x: 100 }, delay: 0, duration: 100 });

    const complete = vi.fn();
    rt.on('animation:complete', complete);

    rt.resumeAll(0);
    for (let i = 0; i < 20; i++) clock.step(16);

    expect(complete).toHaveBeenCalledTimes(1);
    expect(clock.pending).toBe(0);
    expect(rt.getObject(obj.id)!.props.x).toBeCloseTo(100, 5);
  });

  it('keeps requesting frames through the static tail of a scene', () => {
    const clock = installFrameClock();
    const rt = makeRuntime();
    rt.updateScene(rt.getActiveSceneId(), { duration: 2000 });
    const obj = spawnBox(rt, { x: 0 });
    rt.add({ obj, type: 'move', from: { x: 0 }, to: { x: 100 }, delay: 0, duration: 100 });

    const complete = vi.fn();
    rt.on('animation:complete', complete);

    rt.resumeAll(0);
    for (let i = 0; i < 20; i++) clock.step(16);

    expect(complete).not.toHaveBeenCalled();
    expect(clock.pending).toBe(1);
  });

  it('fires a completion callback once when played through', () => {
    const clock = installFrameClock();
    const rt = makeRuntime();
    const obj = spawnBox(rt, { x: 0 });
    const onComplete = vi.fn();
    rt.add({ obj, type: 'move', from: { x: 0 }, to: { x: 100 }, delay: 0, duration: 100, onComplete });

    rt.resumeAll(0);
    for (let i = 0; i < 20; i++) clock.step(16);

    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('does not fire completion callbacks while the playhead is dragged', () => {
    const rt = makeRuntime();
    const obj = spawnBox(rt, { x: 0 });
    const onComplete = vi.fn();
    rt.add({ obj, type: 'move', from: { x: 0 }, to: { x: 100 }, delay: 0, duration: 100, onComplete });

    for (const t of [0, 50, 100, 150, 100, 50, 0, 200]) rt.seekAll(t);

    expect(onComplete).not.toHaveBeenCalled();
  });

  it('resumes from a mid-timeline offset rather than from zero', () => {
    const clock = installFrameClock();
    const played = makeRuntime();
    buildScene(played);
    const seeked = makeRuntime();
    buildScene(seeked);

    played.resumeAll(450);
    seeked.seekAll(450);
    expect(snapshot(played)).toBe(snapshot(seeked));

    clock.step(16);
    seeked.seekAll(466);
    expect(snapshot(played)).toBe(snapshot(seeked));
  });
});

describe('Runtime — props identity', () => {
  // The canvas skips re-rendering an object whose `props` reference is unchanged.
  // Scene objects are mutated in place, so that reference is the only signal it
  // has; anything that changes an object must replace it.
  it('replaces props on the object it updates and leaves the others alone', () => {
    const rt = makeRuntime();
    const edited = spawnBox(rt);
    const untouched = spawnBox(rt);
    const before = edited.props;
    const otherBefore = untouched.props;

    rt.update(edited, { x: 42 });

    expect(edited.props).not.toBe(before);
    expect(untouched.props).toBe(otherBefore);
  });

  it('replaces props when clearing a freeze the last removed animation owned', () => {
    const rt = makeRuntime();
    const video = rt.spawn('video', { x: 0, y: 0, videoFreezeTime: 2 });
    const anim = rt.add({
      obj: video, type: 'videoFreeze',
      from: {}, to: {}, delay: 0, duration: 100,
    });
    const before = video.props;

    rt.removeAnimation(anim.id);

    expect(video.props).not.toBe(before);
    expect(video.props.videoFreezeTime).toBeUndefined();
  });
});

describe('Runtime — animation ownership', () => {
  // Animations are held in one flat list; the scene object carries no copy.
  // Anything that needs an object's animations has to ask for them, or it reads
  // a snapshot that was only ever right at the moment the object was created.
  it('reports animations added after the object was spawned', () => {
    const rt = makeRuntime();
    const obj = spawnBox(rt);
    expect(rt.getObjectAnimations(obj.id)).toHaveLength(0);

    rt.add({ obj, type: 'move', from: { x: 0 }, to: { x: 10 }, delay: 0, duration: 100 });

    expect(rt.getObjectAnimations(obj.id)).toHaveLength(1);
  });

  it("reports only the requested object's animations, in scene order", () => {
    const rt = makeRuntime();
    const first = spawnBox(rt);
    const second = spawnBox(rt);
    rt.add({ obj: first, type: 'move', from: {}, to: {}, delay: 200, duration: 10 });
    rt.add({ obj: second, type: 'move', from: {}, to: {}, delay: 0, duration: 10 });
    rt.add({ obj: first, type: 'move', from: {}, to: {}, delay: 100, duration: 10 });

    expect(rt.getObjectAnimations(first.id).map(a => a.delay)).toEqual([200, 100]);
    expect(rt.getObjectAnimations(second.id)).toHaveLength(1);
  });

  it("drops an object's animations when the object is removed", () => {
    const rt = makeRuntime();
    const obj = spawnBox(rt);
    rt.add({ obj, type: 'move', from: {}, to: {}, delay: 0, duration: 100 });

    rt.remove(obj);

    expect(rt.getObjectAnimations(obj.id)).toHaveLength(0);
  });
});

describe('Runtime — animation update identity', () => {
  it('replaces animations it clamps to the project duration', () => {
    const rt = makeRuntime();
    const obj = spawnBox(rt);
    const trimmed = rt.add({ obj, type: 'move', to: { x: 100 }, delay: 0, duration: 5000 });
    const untouched = rt.add({ obj, type: 'move', to: { x: 200 }, delay: 0, duration: 500 });
    const trimmedBefore = rt.getAllAnimations().find(a => a.id === trimmed.id)!;
    const untouchedBefore = rt.getAllAnimations().find(a => a.id === untouched.id)!;

    rt.clampAnimationsToDuration(1000);

    const trimmedAfter = rt.getAllAnimations().find(a => a.id === trimmed.id)!;
    expect(trimmedAfter).not.toBe(trimmedBefore);
    expect(trimmedAfter.duration).toBe(1000);
    // An animation the clamp did not change keeps its reference, so the panel
    // does not re-render every card for one that was trimmed.
    expect(rt.getAllAnimations().find(a => a.id === untouched.id)).toBe(untouchedBefore);
  });

  it('replaces animation object reference when updating properties', () => {
    const rt = makeRuntime();
    const obj = spawnBox(rt);
    const anim = rt.add({ obj, type: 'move', from: { x: 0 }, to: { x: 100 }, delay: 0, duration: 1000 });
    const originalRef = rt.getAllAnimations()[0];

    rt.updateAnimation(anim.id, { to: { x: 200 } });

    const updatedRef = rt.getAllAnimations()[0];
    expect(updatedRef).not.toBe(originalRef);
    expect(updatedRef.to?.x).toBe(200);
  });

  it('replaces chained animation references when derived from-props are recalculated', () => {
    const rt = makeRuntime();
    const obj = spawnBox(rt);
    const first = rt.add({ obj, type: 'move', from: { x: 0 }, to: { x: 100 }, delay: 0, duration: 500 });
    const second = rt.add({ obj, type: 'move', to: { x: 200 }, delay: 600, duration: 500 });
    const secondRefBefore = rt.getAllAnimations().find(a => a.id === second.id)!;

    expect(secondRefBefore.from?.x).toBe(100);

    rt.updateAnimation(first.id, { to: { x: 150 } });

    const secondRefAfter = rt.getAllAnimations().find(a => a.id === second.id)!;
    expect(secondRefAfter).not.toBe(secondRefBefore);
    expect(secondRefAfter.from?.x).toBe(150);
  });
});

describe('Runtime — group objects', () => {
  /** A group holding `children`, wired up the way the group command does it. */
  function spawnGroup(rt: Runtime, children: SceneObject[]): SceneObject {
    const group = rt.spawn('group', { x: 0, y: 0, pivotX: 0, pivotY: 0 });
    for (const child of children) rt.update(child, { groupId: group.id });
    return group;
  }

  it('spawns a group like any other object', () => {
    const rt = makeRuntime();
    const group = rt.spawn('group', { x: 10, y: 20, pivotX: 10, pivotY: 20 });

    expect(group.type).toBe('group');
    expect(rt.getObject(group.id)).toBe(group);
  });

  it('removes an object nested inside a group along with it', () => {
    const rt = makeRuntime();
    const child = spawnBox(rt);
    const group = spawnGroup(rt, [child]);

    rt.remove(group);

    expect(rt.getObject(child.id)).toBeUndefined();
    expect(rt.getAllObjects()).toHaveLength(0);
  });

  it('removes a whole nested subtree', () => {
    const rt = makeRuntime();
    const leaf = spawnBox(rt);
    const inner = spawnGroup(rt, [leaf]);
    const outer = spawnGroup(rt, [inner]);

    rt.remove(outer);

    expect(rt.getAllObjects()).toHaveLength(0);
  });

  it("drops a descendant's animations, not only the group's own", () => {
    const rt = makeRuntime();
    const child = spawnBox(rt);
    const group = spawnGroup(rt, [child]);
    rt.add({ obj: child, type: 'move', to: { x: 50 }, delay: 0, duration: 100 });
    rt.add({ obj: group, type: 'move', to: { x: 50 }, delay: 0, duration: 100 });

    rt.remove(group);

    expect(rt.getAllAnimations()).toHaveLength(0);
  });

  it('announces every object the cascade took', () => {
    const rt = makeRuntime();
    const child = spawnBox(rt);
    const group = spawnGroup(rt, [child]);
    const announced: string[] = [];
    rt.on('object:removed', (payload) => announced.push((payload as { id: string }).id));

    rt.remove(group);

    expect(announced.sort()).toEqual([child.id, group.id].sort());
  });

  it('leaves a sibling alone', () => {
    const rt = makeRuntime();
    const child = spawnBox(rt);
    const bystander = spawnBox(rt);
    rt.remove(spawnGroup(rt, [child]));

    expect(rt.getObject(bystander.id)).toBeDefined();
  });

  it('clears a nested scene without tripping over its own cascade', () => {
    // `remove` deletes descendants, so a teardown that iterated the live map
    // would skip entries the cascade had already taken.
    const rt = makeRuntime();
    spawnGroup(rt, [spawnGroup(rt, [spawnBox(rt)])]);

    expect(() => rt.destroy()).not.toThrow();
    expect(rt.getAllObjects()).toHaveLength(0);
  });

  it('round-trips a nested scene through save and load', () => {
    const rt = makeRuntime();
    const child = spawnBox(rt, { x: 40 });
    const group = spawnGroup(rt, [child]);
    rt.update(group, { rotate: 30, pivotX: 15, pivotY: 15 });

    const restored = makeRuntime();
    restored.setState(JSON.parse(JSON.stringify(rt.getState())));

    const loadedGroup = restored.getObject(group.id)!;
    expect(loadedGroup.type).toBe('group');
    expect(loadedGroup.props.rotate).toBe(30);
    expect(loadedGroup.props.pivotX).toBe(15);
    expect(restored.getObject(child.id)!.props.groupId).toBe(group.id);
  });

  it('animates a group without touching what it contains', () => {
    // The group carries the transform; composition is the renderer's job, so
    // the members' own coordinates must stay exactly as authored.
    const rt = makeRuntime();
    const child = spawnBox(rt, { x: 40 });
    const group = spawnGroup(rt, [child]);
    rt.add({ obj: group, type: 'move', from: { x: 0 }, to: { x: 200 }, delay: 0, duration: 100 });

    rt.seekAll(100);

    expect(rt.getObject(group.id)!.props.x).toBe(200);
    expect(rt.getObject(child.id)!.props.x).toBe(40);
  });

  it('reserves ids that do not collide with spawned ones', () => {
    const rt = makeRuntime();
    const reserved = new Set(Array.from({ length: 50 }, () => rt.reserveId()));

    expect(reserved.size).toBe(50);
    expect(reserved.has(spawnBox(rt).id)).toBe(false);
  });
});

describe('Runtime — a move that follows another shape', () => {
  let rt: Runtime;

  /** A guide 200 units wide, drawn along its own +x axis from the origin. */
  function spawnGuide(props: Record<string, unknown> = {}): SceneObject {
    return rt.spawn('shape', {
      x: 0,
      y: 0,
      paths: [{
        id: 'path_1',
        pathPoints: [{ x: 0, y: 0 }, { x: 200, y: 0 }],
        closed: false,
      }],
      ...props,
    });
  }

  beforeEach(() => { rt = makeRuntime(); });

  it('puts the object on the path rather than on its own target', () => {
    const guide = spawnGuide({ x: 500, y: 300 });
    const obj = spawnBox(rt, { x: 0, y: 0 });
    rt.add({
      obj,
      type: 'move',
      from: { x: 0, y: 0 },
      to: { x: 9999, y: 9999 },
      objectPath: { shapeId: guide.id, pathId: 'path_1', speed: 1, momentum: 0 },
      delay: 0,
      duration: 1000,
      easingName: 'linear',
    });

    rt.seekAll(0);
    expect(obj.props.x).toBeCloseTo(500, 6);
    expect(obj.props.y).toBeCloseTo(300, 6);

    rt.seekAll(500);
    expect(obj.props.x).toBeCloseTo(600, 6);

    rt.seekAll(1000);
    expect(obj.props.x).toBeCloseTo(700, 6);
  });

  it('leaves rotation alone under global orientation', () => {
    const guide = spawnGuide();
    const obj = spawnBox(rt, { x: 0, y: 0, rotate: 30 });
    rt.add({
      obj,
      type: 'move',
      to: { x: 0, y: 0 },
      objectPath: { shapeId: guide.id, pathId: 'path_1', speed: 1, momentum: 0 },
      delay: 0,
      duration: 1000,
    });

    rt.seekAll(500);
    expect(obj.props.rotate).toBe(30);
  });

  it('turns the object to the path under local orientation', () => {
    const guide = spawnGuide({ rotate: 90 });
    const obj = spawnBox(rt, { x: 0, y: 0, rotate: 0 });
    rt.add({
      obj,
      type: 'move',
      to: { x: 0, y: 0 },
      objectPath: { shapeId: guide.id, pathId: 'path_1', speed: 1, momentum: 0 },
      orientation: 'local',
      delay: 0,
      duration: 1000,
    });

    rt.seekAll(500);
    expect(obj.props.rotate).toBeCloseTo(90, 6);
  });

  it('does not let a stored rotation target overwrite the heading', () => {
    // The generic from/to interpolation runs after the path branch, and without
    // its skip it would drive `rotate` towards whatever `to` happens to carry.
    const guide = spawnGuide({ rotate: 90 });
    const obj = spawnBox(rt, { x: 0, y: 0, rotate: 0 });
    rt.add({
      obj,
      type: 'move',
      to: { x: 0, y: 0, rotate: 0 },
      objectPath: { shapeId: guide.id, pathId: 'path_1', speed: 1, momentum: 0 },
      orientation: 'local',
      delay: 0,
      duration: 1000,
      easingName: 'linear',
    });

    rt.seekAll(1000);
    expect(obj.props.rotate).toBeCloseTo(90, 6);
  });

  it('leaves the object where it was when the reference no longer resolves', () => {
    // The target names somewhere else entirely, so this fails if the stored
    // record is read as somewhere to interpolate towards.
    const obj = spawnBox(rt, { x: 42, y: 24, rotate: 15 });
    rt.add({
      obj,
      type: 'move',
      to: { x: 900, y: 900, rotate: 270 },
      objectPath: { shapeId: 'obj_missing', pathId: 'path_1', speed: 1, momentum: 0 },
      orientation: 'local',
      delay: 0,
      duration: 1000,
    });

    rt.seekAll(1000);
    expect(obj.props.x).toBe(42);
    expect(obj.props.y).toBe(24);
    expect(obj.props.rotate).toBe(15);
  });

  it('follows the guide when the guide is moved', () => {
    const guide = spawnGuide({ x: 100, y: 100 });
    const obj = spawnBox(rt, { x: 0, y: 0 });
    rt.add({
      obj,
      type: 'move',
      to: { x: 0, y: 0 },
      objectPath: { shapeId: guide.id, pathId: 'path_1', speed: 1, momentum: 0 },
      delay: 0,
      duration: 1000,
    });

    rt.seekAll(0);
    expect(obj.props.x).toBeCloseTo(100, 6);

    rt.updateAuthored(guide, { x: 400 }, 0);
    rt.seekAll(0);
    expect(obj.props.x).toBeCloseTo(400, 6);
  });

  it('re-evaluates the objects riding a guide the moment it moves', () => {
    // The guide owns no animation, so nothing else revisits the objects that
    // follow it: without this the motion only caught up on the next scrub.
    const guide = spawnGuide({ x: 100, y: 100 });
    const obj = spawnBox(rt, { x: 0, y: 0 });
    rt.add({
      obj,
      type: 'move',
      to: { x: 0, y: 0 },
      objectPath: { shapeId: guide.id, pathId: 'path_1', speed: 1, momentum: 0 },
      delay: 0,
      duration: 1000,
    });
    rt.seekAll(0);

    rt.updateAuthored(guide, { x: 400 }, 0);
    expect(obj.props.x).toBeCloseTo(400, 6);
  });

  it('moves the stored target with the guide, so the next animation still lines up', () => {
    // The target is a snapshot kept for chaining, and it is the one thing that
    // does not follow the guide on its own — which left the animation after it
    // starting from where the path used to end.
    const guide = spawnGuide({ x: 0, y: 0 });
    const obj = spawnBox(rt, { x: 0, y: 0 });
    const follower = rt.add({
      obj,
      type: 'move',
      to: { x: 200, y: 0 },
      objectPath: { shapeId: guide.id, pathId: 'path_1', speed: 1, momentum: 0 },
      delay: 0,
      duration: 1000,
    });
    const next = rt.add({ obj, type: 'move', to: { x: 900, y: 0 }, delay: 1000, duration: 1000 });

    expect(follower.to.x).toBeCloseTo(200, 6);
    expect(rt.getAllAnimations().find(a => a.id === next.id)!.from.x).toBeCloseTo(200, 6);

    rt.updateAuthored(guide, { x: 500 }, 0);

    const moved = rt.getAllAnimations().find(a => a.id === follower.id)!;
    expect(moved.to.x).toBeCloseTo(700, 6);
    expect(rt.getAllAnimations().find(a => a.id === next.id)!.from.x).toBeCloseTo(700, 6);
  });

  it('moves the stored target when the guide is reshaped, not only when it is moved', () => {
    const guide = spawnGuide({ x: 0, y: 0 });
    const obj = spawnBox(rt);
    const follower = rt.add({
      obj,
      type: 'move',
      to: { x: 200, y: 0 },
      objectPath: { shapeId: guide.id, pathId: 'path_1', speed: 1, momentum: 0 },
      delay: 0,
      duration: 1000,
    });

    rt.update(guide, {
      paths: [{
        id: 'path_1',
        pathPoints: [{ x: 0, y: 0 }, { x: 50, y: 0 }],
        closed: false,
      }],
    });

    expect(rt.getAllAnimations().find(a => a.id === follower.id)!.to.x).toBeCloseTo(50, 6);
  });

  it('leaves the target alone when an unrelated shape moves', () => {
    const guide = spawnGuide({ x: 0, y: 0 });
    const other = spawnGuide({ x: 0, y: 0 });
    const obj = spawnBox(rt);
    const follower = rt.add({
      obj,
      type: 'move',
      to: { x: 200, y: 0 },
      objectPath: { shapeId: guide.id, pathId: 'path_1', speed: 1, momentum: 0 },
      delay: 0,
      duration: 1000,
    });

    rt.updateAuthored(other, { x: 900 }, 0);
    expect(rt.getAllAnimations().find(a => a.id === follower.id)!.to.x).toBeCloseTo(200, 6);
  });

  it('hands the heading it finished on to whatever is chained after it', () => {
    // Without this a rotate animation placed afterwards starts from the angle
    // the object was drawn with and snaps on its first frame.
    const guide = spawnGuide({ rotate: 90 });
    const obj = spawnBox(rt, { rotate: 30 });
    rt.add({
      obj,
      type: 'move',
      objectPath: { shapeId: guide.id, pathId: 'path_1', speed: 1, momentum: 0 },
      orientation: 'local',
      delay: 0,
      duration: 1000,
    });
    const next = rt.add({ obj, type: 'rotate', to: { rotate: 200 }, delay: 1000, duration: 1000 });

    // Added to the angle carried in, not replacing it.
    expect(rt.getAllAnimations().find(a => a.id === next.id)!.from.rotate).toBeCloseTo(120, 6);
  });

  it('turns what it hands on with the guide', () => {
    const guide = spawnGuide({ rotate: 0 });
    const obj = spawnBox(rt, { rotate: 0 });
    rt.add({
      obj,
      type: 'move',
      objectPath: { shapeId: guide.id, pathId: 'path_1', speed: 1, momentum: 0 },
      orientation: 'local',
      delay: 0,
      duration: 1000,
    });
    const next = rt.add({ obj, type: 'rotate', to: { rotate: 200 }, delay: 1000, duration: 1000 });
    const chained = () => rt.getAllAnimations().find(a => a.id === next.id)!.from.rotate;

    expect(chained()).toBeCloseTo(0, 6);
    rt.updateAuthored(guide, { rotate: 45 }, 0);
    expect(chained()).toBeCloseTo(45, 6);
  });

  it('hands on nothing under global, and stops handing one on when switched back', () => {
    const guide = spawnGuide({ rotate: 90 });
    const obj = spawnBox(rt, { rotate: 30 });
    const follower = rt.add({
      obj,
      type: 'move',
      objectPath: { shapeId: guide.id, pathId: 'path_1', speed: 1, momentum: 0 },
      delay: 0,
      duration: 1000,
    });
    const next = rt.add({ obj, type: 'rotate', to: { rotate: 200 }, delay: 1000, duration: 1000 });
    const chained = () => rt.getAllAnimations().find(a => a.id === next.id)!.from.rotate;

    // The object never turned, so what follows inherits the angle it was drawn with.
    expect(chained()).toBe(30);

    rt.updateAnimation(follower.id, { orientation: 'local' });
    expect(chained()).toBeCloseTo(120, 6);

    // Back to the drawn angle rather than stuck on the heading it used to end on.
    rt.updateAnimation(follower.id, { orientation: undefined });
    expect(chained()).toBe(30);
  });

  it('hands the same angle to the frame and to what follows', () => {
    const guide = spawnGuide({ rotate: 90 });
    const obj = spawnBox(rt, { rotate: 30 });
    rt.add({
      obj,
      type: 'move',
      objectPath: { shapeId: guide.id, pathId: 'path_1', speed: 1, momentum: 0 },
      orientation: 'local',
      delay: 0,
      duration: 1000,
    });
    const next = rt.add({ obj, type: 'rotate', to: { rotate: 200 }, delay: 2000, duration: 1000 });

    rt.seekAll(1500);
    expect(obj.props.rotate).toBeCloseTo(
      rt.getAllAnimations().find(a => a.id === next.id)!.from.rotate!,
      6,
    );
  });

  it('finds the target on its own, without the caller working it out', () => {
    const guide = spawnGuide({ x: 300, y: 40 });
    const obj = spawnBox(rt);
    const follower = rt.add({
      obj,
      type: 'move',
      objectPath: { shapeId: guide.id, pathId: 'path_1', speed: 1, momentum: 0 },
      delay: 0,
      duration: 1000,
    });

    const stored = rt.getAllAnimations().find(a => a.id === follower.id)!;
    expect(stored.to.x).toBeCloseTo(500, 6);
    expect(stored.to.y).toBeCloseTo(40, 6);
  });

  it('keeps the reference across a serialisation round trip', () => {
    const guide = spawnGuide({ x: 500 });
    const obj = spawnBox(rt);
    rt.add({
      obj,
      type: 'move',
      to: { x: 0, y: 0 },
      objectPath: { shapeId: guide.id, pathId: 'path_1', speed: 1, momentum: 0 },
      orientation: 'local',
      delay: 0,
      duration: 1000,
    });

    const restored = makeRuntime();
    restored.setState(rt.getState());
    const stored = restored.getAllAnimations()[0];
    expect(stored.objectPath).toEqual({
      shapeId: guide.id,
      pathId: 'path_1',
      speed: 1,
      momentum: 0,
    });
    expect(stored.orientation).toBe('local');
  });
});

describe('Runtime — the lane a clip was placed on', () => {
  let rt: Runtime;
  beforeEach(() => { rt = makeRuntime(); });

  it('keeps a lane it was given', () => {
    const obj = spawnBox(rt);
    const anim = rt.add({ obj, type: 'move', to: { x: 100 }, lane: 2, delay: 0, duration: 1000 });
    expect(rt.getAllAnimations().find(a => a.id === anim.id)!.lane).toBe(2);
  });

  it('leaves one alone that was never placed', () => {
    // Absent is what tells the timeline to work the lane out from timing.
    const obj = spawnBox(rt);
    const anim = rt.add({ obj, type: 'move', to: { x: 100 }, delay: 0, duration: 1000 });
    expect(rt.getAllAnimations().find(a => a.id === anim.id)!.lane).toBeUndefined();
  });

  it('carries the lane across a serialisation round trip', () => {
    const obj = spawnBox(rt);
    rt.add({ obj, type: 'move', to: { x: 100 }, lane: 3, delay: 0, duration: 1000 });

    const restored = makeRuntime();
    restored.setState(rt.getState());
    expect(restored.getAllAnimations()[0].lane).toBe(3);
  });
});

describe('Runtime — a move that faces where it is going', () => {
  let rt: Runtime;
  beforeEach(() => { rt = makeRuntime(); });

  it('turns a straight move to the line it travels', () => {
    const obj = spawnBox(rt, { x: 0, y: 0, rotate: 0 });
    rt.add({
      obj,
      type: 'move',
      from: { x: 0, y: 0 },
      to: { x: 100, y: 100 },
      orientation: 'local',
      delay: 0,
      duration: 1000,
      easingName: 'linear',
    });

    rt.seekAll(300);
    expect(obj.props.rotate).toBeCloseTo(45, 6);
    // One heading for the whole journey: a straight line only points one way.
    rt.seekAll(900);
    expect(obj.props.rotate).toBeCloseTo(45, 6);
  });

  it('adds the heading to the angle the object was drawn at', () => {
    const obj = spawnBox(rt, { x: 0, y: 0, rotate: 10 });
    rt.add({
      obj, type: 'move', from: { x: 0, y: 0 }, to: { x: 100, y: 100 },
      orientation: 'local', delay: 0, duration: 1000,
    });

    rt.seekAll(500);
    expect(obj.props.rotate).toBeCloseTo(55, 6);
  });

  it('leaves the angle alone when no orientation was asked for', () => {
    const obj = spawnBox(rt, { x: 0, y: 0, rotate: 10 });
    rt.add({ obj, type: 'move', from: { x: 0, y: 0 }, to: { x: 100, y: 100 }, delay: 0, duration: 1000 });

    rt.seekAll(500);
    expect(obj.props.rotate).toBe(10);
  });

  it('turns with each leg of a waypoint path', () => {
    const obj = spawnBox(rt, { rotate: 0 });
    rt.add({
      obj,
      type: 'move',
      waypoints: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }],
      to: { x: 100, y: 100 },
      orientation: 'local',
      delay: 0,
      duration: 1000,
      easingName: 'linear',
    });

    rt.seekAll(250);
    expect(obj.props.rotate).toBeCloseTo(0, 6);
    rt.seekAll(750);
    expect(obj.props.rotate).toBeCloseTo(90, 6);
  });

  it('follows the tangent of a curve rather than the line across it', () => {
    const obj = spawnBox(rt, { rotate: 0 });
    rt.add({
      obj,
      type: 'move',
      bezier: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }],
      to: { x: 100, y: 100 },
      orientation: 'local',
      delay: 0,
      duration: 1000,
      easingName: 'linear',
    });

    rt.seekAll(0);
    expect(obj.props.rotate).toBeCloseTo(0, 6);
    rt.seekAll(1000);
    expect(obj.props.rotate).toBeCloseTo(90, 6);
  });

  it('leaves the angle alone when the move goes nowhere', () => {
    // An object standing still has no heading, and zero would turn it to face
    // east on the first frame.
    const obj = spawnBox(rt, { x: 40, y: 40, rotate: 25 });
    rt.add({
      obj, type: 'move', from: { x: 40, y: 40 }, to: { x: 40, y: 40 },
      orientation: 'local', delay: 0, duration: 1000,
    });

    rt.seekAll(500);
    expect(obj.props.rotate).toBe(25);
  });

  it('will not let an authored rotation target fight the heading', () => {
    // A compound move can carry a rotation of its own. When the move is also
    // turning the object, the heading decides and the two must not interleave.
    const obj = spawnBox(rt, { rotate: 0 });
    rt.add({
      obj,
      type: 'direct',
      from: { x: 0, y: 0, rotate: 0 },
      to: { x: 100, y: 100, rotate: 300 },
      orientation: 'local',
      delay: 0,
      duration: 1000,
      easingName: 'linear',
    });

    rt.seekAll(500);
    expect(obj.props.rotate).toBeCloseTo(45, 6);
  });

  it('hands the heading on to whatever is chained after it', () => {
    const obj = spawnBox(rt, { rotate: 0 });
    rt.add({
      obj,
      type: 'move',
      waypoints: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }],
      to: { x: 100, y: 100 },
      orientation: 'local',
      delay: 0,
      duration: 1000,
    });
    const next = rt.add({ obj, type: 'rotate', to: { rotate: 200 }, delay: 1000, duration: 1000 });

    // The last leg heads straight down, which is 90 degrees.
    expect(rt.getAllAnimations().find(a => a.id === next.id)!.from.rotate).toBeCloseTo(90, 6);
  });
});

describe('Runtime — chained moves that face where they are going', () => {
  let rt: Runtime;
  beforeEach(() => { rt = makeRuntime(); });

  it('faces each move its own way instead of stacking the headings', () => {
    // Measuring from the angle carried in folds the previous move's heading
    // into this one, so a turn down followed by a run to the right left the
    // object still pointing down for the whole second leg.
    const obj = spawnBox(rt, { x: 0, y: 0, rotate: 0 });
    rt.add({
      obj, type: 'move', to: { x: 0, y: 200 },
      orientation: 'local', delay: 0, duration: 1000, easingName: 'linear',
    });
    rt.add({
      obj, type: 'move', to: { x: 200, y: 200 },
      orientation: 'local', delay: 1000, duration: 1000, easingName: 'linear',
    });

    rt.seekAll(500);
    expect(obj.props.rotate).toBeCloseTo(90, 6);
    rt.seekAll(1500);
    expect(obj.props.rotate).toBeCloseTo(0, 6);
  });

  it('keeps the drawn angle as the offset for every move in the chain', () => {
    const obj = spawnBox(rt, { x: 0, y: 0, rotate: 45 });
    rt.add({
      obj, type: 'move', to: { x: 0, y: 200 },
      orientation: 'local', delay: 0, duration: 1000, easingName: 'linear',
    });
    rt.add({
      obj, type: 'move', to: { x: 200, y: 200 },
      orientation: 'local', delay: 1000, duration: 1000, easingName: 'linear',
    });

    rt.seekAll(500);
    expect(obj.props.rotate).toBeCloseTo(135, 6);
    // 45 again, not 180: the offset applies once, not once per move.
    rt.seekAll(1500);
    expect(obj.props.rotate).toBeCloseTo(45, 6);
  });

  it('hands the second move its own heading on, not the first move plus it', () => {
    const obj = spawnBox(rt, { x: 0, y: 0, rotate: 0 });
    rt.add({
      obj, type: 'move', to: { x: 0, y: 200 },
      orientation: 'local', delay: 0, duration: 1000,
    });
    rt.add({
      obj, type: 'move', to: { x: 200, y: 200 },
      orientation: 'local', delay: 1000, duration: 1000,
    });
    const next = rt.add({ obj, type: 'rotate', to: { rotate: 300 }, delay: 2000, duration: 1000 });

    expect(rt.getAllAnimations().find(a => a.id === next.id)!.from.rotate).toBeCloseTo(0, 6);
  });

  it('is not thrown off by a rotation the object was already carrying', () => {
    // A rotate animation before an oriented move does not shift the heading:
    // the move owns the angle while it runs, measured from the drawn one.
    const obj = spawnBox(rt, { x: 0, y: 0, rotate: 0 });
    rt.add({ obj, type: 'rotate', to: { rotate: 120 }, delay: 0, duration: 1000 });
    rt.add({
      obj, type: 'move', to: { x: 200, y: 0 },
      orientation: 'local', delay: 1000, duration: 1000,
    });

    rt.seekAll(1500);
    expect(obj.props.rotate).toBeCloseTo(0, 6);
  });
});

describe('Runtime — move motion blur', () => {
  let rt: Runtime;
  beforeEach(() => { rt = makeRuntime(); });

  /** A straight move across the stage, blurred or not, at a linear pace. */
  function addMove(obj: SceneObject, motionBlur: boolean, motionBlurIntensity?: number) {
    return rt.add({
      obj,
      type: 'move',
      from: { x: 0, y: 0 },
      to: { x: 600, y: 0 },
      delay: 0,
      duration: 1000,
      easingName: 'linear',
      motionBlur,
      motionBlurIntensity,
    });
  }

  it('leaves an unblurred move drawing crisp', () => {
    const obj = spawnBox(rt, { x: 0, y: 0 });
    addMove(obj, false);

    rt.seekAll(500);
    expect(obj.props.motionSmear).toBeUndefined();
  });

  it('smears a blurred move along the way it is travelling', () => {
    const obj = spawnBox(rt, { x: 0, y: 0 });
    addMove(obj, true);

    rt.seekAll(500);
    // Rightwards, because the copies trail the negative of this and a sign
    // error would draw the trail in front of the object.
    expect(obj.props.motionSmear?.x).toBeGreaterThan(0);
    expect(obj.props.motionSmear?.y).toBeCloseTo(0, 6);
  });

  it('smears harder the higher the intensity', () => {
    const soft = spawnBox(rt, { x: 0, y: 0 });
    const hard = spawnBox(rt, { x: 0, y: 0 });
    addMove(soft, true, 20);
    addMove(hard, true, 80);

    rt.seekAll(500);
    expect(hard.props.motionSmear!.x).toBeGreaterThan(soft.props.motionSmear!.x);
  });

  it('follows the easing rather than the distance', () => {
    // An ease-out is at speed as it leaves and almost stopped as it lands, so
    // the same travel has to smear differently at the two ends. Deriving the
    // streak from the animation's own curve is what buys this.
    const obj = spawnBox(rt, { x: 0, y: 0 });
    rt.add({
      obj,
      type: 'move',
      from: { x: 0, y: 0 },
      to: { x: 600, y: 0 },
      delay: 0,
      duration: 1000,
      easingName: 'easeOutQuad',
      motionBlur: true,
    });

    rt.seekAll(100);
    const early = obj.props.motionSmear!.x;
    rt.seekAll(900);
    const late = obj.props.motionSmear!.x;
    expect(early).toBeGreaterThan(late);
  });

  it('lands crisp at the end of the move', () => {
    // A linear curve still has its full speed at the last instant, so without
    // the guard the object would stay streaked for the rest of the timeline.
    const obj = spawnBox(rt, { x: 0, y: 0 });
    addMove(obj, true);

    rt.seekAll(1000);
    expect(obj.props.motionSmear).toBeUndefined();
    rt.seekAll(5000);
    expect(obj.props.motionSmear).toBeUndefined();
  });

  it('clears a smear that has already been written', () => {
    // The blind spot in the case above: it seeks straight to the end from a
    // fresh runtime, so no smear was ever on the props to remove. Land in the
    // middle first and the removal is a real one — which the evaluator could
    // not express while it left the key out of the baseline instead of naming
    // it as absent, so a passing move stayed streaked for the rest of the
    // timeline.
    const obj = spawnBox(rt, { x: 0, y: 0 });
    addMove(obj, true);

    rt.seekAll(500);
    expect(obj.props.motionSmear).toBeDefined();

    rt.seekAll(5000);
    expect(obj.props.motionSmear).toBeUndefined();
  });

  it('stops smearing when the blur is turned off on an animation that already exists', () => {
    // The reported bug. The toggle writes the *animation*, and the smear is
    // derived — so with the key merely absent from the new frame rather than
    // present-and-undefined, the evaluated props compared equal to the frame
    // before, nothing was emitted, and the canvas kept the streak.
    const obj = spawnBox(rt, { x: 0, y: 0 });
    const anim = addMove(obj, true);

    rt.seekAll(500);
    expect(obj.props.motionSmear).toBeDefined();

    rt.updateAnimation(anim.id, { motionBlur: false });
    rt.seekAll(500);
    expect(obj.props.motionSmear).toBeUndefined();
  });

  it('draws nothing before the move starts', () => {
    const obj = spawnBox(rt, { x: 0, y: 0 });
    rt.add({
      obj,
      type: 'move',
      from: { x: 0, y: 0 },
      to: { x: 600, y: 0 },
      delay: 500,
      duration: 1000,
      easingName: 'linear',
      motionBlur: true,
    });

    rt.seekAll(200);
    expect(obj.props.motionSmear).toBeUndefined();
  });

  it('lets the later of two overlapping moves own the streak', () => {
    // The fold decides position last-writer-wins, so the second move is the one
    // that says where the object is. Adding the two smears would streak it
    // along a diagonal it never travelled.
    const obj = spawnBox(rt, { x: 0, y: 0 });
    addMove(obj, true);
    rt.add({
      obj,
      type: 'move',
      to: { x: 600, y: 600 },
      delay: 0,
      duration: 1000,
      easingName: 'linear',
      motionBlur: true,
    });

    rt.seekAll(500);
    expect(obj.props.motionSmear!.x).toBeCloseTo(0, 6);
    expect(obj.props.motionSmear!.y).toBeGreaterThan(0);
  });

  it('keeps the streak out of the document', () => {
    const obj = spawnBox(rt, { x: 0, y: 0 });
    addMove(obj, true);
    rt.seekAll(500);
    expect(obj.props.motionSmear).toBeDefined();

    const scene = rt.getState().scenes[0];
    expect(scene.objects[obj.id].props).not.toHaveProperty('motionSmear');
  });

  it('carries the settings through a save and reload', () => {
    const obj = spawnBox(rt, { x: 0, y: 0 });
    addMove(obj, true, 70);

    const restored = makeRuntime();
    restored.setState(rt.getState());
    const anim = restored.getAllAnimations()[0];
    expect(anim.motionBlur).toBe(true);
    expect(anim.motionBlurIntensity).toBe(70);
  });
});

describe('Runtime — compound movements carry the move behaviours', () => {
  let rt: Runtime;
  beforeEach(() => { rt = makeRuntime(); });

  /**
   * The three animation types a `move` grew out of. They are still what most
   * saved projects hold, and the engine reads `orientation` and `motionBlur`
   * off whatever it finds them on rather than off the type — these pin that.
   */

  it('turns a waypoints animation to face the leg it is walking', () => {
    const obj = spawnBox(rt, { x: 0, y: 0, rotate: 0 });
    rt.add({
      obj,
      type: 'waypoints',
      waypoints: [{ x: 0, y: 0 }, { x: 400, y: 0 }],
      delay: 0,
      duration: 1000,
      easingName: 'linear',
      orientation: 'local',
    });

    rt.seekAll(500);
    expect(obj.props.rotate).toBeCloseTo(0, 6);
    expect(obj.props.x).toBeCloseTo(200, 6);
  });

  it('turns a bezier animation onto its own tangent', () => {
    const obj = spawnBox(rt, { x: 0, y: 0, rotate: 0 });
    rt.add({
      obj,
      type: 'bezier',
      bezier: [{ x: 0, y: 0 }, { x: 0, y: 200 }, { x: 0, y: 400 }, { x: 0, y: 600 }],
      delay: 0,
      duration: 1000,
      easingName: 'linear',
      orientation: 'local',
    });

    rt.seekAll(500);
    // Straight down the y axis, which is 90 degrees from the drawn angle.
    expect(obj.props.rotate).toBeCloseTo(90, 6);
  });

  it('smears a blurred direct animation along its travel', () => {
    const obj = spawnBox(rt, { x: 0, y: 0 });
    rt.add({
      obj,
      type: 'direct',
      from: { x: 0, y: 0 },
      to: { x: 600, y: 0 },
      delay: 0,
      duration: 1000,
      easingName: 'linear',
      motionBlur: true,
    });

    rt.seekAll(500);
    expect(obj.props.motionSmear!.x).toBeGreaterThan(0);
    expect(obj.props.motionSmear!.y).toBeCloseTo(0, 6);
  });

  it('smears a blurred waypoints animation along the leg it is on', () => {
    // A polyline changes direction partway, and the streak has to follow the
    // leg rather than the straight line between the ends.
    const obj = spawnBox(rt, { x: 0, y: 0 });
    rt.add({
      obj,
      type: 'waypoints',
      waypoints: [{ x: 0, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 400 }],
      delay: 0,
      duration: 1000,
      easingName: 'linear',
      motionBlur: true,
    });

    rt.seekAll(200);
    expect(obj.props.motionSmear!.x).toBeGreaterThan(0);
    expect(obj.props.motionSmear!.y).toBeCloseTo(0, 6);

    rt.seekAll(800);
    expect(obj.props.motionSmear!.x).toBeCloseTo(0, 6);
    expect(obj.props.motionSmear!.y).toBeGreaterThan(0);
  });
});

describe('Runtime — a document from a later release', () => {
  it('carries a scene field it has no reader for through a round trip', () => {
    // The runtime rebuilds a scene from named fields — it holds maps, not the
    // record on disk — so unlike an object's props a scene cannot simply keep
    // what it was not expecting. Without the leftovers bag, opening a newer
    // project in this build and saving deletes whatever that release added.
    const rt = makeRuntime();
    const scene = rt.getState().scenes[0];

    rt.setState({
      scenes: [{ ...scene, sceneFps: 48 } as typeof scene],
      activeSceneId: scene.id,
    });

    const saved = rt.getState().scenes[0] as typeof scene & { sceneFps?: number };
    expect(saved.sceneFps).toBe(48);
  });

  it('lets a field it does understand win over a stale leftover', () => {
    // The bag is spread underneath the record, so renaming a scene after load
    // cannot be undone by something the bag happened to be holding.
    const rt = makeRuntime();
    const scene = rt.getState().scenes[0];

    rt.setState({
      scenes: [{ ...scene, name: 'From the file' } as typeof scene],
      activeSceneId: scene.id,
    });
    rt.updateScene(scene.id, { name: 'Renamed here' });

    expect(rt.getState().scenes[0].name).toBe('Renamed here');
  });
});

describe('Runtime — where playback records that it stopped', () => {
  it('records the position it is given rather than its own clock', () => {
    // This loop switches itself off once the last animation is over, which on a
    // scene with a static tail is well before the playhead reaches the end.
    // `playOffset` was left behind at that earlier moment, and every edit
    // re-evaluates at it — so the next property change after a play-through
    // snapped the scene backwards while the ruler stayed put.
    const rt = makeRuntime();
    const obj = spawnBox(rt, { x: 0, y: 0 });
    const anim = rt.add({
      obj,
      type: 'move',
      from: { x: 0, y: 0 },
      to: { x: 1000, y: 0 },
      delay: 0,
      duration: 10000,
      easingName: 'linear',
    });

    rt.seekAll(3000);
    expect(obj.props.x).toBeCloseTo(300, 6);

    // Playback ended with the playhead at 9000, wherever this clock had got to.
    rt.pauseAll(9000);

    // `updateAnimation` re-evaluates at "now", which is the reading in
    // question. Given 9000, the object must be where 9000 puts it — not back
    // at 3000, which is what reading the internal clock produced.
    rt.updateAnimation(anim.id, { name: 'renamed' });
    expect(obj.props.x).toBeCloseTo(900, 6);
  });
});

describe('Runtime — a time that is not a number', () => {
  /**
   * The clock is cumulative: every read adds to `playOffset` rather than
   * recomputing it, so one non-finite time makes it NaN for the rest of the
   * session and every object's frame with it.
   */
  const NOT_TIMES = [NaN, Infinity, -Infinity];

  it.each(NOT_TIMES)('leaves the playhead where it was on seekAll(%s)', bad => {
    const rt = makeRuntime();
    const obj = spawnBox(rt, { x: 0 });
    rt.add({ obj, type: 'move', to: { x: 300 }, delay: 0, duration: 1000 });

    rt.seekAll(500);
    const held = rt.getAllObjects()[0].props.x;
    expect(held).toBeCloseTo(150, 6);

    rt.seekAll(bad);

    expect(rt.getAllObjects()[0].props.x).toBeCloseTo(held as number, 6);
  });

  it('still moves the playhead for a real time after refusing one', () => {
    const rt = makeRuntime();
    const obj = spawnBox(rt, { x: 0 });
    rt.add({ obj, type: 'move', to: { x: 300 }, delay: 0, duration: 1000 });

    rt.seekAll(NaN);
    rt.seekAll(1000);

    expect(rt.getAllObjects()[0].props.x).toBeCloseTo(300, 6);
  });

  it.each(NOT_TIMES)('refuses resumeAll(%s) rather than poisoning the clock', bad => {
    const rt = makeRuntime();
    const obj = spawnBox(rt, { x: 0 });
    rt.add({ obj, type: 'move', to: { x: 300 }, delay: 0, duration: 1000 });
    rt.seekAll(500);

    rt.resumeAll(bad);
    rt.seekAll(1000);

    expect(rt.getAllObjects()[0].props.x).toBeCloseTo(300, 6);
  });
});

describe('Runtime — a gesture that is not a number', () => {
  it('refuses a non-finite delta rather than committing it', () => {
    // NaN satisfies both `!== undefined` and `!== 0`, so it counted as a real
    // change and `updateAuthored` wrote it to `baseProps` — which is what the
    // project file is written from.
    const rt = makeRuntime();
    const obj = spawnBox(rt, { x: 10, y: 20 });

    expect(rt.transformObject(obj.id, [{ key: 'x', delta: NaN }])).toBeNull();
    expect(rt.getObject(obj.id)!.props.x).toBe(10);
  });

  it('refuses a non-finite factor', () => {
    const rt = makeRuntime();
    const obj = spawnBox(rt, { x: 10, width: 100 });

    expect(rt.transformObject(obj.id, [{ key: 'width', factor: Infinity }])).toBeNull();
    expect(rt.getObject(obj.id)!.props.width).toBe(100);
  });

  it('still applies a real delta alongside a refused one', () => {
    const rt = makeRuntime();
    const obj = spawnBox(rt, { x: 10, y: 20 });

    rt.transformObject(obj.id, [{ key: 'x', delta: 5 }, { key: 'y', delta: NaN }]);

    expect(rt.getObject(obj.id)!.props.x).toBe(15);
    expect(rt.getObject(obj.id)!.props.y).toBe(20);
  });
});

describe('Runtime — a property name the document chose', () => {
  it('does not resolve an animation key through the prototype chain', () => {
    // `Object.keys` gives own keys, so a key literally named `toString`
    // survives into the interpolation — where `anim.from['toString']` resolved
    // to the inherited function, which is `!== undefined` and so satisfied a
    // step written to fall through it.
    const rt = makeRuntime();
    const obj = spawnBox(rt, { x: 0 });
    rt.add({
      obj,
      type: 'move',
      to: { toString: 5 } as unknown as Record<string, number>,
      delay: 0,
      duration: 1000,
    });

    rt.seekAll(500);

    const props = rt.getObject(obj.id)!.props as unknown as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(props, 'toString')).toBe(false);
    expect(typeof props.toString).toBe('function');
  });
});

describe('Runtime — the fold invents no property nobody set', () => {
  it('leaves a size-only circle without a width', () => {
    // The fold used to seed every animated object with the whole defaults
    // table, so a circle that carries only a `size` came out of an evaluation
    // holding `width: 100` — a number nobody typed. `props` is what the file is
    // written from, so it outlived the animation and overrode the authored size
    // on the next open.
    const rt = makeRuntime();
    const circle = rt.spawn('circle', { x: 0, y: 0, size: 250 });
    rt.add({ obj: circle, type: 'opacity', to: { opacity: 0 }, delay: 0, duration: 1000 });

    rt.seekAll(500);

    const after = rt.getObject(circle.id)!;
    expect(after.props.width).toBeUndefined();
    expect(after.props.height).toBeUndefined();
    expect(after.props.size).toBe(250);
  });

  it('keeps the invented property out of the saved document', () => {
    const rt = makeRuntime();
    const circle = rt.spawn('circle', { x: 0, y: 0, size: 250 });
    rt.add({ obj: circle, type: 'opacity', to: { opacity: 0 }, delay: 0, duration: 1000 });
    rt.seekAll(500);

    const saved = JSON.parse(JSON.stringify(rt.getState()));

    expect(saved.scenes[0].objects[circle.id].props.width).toBeUndefined();
    expect(saved.scenes[0].objects[circle.id].props.size).toBe(250);
  });

  it('still gives an animated property somewhere to return to', () => {
    // What the seeding is actually for. At a frame where the animation is not
    // eligible, nothing writes the key — so without a resting default the
    // object keeps the last value that animation gave it.
    const rt = makeRuntime();
    const box = spawnBox(rt);
    delete (box.props as unknown as Record<string, unknown>).opacity;
    delete (box.baseProps as unknown as Record<string, unknown>).opacity;
    rt.add({ obj: box, type: 'opacity', to: { opacity: 0 }, delay: 500, duration: 500 });

    rt.seekAll(750);
    expect(rt.getObject(box.id)!.props.opacity).toBeCloseTo(0.5, 6);

    rt.seekAll(100);
    expect(rt.getObject(box.id)!.props.opacity).toBe(1);
  });

  it('starts an animation naming an absent property from its default', () => {
    // Unchanged by the narrowing: the from/to resolution reaches the same
    // table by its own route, so what this interpolates from did not move.
    const rt = makeRuntime();
    const circle = rt.spawn('circle', { x: 0, y: 0, size: 250 });
    rt.add({ obj: circle, type: 'scale', to: { width: 200 }, delay: 0, duration: 1000 });

    rt.seekAll(500);

    expect(rt.getObject(circle.id)!.props.width).toBeCloseTo(150, 6);
  });
});

describe('Runtime — what an animation leaves behind when it is deleted', () => {
  it('takes a property the object never authored with it', () => {
    // `update` merges, so a key an animation named but the baseline never had
    // outlived the animation. `getEllipseRadii` reads width ahead of size, so
    // the circle stayed at the animated width, the size field stopped doing
    // anything, and the file was written that way.
    const rt = makeRuntime();
    const circle = rt.spawn('circle', { x: 0, y: 0, size: 100 });
    const anim = rt.add({
      obj: circle, type: 'scale', to: { width: 300, height: 300 }, delay: 0, duration: 1000,
    });
    rt.seekAll(1000);
    expect(rt.getObject(circle.id)!.props.width).toBeCloseTo(300, 6);

    rt.removeAnimation(anim.id);

    const after = rt.getObject(circle.id)!;
    expect(after.props.width).toBeUndefined();
    expect(after.props.height).toBeUndefined();
    expect(after.props.size).toBe(100);
  });

  it('leaves the authored properties exactly as they were', () => {
    // The clear must take only what the baseline does not name.
    const rt = makeRuntime();
    const box = spawnBox(rt, { x: 40, y: 60, width: 120, height: 80, opacity: 0.75 });
    const anim = rt.add({ obj: box, type: 'move', to: { x: 500 }, delay: 0, duration: 1000 });
    rt.seekAll(1000);

    rt.removeAnimation(anim.id);

    const after = rt.getObject(box.id)!;
    expect(after.props.x).toBe(40);
    expect(after.props.y).toBe(60);
    expect(after.props.width).toBe(120);
    expect(after.props.height).toBe(80);
    expect(after.props.opacity).toBe(0.75);
  });

  it('leaves the frame alone while another animation still drives it', () => {
    // The clear is safe only because nothing animates the object any more.
    const rt = makeRuntime();
    const circle = rt.spawn('circle', { x: 0, y: 0, size: 100 });
    const resize = rt.add({
      obj: circle, type: 'scale', to: { width: 300 }, delay: 0, duration: 1000,
    });
    rt.add({ obj: circle, type: 'opacity', to: { opacity: 0 }, delay: 0, duration: 1000 });
    rt.seekAll(1000);

    rt.removeAnimation(resize.id);

    // Evaluation still owns this object, so the frame is its business — but the
    // width the deleted animation drove is no longer named by anything.
    expect(rt.getObject(circle.id)!.props.size).toBe(100);
  });

  it('keeps the invented key out of the saved document', () => {
    const rt = makeRuntime();
    const circle = rt.spawn('circle', { x: 0, y: 0, size: 100 });
    const anim = rt.add({
      obj: circle, type: 'scale', to: { width: 300 }, delay: 0, duration: 1000,
    });
    rt.seekAll(1000);
    rt.removeAnimation(anim.id);

    const saved = JSON.parse(JSON.stringify(rt.getState()));

    expect(saved.scenes[0].objects[circle.id].props.width).toBeUndefined();
    expect(saved.scenes[0].objects[circle.id].props.size).toBe(100);
  });
});

describe('Runtime — loading a document announces what it replaces', () => {
  it('reports the objects of every scene, not just the active one', () => {
    // `remove` works through the active scene's map and `scenes.clear()` drops
    // the rest without a word, so the editor was never told the other scenes'
    // objects had gone — and the sync manager kept a Konva node registered
    // under each of their ids, with the decoded image behind it, for the
    // window's life.
    const rt = makeRuntime();
    const inFirst = spawnBox(rt).id;
    const second = rt.addScene({ name: 'Scene 2' });
    rt.setActiveScene(second.id);
    const inSecond = spawnBox(rt).id;

    const announced: string[] = [];
    rt.onObjectRemoved(({ id }) => announced.push(id));

    rt.setState({ scenes: [], activeSceneId: '' });

    expect(announced).toContain(inFirst);
    expect(announced).toContain(inSecond);
  });

  it('announces an object in a scene that is not active at the time', () => {
    const rt = makeRuntime();
    const second = rt.addScene({ name: 'Scene 2' });
    rt.setActiveScene(second.id);
    const inSecond = spawnBox(rt).id;
    // Back to the first, so the object above is in a background scene.
    rt.setActiveScene(rt.getScenes()[0].id);

    const announced: string[] = [];
    rt.onObjectRemoved(({ id }) => announced.push(id));

    rt.setState({ scenes: [], activeSceneId: '' });

    expect(announced).toContain(inSecond);
  });
});

describe('Runtime — a property an animation releases', () => {
  it('returns a key the defaults table knows', () => {
    const rt = makeRuntime();
    const obj = spawnBox(rt);
    rt.add({ obj, type: 'skew', from: { skewX: 10 }, to: { skewX: 40 }, delay: 2000, duration: 1000 });

    rt.seekAll(2500);
    expect(rt.getObject(obj.id)!.props.skewX).toBeGreaterThan(10);

    rt.seekAll(0);
    expect(rt.getObject(obj.id)!.props.skewX).toBe(0);
  });

  it('returns a 3D angle, which the tilt needs as much as the skews do', () => {
    // The same claim as above for `rotateX`: without it in the defaults table an
    // object driven into a tilt would never come back out of one.
    const rt = makeRuntime();
    const obj = spawnBox(rt);
    rt.add({
      obj, type: 'rotate3d',
      from: { rotateX: 0, rotateY: 0 },
      to: { rotateX: 60, rotateY: -30 },
      delay: 2000, duration: 1000,
    });

    rt.seekAll(2500);
    expect(rt.getObject(obj.id)!.props.rotateX).toBeGreaterThan(0);
    expect(rt.getObject(obj.id)!.props.rotateY).toBeLessThan(0);

    rt.seekAll(0);
    expect(rt.getObject(obj.id)!.props.rotateX).toBe(0);
    expect(rt.getObject(obj.id)!.props.rotateY).toBe(0);
  });

  it('returns a key the defaults table has never heard of', () => {
    // The seeding covers a driven key by looking it up in the defaults table,
    // and the object's own authored bag covers the rest — but a key in neither
    // is covered by neither. `color` is deliberately absent from the table, and
    // an object that never had one has nothing authored either, so at a frame
    // where the animation is not eligible nothing writes the key and the object
    // keeps the last colour that animation gave it. `props` is what the file is
    // written from, so it is saved that way.
    const rt = makeRuntime();
    const obj = spawnBox(rt);
    rt.add({ obj, type: 'color', from: { color: '#ff0000' }, to: { color: '#00ff00' }, delay: 2000, duration: 1000 });

    rt.seekAll(2500);
    expect(rt.getObject(obj.id)!.props.color).toBeDefined();

    rt.seekAll(0);
    expect(rt.getObject(obj.id)!.props.color).toBeUndefined();
  });

  it('returns it to what the object authored, where it authored one', () => {
    const rt = makeRuntime();
    const obj = spawnBox(rt, { color: '#0000ff' });
    rt.add({ obj, type: 'color', from: { color: '#ff0000' }, to: { color: '#00ff00' }, delay: 2000, duration: 1000 });

    rt.seekAll(2500);
    rt.seekAll(0);

    expect(rt.getObject(obj.id)!.props.color).toBe('#0000ff');
  });
});

describe('Runtime — playing moves the whole document, like seeking', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('advances a scene the user is not looking at during playback', () => {
    // A seek has always walked every scene and says why; the playback loop
    // evaluated the active one alone, so a play-through left every other scene
    // frozen at the frame the play started from. Nothing paints a background
    // scene — but that stale frame is what the file is written from and what a
    // scene switch arrives in.
    const clock = installFrameClock();
    const rt = makeRuntime();

    const background = rt.addScene({ name: 'Scene 2' });
    rt.setActiveScene(background.id);
    const hidden = spawnBox(rt, { x: 0 });
    rt.add({ obj: hidden, type: 'move', to: { x: 200 }, delay: 0, duration: 1000 });

    rt.setActiveScene(rt.getScenes()[0].id);
    const watched = spawnBox(rt, { x: 0 });
    rt.add({ obj: watched, type: 'move', to: { x: 400 }, delay: 0, duration: 1000 });

    rt.resumeAll(0);
    clock.step(500);

    // The scene on screen advanced...
    expect(rt.getObject(watched.id)!.props.x).toBeCloseTo(200, 0);

    // ...and so did the one that is not.
    rt.setActiveScene(background.id);
    expect(rt.getObject(hidden.id)!.props.x).toBeCloseTo(100, 0);
  });

  it('keeps advancing every scene until the scene being watched has ended', () => {
    // The loop asked the *active* scene when to stop while stepping all of
    // them, so a scene whose content outlives the one on screen froze at the
    // moment the watched one ran out. Nothing paints it, but that frozen frame
    // is what the file is written from and what a scene switch arrives in.
    const clock = installFrameClock();
    const rt = makeRuntime();

    const background = rt.addScene({ name: 'Scene 2' });
    rt.setActiveScene(background.id);
    const hidden = spawnBox(rt, { x: 0 });
    rt.add({ obj: hidden, type: 'move', to: { x: 800 }, delay: 0, duration: 8000 });

    rt.setActiveScene(rt.getScenes()[0].id);
    const watched = spawnBox(rt, { x: 0 });
    rt.add({ obj: watched, type: 'move', to: { x: 200 }, delay: 0, duration: 2000 });

    rt.resumeAll(0);
    for (let i = 0; i < 10; i++) clock.step(500);

    rt.setActiveScene(background.id);
    expect(rt.getObject(hidden.id)!.props.x).toBeCloseTo(500, 0);
  });

  it('stops when the scene does, not when its last animation does', () => {
    // The playhead runs to the end of the scene; the loop stopped at the last
    // animation. Everything between the two was a window where the runtime
    // believed one time and the transport another.
    const clock = installFrameClock();
    const rt = makeRuntime();
    rt.updateScene(rt.getActiveSceneId(), { duration: 5000 });

    const obj = spawnBox(rt, { x: 0 });
    rt.add({ obj, type: 'move', to: { x: 100 }, delay: 0, duration: 1000 });

    rt.resumeAll(0);
    for (let i = 0; i < 6; i++) clock.step(500);

    expect(rt.getPlayheadTime()).toBeCloseTo(3000, 0);
  });
});

describe('Runtime — propsAt answers without going there', () => {
    it('agrees with a real seek, at every moment of an eased animation', () => {
        // The cross-check that makes this safe to use instead of seeking. A
        // second implementation of the fold would have to reproduce the easing,
        // the delay and duration semantics and the order overlapping animations
        // resolve in — and the moment it drifted, an exported fade would differ
        // from the previewed one with nothing to say why. This asks the
        // evaluator itself, and proves it.
        const rt = makeRuntime();
        const obj = spawnBox(rt, { volume: 1 });
        rt.add({ obj, type: 'volume', from: { volume: 1 }, to: { volume: 0 }, delay: 500, duration: 1000, easingName: 'easeInOutExpo' });

        for (const time of [0, 250, 500, 750, 1000, 1250, 1500, 2000]) {
            const withoutSeeking = rt.propsAt(time, obj.id)?.volume;
            rt.seekAll(time);
            expect(withoutSeeking).toBeCloseTo(rt.getObject(obj.id)!.props.volume as number, 9);
        }
    });

    it('leaves the document where it was', () => {
        const rt = makeRuntime();
        const obj = spawnBox(rt, { x: 0 });
        rt.add({ obj, type: 'move', from: { x: 0 }, to: { x: 400 }, delay: 0, duration: 1000 });
        rt.seekAll(0);

        rt.propsAt(900, obj.id);

        expect(rt.getObject(obj.id)!.props.x).toBe(0);
    });

    it('answers for an object in a scene the user is not standing in', () => {
        const rt = makeRuntime();
        const background = rt.addScene({ name: 'Scene 2' });
        rt.setActiveScene(background.id);
        const hidden = spawnBox(rt, { volume: 1 });
        rt.add({ obj: hidden, type: 'volume', from: { volume: 1 }, to: { volume: 0 }, delay: 0, duration: 1000 });
        rt.setActiveScene(rt.getScenes()[0].id);

        expect(rt.propsAt(500, hidden.id)?.volume).toBeCloseTo(0.5, 1);
    });

    it('answers with nothing for an object that is not there', () => {
        expect(makeRuntime().propsAt(0, 'no-such-object')).toBeUndefined();
    });
});

describe('a group pivot follows what the group holds', () => {
  let rt: Runtime;
  beforeEach(() => { rt = makeRuntime(); });

  /** Two squares side by side, wrapped in a group centred on them. */
  function groupOfTwo() {
    const left = spawnBox(rt, { x: 0, y: 0, width: 100, height: 100 });
    const right = spawnBox(rt, { x: 200, y: 0, width: 100, height: 100 });
    const group = rt.spawn('group', {
      x: 100, y: 0, pivotX: 100, pivotY: 0, rotate: 0, scale: 1, scaleX: 1, scaleY: 1,
    });
    for (const member of [left, right]) {
      rt.updateAuthored(member, { groupId: group.id });
    }
    return { left, right, group };
  }

  /** Where a point in the group's own child space lands on the stage. */
  const drawnAt = (group: SceneObject, point: { x: number; y: number }) =>
    applyMatrix(composeGroupMatrix(group.baseProps ?? group.props), point);

  it('starts on the middle of its members', () => {
    const { group } = groupOfTwo();
    expect(group.baseProps?.pivotX).toBe(100);
    expect(group.baseProps?.pivotY).toBe(0);
  });

  it('follows a member that moves inside it', () => {
    // The reported bug: the pivot was set once, at creation, and the centre on
    // screen then walked away from the centre the group turned about.
    const { right, group } = groupOfTwo();

    rt.transformObject(right.id, [{ key: 'x', delta: 100 }]);

    // Members now span 0..400, so the middle is 200.
    expect(group.baseProps?.pivotX).toBe(150);
    expect(group.baseProps?.pivotY).toBe(0);
  });

  it('moves nothing on screen when it recentres', () => {
    // A change of reference point, not of placement. Without `renormalisePivot`
    // the group would jump by however far the pivot travelled.
    const { right, group } = groupOfTwo();
    const probe = { x: 0, y: 0 };
    const before = drawnAt(group, probe);

    rt.transformObject(right.id, [{ key: 'x', delta: 100 }]);

    const after = drawnAt(group, probe);
    expect(after.x).toBeCloseTo(before.x, 9);
    expect(after.y).toBeCloseTo(before.y, 9);
  });

  it('holds still on screen when the group is rotated', () => {
    // The case `renormalisePivot` was written for: a transformer writes
    // rotation and position and never the pivot, so recentring afterwards has
    // to carry the position with it.
    const { right, group } = groupOfTwo();
    rt.updateAuthored(group, { rotate: 30 });
    const probe = { x: 250, y: 60 };
    const before = drawnAt(group, probe);

    rt.transformObject(right.id, [{ key: 'x', delta: 100 }]);

    const after = drawnAt(group, probe);
    expect(after.x).toBeCloseTo(before.x, 9);
    expect(after.y).toBeCloseTo(before.y, 9);
  });

  it('does not recentre when the group itself moves', () => {
    // Its members do not move in its own frame, so the centre it turns about
    // is exactly where it was.
    const { group } = groupOfTwo();

    rt.transformObject(group.id, [{ key: 'x', delta: 500 }]);

    expect(group.baseProps?.pivotX).toBe(100);
  });

  it('leaves a group holding nothing drawable alone', () => {
    // The empty bounds are the origin, and recentring on them would drag the
    // group there.
    const group = rt.spawn('group', { x: 40, y: 60, pivotX: 40, pivotY: 60 });
    const audio = rt.spawn('audio', { x: 900, y: 900 });
    rt.updateAuthored(audio, { groupId: group.id });

    expect(group.baseProps?.pivotX).toBe(40);
    expect(group.baseProps?.pivotY).toBe(60);
  });

  it('puts the pivot back when the move is undone', () => {
    // Derived rather than recorded: the undo runs the members back through the
    // same funnel and the pivot is recomputed from what is there afterwards.
    const { right, group } = groupOfTwo();

    const snapshot = rt.transformObject(right.id, [{ key: 'x', delta: 100 }]);
    expect(group.baseProps?.pivotX).toBe(150);

    rt.restorePosition(snapshot!, 0);
    expect(group.baseProps?.pivotX).toBe(100);
  });
});

describe('Runtime — group scale animation', () => {
  it('animates group scale and updates scaleX and scaleY in sync', () => {
    const rt = makeRuntime();
    const group = rt.spawn('group', {
      x: 100,
      y: 100,
      pivotX: 100,
      pivotY: 100,
      scale: 1,
      scaleX: 1,
      scaleY: 1,
    });
    const box = rt.spawn('box', { x: 100, y: 100, width: 40, height: 40 });
    rt.updateAuthored(box, { groupId: group.id });

    rt.add({
      obj: group,
      type: 'scale',
      from: { scale: 1 },
      to: { scale: 2 },
      delay: 0,
      duration: 1000,
    });

    rt.seekAll(0);
    expect(group.props.scale).toBeCloseTo(1, 6);
    expect(group.props.scaleX).toBeCloseTo(1, 6);
    expect(group.props.scaleY).toBeCloseTo(1, 6);

    rt.seekAll(500);
    expect(group.props.scale).toBeCloseTo(1.5, 6);
    expect(group.props.scaleX).toBeCloseTo(1.5, 6);
    expect(group.props.scaleY).toBeCloseTo(1.5, 6);

    rt.seekAll(1000);
    expect(group.props.scale).toBeCloseTo(2, 6);
    expect(group.props.scaleX).toBeCloseTo(2, 6);
    expect(group.props.scaleY).toBeCloseTo(2, 6);
  });
});

describe('Runtime — keyframed animations (0 duration) snap to final state', () => {
  let rt: Runtime;
  let obj: SceneObject;

  beforeEach(() => {
    rt = makeRuntime();
    obj = spawnBox(rt, {
      x: 0,
      y: 0,
      scale: 1,
      rotate: 0,
      opacity: 1,
      width: 100,
      height: 100,
      color: '#ffffff',
      shadow: false,
      display: true,
      cornerRadius: 0,
      stroke: false,
      skewX: 0,
      skewY: 0,
      rotateX: 0,
      rotateY: 0,
      blur: 0,
    });
  });

  it('snaps keyframes at delay = 0 immediately at the start of the timeline', () => {
    rt.add({ obj, type: 'scale', to: { scale: 2.5 }, delay: 0, duration: 0 });
    rt.add({ obj, type: 'rotate', to: { rotate: 90 }, delay: 0, duration: 0 });
    rt.add({ obj, type: 'opacity', to: { opacity: 0.4 }, delay: 0, duration: 0 });
    rt.add({ obj, type: 'color', to: { color: '#ff0000' }, delay: 0, duration: 0 });
    rt.add({ obj, type: 'resize', to: { width: 300, height: 200 }, delay: 0, duration: 0 });
    rt.add({ obj, type: 'cornerRadius', to: { cornerRadius: 20 }, delay: 0, duration: 0 });
    rt.add({ obj, type: 'skew', to: { skewX: 15, skewY: -10 }, delay: 0, duration: 0 });

    rt.seekAll(0);
    const props = rt.getObject(obj.id)!.props;
    expect(props.scale).toBe(2.5);
    expect(props.scaleX).toBe(2.5);
    expect(props.scaleY).toBe(2.5);
    expect(props.rotate).toBe(90);
    expect(props.opacity).toBe(0.4);
    expect(props.color).toBe('#ff0000');
    expect(props.width).toBe(300);
    expect(props.height).toBe(200);
    expect(props.cornerRadius).toBe(20);
    expect(props.skewX).toBe(15);
    expect(props.skewY).toBe(-10);
  });

  it('snaps keyframes at delay > 0 to final state without interpolation when reached during playtime', () => {
    rt.add({ obj, type: 'scale', to: { scale: 3 }, delay: 400, duration: 0 });
    rt.add({ obj, type: 'rotate', to: { rotate: 180 }, delay: 400, duration: 0 });
    rt.add({ obj, type: 'blur', to: { blur: 12 }, delay: 400, duration: 0 });

    // Before keyframe time
    rt.seekAll(0);
    expect(rt.getObject(obj.id)!.props.scale).toBe(1);
    expect(rt.getObject(obj.id)!.props.rotate).toBe(0);
    expect(rt.getObject(obj.id)!.props.blur).toBe(0);

    rt.seekAll(399);
    expect(rt.getObject(obj.id)!.props.scale).toBe(1);
    expect(rt.getObject(obj.id)!.props.rotate).toBe(0);
    expect(rt.getObject(obj.id)!.props.blur).toBe(0);

    // At keyframe time: snaps immediately to final value
    rt.seekAll(400);
    expect(rt.getObject(obj.id)!.props.scale).toBe(3);
    expect(rt.getObject(obj.id)!.props.rotate).toBe(180);
    expect(rt.getObject(obj.id)!.props.blur).toBe(12);

    // After keyframe time: remains snapped to final value
    rt.seekAll(1000);
    expect(rt.getObject(obj.id)!.props.scale).toBe(3);
    expect(rt.getObject(obj.id)!.props.rotate).toBe(180);
    expect(rt.getObject(obj.id)!.props.blur).toBe(12);
  });

  it('chains subsequent animations off keyframe final state', () => {
    // Keyframe at 0 sets scale to 2
    rt.add({ obj, type: 'scale', to: { scale: 2 }, delay: 0, duration: 0 });
    // Subsequent animated scale from 2 to 4 starting at 500ms
    rt.add({ obj, type: 'scale', to: { scale: 4 }, delay: 500, duration: 500 });

    rt.seekAll(0);
    expect(rt.getObject(obj.id)!.props.scale).toBe(2);

    rt.seekAll(250);
    expect(rt.getObject(obj.id)!.props.scale).toBe(2);

    rt.seekAll(750);
    expect(rt.getObject(obj.id)!.props.scale).toBeCloseTo(3, 5);

    rt.seekAll(1000);
    expect(rt.getObject(obj.id)!.props.scale).toBe(4);
  });
});

