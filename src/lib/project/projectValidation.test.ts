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
import {
  validateRuntimeState,
  validateProjectSettings,
  validateProjectFile,
} from './projectValidation';
import { OBJECT_TYPES } from '@/engine/Types';

/** Minimal well-formed scene used as the baseline for negative cases. */
function validScene() {
  return {
    objects: {
      a1: { id: 'a1', type: 'box', props: { x: 0, y: 0, width: 10, height: 10 } },
    },
    animations: [
      { id: 'an1', objId: 'a1', type: 'move', from: {}, to: {}, delay: 0, duration: 1000 },
    ],
    paths: {},
  };
}

describe('validateRuntimeState — acceptance', () => {
  it('accepts a well-formed scene', () => {
    expect(validateRuntimeState(validScene()).valid).toBe(true);
  });

  it('accepts a scene with no animations', () => {
    const scene = validScene();
    delete (scene as Record<string, unknown>).animations;
    expect(validateRuntimeState(scene).valid).toBe(true);
  });

  // Driven by the engine's own list rather than a copy of it, so a new object
  // type is covered the moment it is added. A hardcoded list here would pass
  // while the feature it was meant to protect silently broke.
  it.each([...OBJECT_TYPES])('accepts object type "%s"', (type) => {
    const scene = validScene();
    scene.objects.a1.type = type;
    expect(validateRuntimeState(scene).valid).toBe(true);
  });

  it('accepts every type the engine declares, with none missed', () => {
    expect(OBJECT_TYPES.length).toBeGreaterThan(0);
    for (const type of OBJECT_TYPES) {
      const scene = validScene();
      scene.objects.a1.type = type;
      expect(validateRuntimeState(scene).valid, `engine declares "${type}"`).toBe(true);
    }
  });
});

describe('validateRuntimeState — structural rejection', () => {
  it('rejects a non-object payload', () => {
    expect(validateRuntimeState(null).valid).toBe(false);
    expect(validateRuntimeState('scene').valid).toBe(false);
    expect(validateRuntimeState([]).valid).toBe(false);
  });

  it('rejects a scene with no object map', () => {
    const scene = validScene();
    delete (scene as Record<string, unknown>).objects;
    expect(validateRuntimeState(scene).valid).toBe(false);
  });

  it('accepts a scene carrying the layer fields an old document has', () => {
    // Neither is read any more — stacking is the order of `objects` — so a
    // project written before they were dropped has to open, not be refused.
    const scene = { ...validScene(), layers: [0, 3] } as Record<string, unknown>;
    (scene.objects as Record<string, Record<string, unknown>>).a1.layer = 3;

    expect(validateRuntimeState(scene).valid).toBe(true);
  });
});

describe('validateRuntimeState — type confusion', () => {
  it('rejects an unknown object type', () => {
    const scene = validScene();
    scene.objects.a1.type = 'executable';
    const result = validateRuntimeState(scene);
    expect(result.valid).toBe(false);
    expect(result.errors[0]).toContain('unknown type');
  });

  it('rejects an object with no property set', () => {
    const scene = validScene();
    delete (scene.objects.a1 as Record<string, unknown>).props;
    expect(validateRuntimeState(scene).valid).toBe(false);
  });

});

describe('validateRuntimeState — animation constraints', () => {
  it('accepts an animation referencing a non-existent object', () => {
    // Repaired rather than refused. `migrateScene` drops it and reports the
    // count, the same answer the parent-chain repair has always given a
    // dangling reference — refusing to open the project over one orphaned
    // animation was the harsher of the two.
    const scene = validScene();
    scene.animations[0].objId = 'ghost';
    expect(validateRuntimeState(scene).valid).toBe(true);
  });

  it('rejects an animation whose target is not named at all', () => {
    const scene = validScene();
    (scene.animations[0] as Record<string, unknown>).objId = 42;
    expect(validateRuntimeState(scene).valid).toBe(false);
  });

  it('rejects a negative delay', () => {
    const scene = validScene();
    scene.animations[0].delay = -1000;
    expect(validateRuntimeState(scene).valid).toBe(false);
  });

  it('rejects a non-finite duration', () => {
    const scene = validScene();
    scene.animations[0].duration = Number.POSITIVE_INFINITY;
    expect(validateRuntimeState(scene).valid).toBe(false);
  });

  it('rejects NaN timing values', () => {
    const scene = validScene();
    scene.animations[0].duration = Number.NaN;
    expect(validateRuntimeState(scene).valid).toBe(false);
  });

  it('rejects a duration beyond the permitted ceiling', () => {
    const scene = validScene();
    scene.animations[0].duration = 86_400_001;
    expect(validateRuntimeState(scene).valid).toBe(false);
  });

  it('rejects a delay and duration that are each in range but end past it', () => {
    // The ceiling was applied to the two values separately and never to the
    // moment the animation actually ends. Two at the limit put the timeline at
    // two days, and the ruler drew one absolutely-positioned div per 125ms
    // across it — around 1.4 million of them, from a file that validated.
    const scene = validScene();
    scene.animations[0].delay = 86_400_000;
    scene.animations[0].duration = 86_400_000;

    expect(validateRuntimeState(scene).valid).toBe(false);
  });

  it('accepts one that ends exactly on the ceiling', () => {
    const scene = validScene();
    scene.animations[0].delay = 86_000_000;
    scene.animations[0].duration = 400_000;

    expect(validateRuntimeState(scene).valid).toBe(true);
  });

  it('rejects an animation list that is not an array', () => {
    const scene = validScene();
    (scene as Record<string, unknown>).animations = { 0: 'anim' };
    expect(validateRuntimeState(scene).valid).toBe(false);
  });
});

describe('validateRuntimeState — resource exhaustion', () => {
  it('rejects an object collection beyond the permitted maximum', () => {
    const objects: Record<string, unknown> = {};
    for (let i = 0; i < 10_001; i++) {
      objects[`o${i}`] = { id: `o${i}`, type: 'box', props: {}, layer: 0 };
    }
    const result = validateRuntimeState({ objects, layers: [0], animations: [], paths: {} });
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('exceeds the permitted maximum'))).toBe(true);
  });

  it('rejects an oversized embedded SVG', () => {
    const scene = validScene();
    (scene.objects.a1.props as Record<string, unknown>).svgSource = 'x'.repeat(5 * 1024 * 1024 + 1);
    expect(validateRuntimeState(scene).valid).toBe(false);
  });
});

describe('validateRuntimeState — error reporting', () => {
  it('reports every error rather than stopping at the first', () => {
    const scene = validScene();
    scene.objects.a1.type = 'nonsense';
    (scene.animations[0] as Record<string, unknown>).objId = 42;
    scene.animations[0].delay = -5;
    expect(validateRuntimeState(scene).errors.length).toBeGreaterThan(2);
  });
});

describe('validateRuntimeState — the baseline property bag', () => {
  const withBase = (baseProps: unknown) => {
    const scene = validScene();
    (scene.objects.a1 as Record<string, unknown>).baseProps = baseProps;
    return validateRuntimeState(scene);
  };

  it('accepts an object with no baseline at all', () => {
    // Files written before the field existed have none, and fall back to props.
    expect(validateRuntimeState(validScene()).valid).toBe(true);
  });

  it('accepts a well-formed baseline', () => {
    expect(withBase({ x: 0, y: 0 }).valid).toBe(true);
  });

  it('rejects a baseline that is not a property set', () => {
    // It was checked nowhere, so `baseProps: 5` replaced an object's authored
    // values with a number on the way into the runtime.
    expect(withBase(5).valid).toBe(false);
    expect(withBase('abc').valid).toBe(false);
    expect(withBase([]).valid).toBe(false);
  });

  it('applies the embedded-SVG ceiling to the baseline as well as to props', () => {
    expect(withBase({ svgSource: 'x'.repeat(5 * 1024 * 1024 + 1) }).valid).toBe(false);
  });
});

describe('validateRuntimeState — motion paths', () => {
  const withPaths = (paths: unknown) => {
    const scene = validScene();
    (scene as Record<string, unknown>).paths = paths;
    return validateRuntimeState(scene);
  };

  const point = { x: 0, y: 0 };

  it('accepts a bezier with four control points', () => {
    expect(withPaths({ p: { type: 'bezier', data: [point, point, point, point] } }).valid).toBe(true);
  });

  it('accepts a waypoint list', () => {
    expect(withPaths({ p: { type: 'waypoints', data: [point, point] } }).valid).toBe(true);
  });

  it('rejects a function path', () => {
    // The serializer drops these on the way out because a function cannot
    // survive JSON, so a file carrying one is hand-made — and the evaluator
    // calls `data` without checking it is callable, from inside the load's own
    // seek, after setState has already replaced the runtime.
    expect(withPaths({ p: { type: 'function', data: [] } }).valid).toBe(false);
  });

  it('rejects a path that is not an object', () => {
    expect(withPaths({ p: 'nonsense' }).valid).toBe(false);
  });

  it('rejects a bezier with the wrong number of control points', () => {
    expect(withPaths({ p: { type: 'bezier', data: [point, point, point] } }).valid).toBe(false);
  });

  it('rejects a point with no finite coordinates', () => {
    expect(withPaths({ p: { type: 'waypoints', data: [{ x: 0, y: Infinity }] } }).valid).toBe(false);
    expect(withPaths({ p: { type: 'waypoints', data: [{ x: '0', y: 0 }] } }).valid).toBe(false);
  });

  it('rejects an empty point list', () => {
    expect(withPaths({ p: { type: 'waypoints', data: [] } }).valid).toBe(false);
  });

  it('rejects a path map past the count ceiling', () => {
    const many: Record<string, unknown> = {};
    for (let i = 0; i <= 10_000; i++) many[`p${i}`] = { type: 'waypoints', data: [point] };
    expect(withPaths(many).valid).toBe(false);
  });
});

describe('validateProjectSettings', () => {
  // The field names are what a project file actually carries. These read `fps`
  // and `duration` while the writer emitted `defaultFPS` and `defaultDuration`,
  // so the suite passed over a validator that never ran on a real document.
  it('accepts a frame rate within bounds', () => {
    expect(validateProjectSettings({ defaultFPS: 30, defaultDuration: 5000 }).valid).toBe(true);
  });

  it('rejects a frame rate below the minimum', () => {
    expect(validateProjectSettings({ defaultFPS: 0 }).valid).toBe(false);
  });

  it('rejects a frame rate above the maximum', () => {
    expect(validateProjectSettings({ defaultFPS: 240 }).valid).toBe(false);
  });

  it('rejects a negative duration', () => {
    expect(validateProjectSettings({ defaultDuration: -1 }).valid).toBe(false);
  });

  it('accepts settings that name nothing at all', () => {
    // Every field is optional here because a document written before a setting
    // existed omits it; completing the block is the reader's job, not this one's.
    expect(validateProjectSettings({}).valid).toBe(true);
  });
});

describe('validateProjectFile', () => {
  it('accepts a well-formed document', () => {
    expect(validateProjectFile({ scene: validScene(), settings: { defaultFPS: 30 } }).valid).toBe(true);
  });

  it('rejects a document whose scene is invalid', () => {
    expect(validateProjectFile({ scene: {}, settings: { defaultFPS: 30 } }).valid).toBe(false);
  });

  it('rejects a document whose settings are invalid', () => {
    expect(validateProjectFile({ scene: validScene(), settings: { defaultFPS: 9999 } }).valid).toBe(false);
  });

  it('rejects a non-object document', () => {
    expect(validateProjectFile('{}').valid).toBe(false);
  });
});

/** A well-formed multi-scene document wrapping the baseline scene. */
function validDocument() {
  return {
    scenes: [{
      id: 'scene_1',
      name: 'Scene 1',
      x: 0,
      y: 0,
      duration: 10000,
      aspectRatio: 'youtube_video',
      ...validScene(),
    }],
    activeSceneId: 'scene_1',
  };
}

/**
 * Validation runs before migration, so it sees both document shapes: the one
 * written today, and the root-level scene every file predating scenes carries.
 * Rejecting either would refuse a project the editor can open.
 */
describe('validateRuntimeState — multi-scene documents', () => {
  it('accepts a well-formed document', () => {
    expect(validateRuntimeState(validDocument()).errors).toEqual([]);
  });

  it('still accepts a document written before scenes existed', () => {
    expect(validateRuntimeState(validScene()).valid).toBe(true);
  });

  it('rejects a document with no scenes', () => {
    const doc = validDocument();
    doc.scenes = [];
    expect(validateRuntimeState(doc).valid).toBe(false);
  });

  it('rejects an active scene naming nothing', () => {
    const doc = validDocument();
    doc.activeSceneId = 'scene_missing';
    const result = validateRuntimeState(doc);
    expect(result.valid).toBe(false);
    expect(result.errors.join(' ')).toContain('scene_missing');
  });

  it('rejects two scenes sharing an identifier', () => {
    // Every reference to that id becomes ambiguous, starting with the active one.
    const doc = validDocument();
    doc.scenes.push({ ...doc.scenes[0] });
    expect(validateRuntimeState(doc).valid).toBe(false);
  });

  it('accepts a canvas size this build has no preset for', () => {
    // A preset from a later release, not a malformed document. `sceneDimensions`
    // falls back to the default stage, so refusing the whole project here was
    // stricter than the thing the check guarded — and it made every project
    // using a newly added canvas size unopenable in an older build.
    const doc = validDocument();
    doc.scenes[0].aspectRatio = 'imax';
    expect(validateRuntimeState(doc).valid).toBe(true);
  });

  it('rejects a canvas size that is not a name at all', () => {
    const doc = validDocument();
    (doc.scenes[0] as Record<string, unknown>).aspectRatio = 42;
    expect(validateRuntimeState(doc).valid).toBe(false);
  });

  it('rejects a non-numeric workspace position', () => {
    const doc = validDocument();
    (doc.scenes[0] as Record<string, unknown>).x = 'left';
    expect(validateRuntimeState(doc).valid).toBe(false);
  });

  it('accepts an animation reaching into another scene', () => {
    // An animation belongs to the scene its target lives in, so this one is
    // dangling — and dangling is now the migrator's to repair, per scene,
    // rather than grounds for refusing the document.
    const doc = validDocument();
    doc.scenes.push({
      ...doc.scenes[0],
      id: 'scene_2',
      name: 'Scene 2',
      objects: {} as ReturnType<typeof validScene>['objects'],
      animations: [{ id: 'an2', objId: 'a1', type: 'move', from: {}, to: {}, delay: 0, duration: 100 }],
    });
    expect(validateRuntimeState(doc).valid).toBe(true);
  });

  it('names the offending scene in its errors', () => {
    const doc = validDocument();
    delete (doc.scenes[0] as Record<string, unknown>).objects;
    expect(validateRuntimeState(doc).errors.join(' ')).toContain('Scene 1');
  });
});
