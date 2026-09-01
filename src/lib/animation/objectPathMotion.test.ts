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
import { guideFrames, guidePathPolyline, resolveGuidePath, sampleObjectPath } from './objectPathMotion';
import type { ObjectPathSpec, ObjectProps, SceneObject, ShapePath } from '@/engine/Types';

/** A straight run 10 units along the guide's own +x axis. */
const straight: ShapePath = {
  id: 'path_1',
  pathPoints: [{ x: 0, y: 0 }, { x: 10, y: 0 }],
  closed: false,
};

function guideShape(props: Partial<ObjectProps> = {}, paths: ShapePath[] = [straight]): SceneObject {
  return {
    id: 'guide',
    type: 'shape',
    props: { x: 0, y: 0, paths, ...props },
  };
}

const spec = (overrides: Partial<ObjectPathSpec> = {}): ObjectPathSpec => ({
  shapeId: 'guide',
  pathId: 'path_1',
  speed: 1,
  momentum: 0,
  ...overrides,
});

describe('resolveGuidePath', () => {
  it('finds the sub-path the reference names', () => {
    expect(resolveGuidePath(spec(), guideShape())?.id).toBe('path_1');
  });

  it('does not fall back to another sub-path when the named one is gone', () => {
    // Riding a curve the user never picked is worse than visibly riding none:
    // the panel can surface an unresolved reference, but not a wrong one.
    const other: ShapePath = { id: 'path_9', pathPoints: straight.pathPoints, closed: false };
    expect(resolveGuidePath(spec(), guideShape({}, [other]))).toBeUndefined();
  });

  it('ignores a reference to something that is not a shape', () => {
    const box: SceneObject = { id: 'guide', type: 'box', props: { x: 0, y: 0 } };
    expect(resolveGuidePath(spec(), box)).toBeUndefined();
  });

  it('reads the authored geometry rather than the animated frame', () => {
    // Sampling another object at its evaluated state would make the answer
    // depend on the order objects happen to be folded, and would admit a cycle.
    const moved: SceneObject = {
      ...guideShape(),
      baseProps: { x: 0, y: 0, paths: [straight] },
      props: { x: 0, y: 0, paths: [] },
    };
    expect(resolveGuidePath(spec(), moved)?.id).toBe('path_1');
  });
});

describe('sampleObjectPath', () => {
  it('starts on the first point of the path and ends on the last', () => {
    const guide = guideShape({ x: 100, y: 50 });
    expect(sampleObjectPath(spec(), guide, 0)).toMatchObject({ x: 100, y: 50 });
    expect(sampleObjectPath(spec(), guide, 1)).toMatchObject({ x: 110, y: 50 });
  });

  it('carries the point through the guide rotation and scale', () => {
    // Path points live in the guide's own space and detach from the drawn
    // outline the moment it is turned, which is what shapeTransform prevents.
    const rotated = sampleObjectPath(spec(), guideShape({ x: 100, y: 50, rotate: 90 }), 1);
    expect(rotated!.x).toBeCloseTo(100, 10);
    expect(rotated!.y).toBeCloseTo(60, 10);

    const scaled = sampleObjectPath(spec(), guideShape({ x: 0, y: 0, scale: 2 }), 1);
    expect(scaled!.x).toBeCloseTo(20, 10);
  });

  it('reports the direction of travel, whether or not anything uses it', () => {
    // The sampler describes the path; whether the object turns to face it is
    // the move's business, so the heading is always there to be asked for.
    expect(sampleObjectPath(spec(), guideShape(), 0.5)!.heading).toBeCloseTo(0, 10);
  });

  it('turns the heading with the guide', () => {
    expect(sampleObjectPath(spec(), guideShape({ rotate: 90 }), 0.5)!.heading).toBeCloseTo(90, 10);
  });

  it('contributes nothing when the reference does not resolve', () => {
    expect(sampleObjectPath(spec(), undefined, 0.5)).toBeNull();
    expect(sampleObjectPath(spec({ pathId: 'gone' }), guideShape(), 0.5)).toBeNull();
  });

  it('contributes nothing when the sub-path has no length to walk', () => {
    const single: ShapePath = { id: 'path_1', pathPoints: [{ x: 4, y: 4 }], closed: false };
    expect(sampleObjectPath(spec(), guideShape({}, [single]), 0.5)).toBeNull();
  });
});

describe('sampleObjectPath — speed', () => {
  /** A closed square, 20 a side, so a quarter of it is one leg. */
  const square: ShapePath = {
    id: 'path_1',
    pathPoints: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }],
    closed: true,
  };

  it('covers the path once at 1x', () => {
    expect(sampleObjectPath(spec(), guideShape(), 0.5)).toMatchObject({ x: 5, y: 0 });
  });

  it('arrives early and holds at the end of an open path', () => {
    const guide = guideShape();
    expect(sampleObjectPath(spec({ speed: 2 }), guide, 0.25)).toMatchObject({ x: 5, y: 0 });
    expect(sampleObjectPath(spec({ speed: 2 }), guide, 0.5)).toMatchObject({ x: 10, y: 0 });
    // Held, not overshot: the path has no more of itself to offer.
    expect(sampleObjectPath(spec({ speed: 2 }), guide, 1)).toMatchObject({ x: 10, y: 0 });
  });

  it('covers only part of the path below 1x', () => {
    expect(sampleObjectPath(spec({ speed: 0.5 }), guideShape(), 1)).toMatchObject({ x: 5, y: 0 });
  });

  it('parks on the first point at zero', () => {
    expect(sampleObjectPath(spec({ speed: 0 }), guideShape(), 1)).toMatchObject({ x: 0, y: 0 });
  });

  it('laps a closed path instead of holding', () => {
    const guide = guideShape({}, [square]);
    // A quarter of the animation at 2x is half a lap: the far corner.
    expect(sampleObjectPath(spec({ speed: 2 }), guide, 0.25)).toMatchObject({ x: 20, y: 20 });
    // And a quarter at 1x is a quarter of a lap.
    expect(sampleObjectPath(spec(), guide, 0.25)).toMatchObject({ x: 20, y: 0 });
  });

  it('lands on the end of the last whole lap rather than back at the start', () => {
    // The two are the same place on a closed path, but only one of them reports
    // the heading of the segment the object actually arrived on.
    const frame = sampleObjectPath(spec({ speed: 2 }), guideShape({}, [square]), 1);
    expect(frame).toMatchObject({ x: 0, y: 0 });
    expect(frame!.heading).toBeCloseTo(-90, 6);
  });
});

describe('sampleObjectPath — momentum', () => {
  const bent: ShapePath = {
    id: 'path_1',
    pathPoints: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }],
    closed: false,
  };

  it('still starts and finishes exactly on the path ends', () => {
    // Everything chained after this animation derives its start from where the
    // object landed, so a near miss here propagates.
    const guide = guideShape({}, [bent]);
    expect(sampleObjectPath(spec({ momentum: 100 }), guide, 0)).toMatchObject({ x: 0, y: 0 });
    expect(sampleObjectPath(spec({ momentum: 100 }), guide, 1)).toMatchObject({ x: 100, y: 100 });
  });

  it('holds the object back early and lets it catch up late', () => {
    const guide = guideShape({}, [bent]);
    const even = sampleObjectPath(spec(), guide, 0.2)!;
    const heavy = sampleObjectPath(spec({ momentum: 100 }), guide, 0.2)!;
    expect(heavy.x).toBeLessThan(even.x);
  });

  it('changes nothing at zero', () => {
    const guide = guideShape({}, [bent]);
    for (const t of [0.25, 0.5, 0.75]) {
      expect(sampleObjectPath(spec({ momentum: 0 }), guide, t))
        .toEqual(sampleObjectPath(spec(), guide, t));
    }
  });
});

describe('guidePathPolyline', () => {
  it('gives the followed outline in stage coordinates', () => {
    const points = guidePathPolyline(spec(), guideShape({ x: 100, y: 50 }));
    expect(points[0]).toEqual({ x: 100, y: 50 });
    expect(points[points.length - 1]).toEqual({ x: 110, y: 50 });
  });

  it('is empty when there is no path to draw', () => {
    expect(guidePathPolyline(spec(), undefined)).toEqual([]);
  });
});

describe('a guide or a rider inside a group', () => {
  const group = (id: string, props: Partial<ObjectProps>): SceneObject =>
    ({ id, type: 'group', props } as SceneObject);

  /** A group dragged 300 right since it was made, so its pivot stays put. */
  const MOVED = { x: 300, y: 0, pivotX: 0, pivotY: 0 };

  const inGroup = (groupId: string): SceneObject => ({
    ...guideShape(),
    props: { ...guideShape().props, groupId },
  });

  it('places the rider on the outline where the group draws it', () => {
    // The outline visibly moves with the group and the rider kept running the
    // old route — with the drawn polyline stale in the same way, so the canvas
    // agreed with itself and the user had nothing to diagnose from.
    const objects = [group('g', MOVED), inGroup('g'), { id: 'ball', type: 'box', props: {} } as SceneObject];

    const frame = sampleObjectPath(spec(), objects[1], 1, guideFrames(objects, 'guide', 'ball'));

    expect(frame?.x).toBeCloseTo(310, 10);
  });

  it('turns the heading by the group rotation', () => {
    const objects = [
      group('g', { x: 0, y: 0, pivotX: 0, pivotY: 0, rotate: 90 }),
      inGroup('g'),
      { id: 'ball', type: 'box', props: {} } as SceneObject,
    ];

    const frame = sampleObjectPath(spec(), objects[1], 0.5, guideFrames(objects, 'guide', 'ball'));

    expect(frame?.heading).toBeCloseTo(90, 10);
  });

  it('answers in the rider s own frame, since that is where it is written', () => {
    // The engine puts the sampled point straight into the rider's position,
    // which Konva then composes through the rider's group a second time — so a
    // scene-space answer displaced the rider by its own group's transform.
    const objects = [
      group('g', MOVED),
      { ...guideShape(), props: { ...guideShape().props } },
      { id: 'ball', type: 'box', props: { groupId: 'g' } } as SceneObject,
    ];

    const frame = sampleObjectPath(spec(), objects[1], 1, guideFrames(objects, 'guide', 'ball'));

    expect(frame?.x).toBeCloseTo(10 - 300, 10);
  });

  it('cancels out when guide and rider share a group', () => {
    const objects = [group('g', MOVED), inGroup('g'), { id: 'ball', type: 'box', props: { groupId: 'g' } } as SceneObject];

    const frame = sampleObjectPath(spec(), objects[1], 1, guideFrames(objects, 'guide', 'ball'));

    expect(frame?.x).toBeCloseTo(10, 10);
  });

  it('draws the polyline where the group draws the outline', () => {
    const objects = [group('g', MOVED), inGroup('g'), { id: 'ball', type: 'box', props: {} } as SceneObject];

    const points = guidePathPolyline(spec(), objects[1], guideFrames(objects, 'guide', 'ball'));

    expect(points[0].x).toBeCloseTo(300, 10);
  });

  it('leaves a top-level guide and rider exactly where they were', () => {
    // Every existing expectation in this file is the no-frames case, and the
    // chains have to reproduce it rather than merely come close.
    const objects = [guideShape(), { id: 'ball', type: 'box', props: {} } as SceneObject];

    expect(sampleObjectPath(spec(), objects[0], 0.5, guideFrames(objects, 'guide', 'ball')))
      .toEqual(sampleObjectPath(spec(), objects[0], 0.5));
  });
});
