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
import type Konva from 'konva';
import { EditorSyncManager } from './EditorSyncManager';
import { useRuntimeStore } from '@/stores/runtimeStore';
import type { SceneObject } from './Types';

/**
 * Tests for the rendering bridge.
 *
 * Architectural decision AD-02 in Section 3.7.2 confines all knowledge of the
 * canvas library to this one component, and Section 4.2.5 records that the
 * canvas-to-domain direction is the more delicate of the two. The reason is a
 * representational mismatch rather than incidental complexity: Konva reports a
 * completed transform as a scale factor, while the domain model holds explicit
 * width and height and no scale at all.
 *
 * The bridge therefore bakes the scale into concrete dimensions and resets the
 * node's scale to unity. Baking without resetting would compound the factor on
 * every subsequent transform, so an object resized twice would grow four times
 * rather than twice. That compounding presents as a rendering glitch rather
 * than a data defect, which is why it is worth pinning explicitly.
 *
 * Konva cannot construct a Layer outside a browser, since it allocates a canvas
 * eagerly. Rather than add a native canvas backend as a test dependency, these
 * tests supply stub nodes implementing the accessor surface the bridge actually
 * uses. That is not a compromise: the bridge reads a duck-typed interface of
 * roughly ten accessors, and exercising it through stubs tests the conversion
 * logic without also testing Konva's rendering, which is not this project's to
 * verify.
 */

/**
 * A stand-in for a Konva node.
 *
 * Konva's accessors are combined getter and setter on one function: `node.x()`
 * reads and `node.x(5)` writes. The stub reproduces that contract so the code
 * under test is unmodified, and exposes the backing record so assertions can
 * observe what the bridge wrote back.
 */
function stubNode(attrs: Record<string, unknown>) {
  const state: Record<string, unknown> = {
    x: 0, y: 0, width: 100, height: 100,
    rotation: 0, scaleX: 1, scaleY: 1, opacity: 1,
    skewX: 0, skewY: 0, offsetX: 0, offsetY: 0,
    radiusX: 50, radiusY: 50,
    ...attrs,
  };

  const accessor = (key: string) => (value?: unknown) => {
    if (value === undefined) return state[key];
    state[key] = value;
    return undefined;
  };

  return {
    state,
    id: () => state.id,
    x: accessor('x'),
    y: accessor('y'),
    width: accessor('width'),
    height: accessor('height'),
    rotation: accessor('rotation'),
    scaleX: accessor('scaleX'),
    scaleY: accessor('scaleY'),
    opacity: accessor('opacity'),
    skewX: accessor('skewX'),
    skewY: accessor('skewY'),
    offsetX: accessor('offsetX'),
    offsetY: accessor('offsetY'),
    radiusX: accessor('radiusX'),
    radiusY: accessor('radiusY'),
    // The outbound direction writes these too. Present so a test can drive
    // `syncFromRuntime` without the stub throwing part way through it; the
    // conversion assertions all read the accessors above.
    globalCompositeOperation: accessor('globalCompositeOperation'),
    visible: accessor('visible'),
    stroke: accessor('stroke'),
    strokeWidth: accessor('strokeWidth'),
    shadowColor: accessor('shadowColor'),
    shadowBlur: accessor('shadowBlur'),
    shadowOffsetX: accessor('shadowOffsetX'),
    shadowOffsetY: accessor('shadowOffsetY'),
    shadowOpacity: accessor('shadowOpacity'),
    setAttr: (key: string, value: unknown) => { state[key] = value; },
    setAttrs: (attrs: Record<string, unknown>) => { Object.assign(state, attrs); },
    getLayer: () => null,
  };
}

/** The bridge holds a layer reference but syncToRuntime never touches it. */
const STUB_LAYER = {} as Konva.Layer;

let sync: EditorSyncManager;

function runtime() {
  return useRuntimeStore.getState().runtime!;
}

function spawn(type: SceneObject['type'], props: Record<string, unknown>): SceneObject {
  return runtime().spawn(type, props as never);
}

function syncNode(node: ReturnType<typeof stubNode>) {
  sync.syncToRuntime(node as unknown as Konva.Shape);
}

beforeEach(() => {
  useRuntimeStore.getState().initRuntime('youtube_video');
  sync = new EditorSyncManager(runtime(), STUB_LAYER);
  // The bridge warns about nodes it refuses to sync; silenced so the suite
  // output stays readable.
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('EditorSyncManager — shape registry', () => {
  it('returns a registered shape by object identifier', () => {
    const obj = spawn('box', { x: 0, y: 0, width: 100, height: 100 });
    const node = stubNode({ id: obj.id }) as unknown as Konva.Shape;
    sync.registerShape(obj.id, node);
    expect(sync.getShape(obj.id)).toBe(node);
  });

  it('returns undefined for an unregistered identifier', () => {
    expect(sync.getShape('obj_absent')).toBeUndefined();
  });

  it('forgets a shape once unregistered, so a removed object leaks nothing', () => {
    const obj = spawn('box', { x: 0, y: 0, width: 100, height: 100 });
    sync.registerShape(obj.id, stubNode({ id: obj.id }) as unknown as Konva.Shape);
    sync.unregisterShape(obj.id);
    expect(sync.getShape(obj.id)).toBeUndefined();
  });

  it('forgets the outgoing scene when it resyncs after a switch', () => {
    // Leaving a scene removes no object, so nothing announces that its nodes
    // are gone — and `object:removed` is the only thing that evicts a
    // registration. The entry then outlived the React unmount that destroyed
    // the node, pinning the node and its decoded bitmap for the life of the
    // window.
    const outgoing = spawn('box', { x: 0, y: 0, width: 100, height: 100 });
    sync.registerShape(outgoing.id, stubNode({ id: outgoing.id }) as unknown as Konva.Shape);

    const second = runtime().addScene({ name: 'Scene 2' });
    runtime().setActiveScene(second.id);

    sync.syncAllFromRuntime();

    expect(sync.getShape(outgoing.id)).toBeUndefined();
  });

  it('keeps the shapes of the scene it is syncing', () => {
    // A group, because the container branch of `syncFromRuntime` returns before
    // the shape-only accessors — the point here is the prune, not the paint.
    const staying = spawn('group', { x: 0, y: 0 });
    const node = stubNode({ id: staying.id }) as unknown as Konva.Shape;
    sync.registerShape(staying.id, node);

    sync.syncAllFromRuntime();

    expect(sync.getShape(staying.id)).toBe(node);
  });
});

describe('EditorSyncManager — transform baking for rectangles', () => {
  let obj: SceneObject;

  beforeEach(() => {
    obj = spawn('box', { x: 50, y: 50, width: 100, height: 100 });
  });

  it('bakes a uniform scale into explicit dimensions', () => {
    syncNode(stubNode({ id: obj.id, width: 100, height: 100, scaleX: 2, scaleY: 2 }));
    expect(runtime().getObject(obj.id)!.props.width).toBe(200);
    expect(runtime().getObject(obj.id)!.props.height).toBe(200);
  });

  it('bakes a non-uniform scale independently per axis', () => {
    syncNode(stubNode({ id: obj.id, width: 100, height: 100, scaleX: 3, scaleY: 0.5 }));
    expect(runtime().getObject(obj.id)!.props.width).toBe(300);
    expect(runtime().getObject(obj.id)!.props.height).toBe(50);
  });

  it('resets the node scale to unity after baking', () => {
    const node = stubNode({ id: obj.id, width: 100, height: 100, scaleX: 2, scaleY: 2 });
    syncNode(node);

    // Without this reset the factor applies twice: once in the stored
    // dimensions and again by the renderer.
    expect(node.state.scaleX).toBe(1);
    expect(node.state.scaleY).toBe(1);
  });

  it('does not compound scale across successive transforms', () => {
    const node = stubNode({ id: obj.id, width: 100, height: 100, scaleX: 2, scaleY: 2 });
    syncNode(node);

    // The renderer would now redraw the node at its new dimensions. A second
    // resize of the same magnitude must double again from 200, not from a node
    // still carrying the first factor.
    node.state.width = runtime().getObject(obj.id)!.props.width;
    node.state.height = runtime().getObject(obj.id)!.props.height;
    node.state.scaleX = 2;
    node.state.scaleY = 2;
    syncNode(node);

    expect(runtime().getObject(obj.id)!.props.width).toBe(400);
  });

  it('recentres the node offset on the new dimensions', () => {
    const node = stubNode({ id: obj.id, width: 100, height: 100, scaleX: 2, scaleY: 2 });
    syncNode(node);

    // Position is centre-based, so an offset left at the old half-extent would
    // shift the object visually without any positional change being requested.
    expect(node.state.offsetX).toBe(100);
    expect(node.state.offsetY).toBe(100);
  });

  it('leaves dimensions untouched when no scale was applied', () => {
    syncNode(stubNode({ id: obj.id, width: 100, height: 100, scaleX: 1, scaleY: 1 }));
    expect(runtime().getObject(obj.id)!.props.width).toBe(100);
    expect(runtime().getObject(obj.id)!.props.height).toBe(100);
  });
});

describe('EditorSyncManager — transform baking for circles', () => {
  it('derives diameter from the scaled radius', () => {
    const obj = spawn('circle', { x: 0, y: 0, size: 100 });
    syncNode(stubNode({ id: obj.id, radiusX: 50, radiusY: 50, scaleX: 2, scaleY: 2 }));

    // The domain model stores a diameter; Konva holds a radius.
    expect(runtime().getObject(obj.id)!.props.size).toBe(200);
  });

  it('bakes each axis separately, so a side handle holds where it was dropped', () => {
    // The node is an ellipse. Deriving one diameter from scaleX alone dropped
    // the vertical half of the resize and let the handle spring back.
    const obj = spawn('circle', { x: 0, y: 0, size: 100 });
    syncNode(stubNode({ id: obj.id, radiusX: 50, radiusY: 50, scaleX: 2, scaleY: 1 }));

    const props = runtime().getObject(obj.id)!.props;
    expect(props.width).toBe(200);
    expect(props.height).toBe(100);
  });

  it('resets circle scale after baking', () => {
    const obj = spawn('circle', { x: 0, y: 0, size: 100 });
    const node = stubNode({ id: obj.id, radiusX: 50, radiusY: 50, scaleX: 3, scaleY: 3 });
    syncNode(node);

    expect(node.state.scaleX).toBe(1);
    expect(node.state.scaleY).toBe(1);
  });
});

describe('EditorSyncManager — positional and appearance transfer', () => {
  let obj: SceneObject;

  beforeEach(() => {
    obj = spawn('box', { x: 0, y: 0, width: 100, height: 100 });
  });

  it('transfers position directly, since both sides are centre-based', () => {
    syncNode(stubNode({ id: obj.id, x: 320, y: 240 }));
    expect(runtime().getObject(obj.id)!.props.x).toBe(320);
    expect(runtime().getObject(obj.id)!.props.y).toBe(240);
  });

  it('transfers rotation in degrees', () => {
    syncNode(stubNode({ id: obj.id, rotation: 45 }));
    expect(runtime().getObject(obj.id)!.props.rotate).toBe(45);
  });

  it('transfers opacity', () => {
    syncNode(stubNode({ id: obj.id, opacity: 0.25 }));
    expect(runtime().getObject(obj.id)!.props.opacity).toBe(0.25);
  });

  it('converts skew from Konva ratio to stored degrees', () => {
    // Konva expresses skew as a tangent ratio; the domain model stores degrees.
    syncNode(stubNode({ id: obj.id, skewX: 1, skewY: 0 }));
    expect(runtime().getObject(obj.id)!.props.skewX).toBe(45);
    expect(runtime().getObject(obj.id)!.props.skewY).toBe(0);
  });

  it('records zero skew as zero rather than a rounding artefact', () => {
    syncNode(stubNode({ id: obj.id, skewX: 0, skewY: 0 }));
    expect(runtime().getObject(obj.id)!.props.skewX).toBe(0);
    expect(runtime().getObject(obj.id)!.props.skewY).toBe(0);
  });
});

describe('EditorSyncManager — text auto-resize interaction', () => {
  it('disables auto-resize when text is manually scaled', () => {
    const obj = spawn('text', {
      x: 0, y: 0, width: 200, height: 50, text: 'Title', autoResize: 'both',
    });
    syncNode(stubNode({ id: obj.id, width: 200, height: 50, scaleX: 1.5, scaleY: 1.5 }));

    // Manual resize takes precedence over automatic layout, matching the
    // behaviour of mainstream design tools.
    expect(runtime().getObject(obj.id)!.props.autoResize).toBe('none');
  });

  it('leaves auto-resize alone when text is moved rather than scaled', () => {
    const obj = spawn('text', {
      x: 0, y: 0, width: 200, height: 50, text: 'Title', autoResize: 'both',
    });
    syncNode(stubNode({ id: obj.id, x: 90, y: 10, width: 200, height: 50, scaleX: 1, scaleY: 1 }));

    expect(runtime().getObject(obj.id)!.props.autoResize).toBe('both');
  });
});

describe('EditorSyncManager — resilience', () => {
  it('ignores a node whose object is no longer in the scene', () => {
    const obj = spawn('box', { x: 0, y: 0, width: 100, height: 100 });
    const node = stubNode({ id: obj.id, scaleX: 2 });
    runtime().remove(obj);

    // A transform can complete after its object has been deleted; the bridge
    // must decline rather than throw.
    expect(() => syncNode(node)).not.toThrow();
  });

  it('ignores a node carrying an identifier that was never registered', () => {
    expect(() => syncNode(stubNode({ id: 'obj_never_existed' }))).not.toThrow();
  });

  it('does not mutate any other object when syncing one', () => {
    const a = spawn('box', { x: 10, y: 10, width: 100, height: 100 });
    const b = spawn('box', { x: 20, y: 20, width: 100, height: 100 });

    syncNode(stubNode({ id: a.id, x: 999, y: 999, width: 100, height: 100, scaleX: 2, scaleY: 2 }));

    expect(runtime().getObject(b.id)!.props.x).toBe(20);
    expect(runtime().getObject(b.id)!.props.width).toBe(100);
  });
});

describe('EditorSyncManager — refusing to bake a corrupt transform', () => {
    /*
     * A dimension is the value every later measurement of an object derives
     * from, so a bad one does not merely look wrong for a frame: it is
     * permanent. Konva can hand back a negative scale for a node dragged
     * inside out and a non-finite one when a transform passes through zero
     * extent, and neither is a legitimate size.
     */

    it('treats a flipped node as its mirror rather than a negative size', () => {
        const obj = spawn('box', { x: 50, y: 50, width: 100, height: 100 });
        syncNode(stubNode({ id: obj.id, width: 100, height: 100, scaleX: -2, scaleY: 1 }));

        expect(runtime().getObject(obj.id)!.props.width).toBe(200);
    });

    it('does not write a NaN width when the node scale goes non-finite', () => {
        const obj = spawn('box', { x: 50, y: 50, width: 100, height: 100 });
        syncNode(stubNode({ id: obj.id, width: 100, height: 100, scaleX: NaN, scaleY: Infinity }));

        const props = runtime().getObject(obj.id)!.props;
        expect(Number.isFinite(props.width!)).toBe(true);
        expect(Number.isFinite(props.height!)).toBe(true);
    });

    it('keeps a collapsed node at a usable minimum instead of zero', () => {
        const obj = spawn('box', { x: 50, y: 50, width: 100, height: 100 });
        syncNode(stubNode({ id: obj.id, width: 0, height: 0, scaleX: 1, scaleY: 1 }));

        expect(runtime().getObject(obj.id)!.props.width).toBeGreaterThan(0);
    });

    it('leaves a circle with a positive diameter when flipped', () => {
        const obj = spawn('circle', { x: 50, y: 50, size: 100 });
        syncNode(stubNode({ id: obj.id, radiusX: 50, radiusY: 50, scaleX: -1.5, scaleY: -1.5 }));

        const props = runtime().getObject(obj.id)!.props;
        expect(props.width).toBe(150);
        expect(props.height).toBe(150);
    });

    it('ignores a node whose position went non-finite', () => {
        const obj = spawn('box', { x: 50, y: 50, width: 100, height: 100 });
        syncNode(stubNode({ id: obj.id, x: NaN, y: 10, width: 100, height: 100 }));

        // Writing it back would put the object somewhere it can never be
        // selected from again, so the whole sync is skipped.
        const props = runtime().getObject(obj.id)!.props;
        expect(props.x).toBe(50);
        expect(props.y).toBe(50);
    });
});
