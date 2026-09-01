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
import { isMaskable, traceObjectOutline, traceRoundedRect, withBlur, BLUR_CSS_FACTOR } from './canvasPath';
import type { ObjectProps, ObjectType, SceneObject } from '@/engine/Types';

type Call = [string, ...unknown[]];

/**
 * Minimal stand-in for CanvasRenderingContext2D that records the path calls
 * made against it. `roundRect` is only defined when the test opts in, so the
 * manual fallback branch can be exercised.
 */
function createStubContext(withRoundRect: boolean) {
  const calls: Call[] = [];
  const record = (name: string) => (...args: unknown[]) => {
    calls.push([name, ...args]);
  };

  const stub = {
    calls,
    filter: 'none',
    rect: record('rect'),
    moveTo: record('moveTo'),
    lineTo: record('lineTo'),
    quadraticCurveTo: record('quadraticCurveTo'),
    closePath: record('closePath'),
    ...(withRoundRect ? { roundRect: record('roundRect') } : {}),
  };

  return stub as typeof stub & CanvasRenderingContext2D;
}

const names = (ctx: { calls: Call[] }) => ctx.calls.map(c => c[0]);

describe('traceRoundedRect', () => {
  it('draws a plain rect when the radius is zero or negative', () => {
    const ctx = createStubContext(true);
    traceRoundedRect(ctx, 0, 0, 100, 50, 0);
    traceRoundedRect(ctx, 0, 0, 100, 50, -5);
    expect(names(ctx)).toEqual(['rect', 'rect']);
    expect(ctx.calls[0]).toEqual(['rect', 0, 0, 100, 50]);
  });

  it('uses the native roundRect when available', () => {
    const ctx = createStubContext(true);
    traceRoundedRect(ctx, 10, 20, 100, 50, 8);
    expect(ctx.calls).toEqual([['roundRect', 10, 20, 100, 50, 8]]);
  });

  it('clamps the radius to half the shortest side', () => {
    const ctx = createStubContext(true);
    traceRoundedRect(ctx, 0, 0, 100, 40, 999);
    expect(ctx.calls).toEqual([['roundRect', 0, 0, 100, 40, 20]]);
  });

  it('falls back to quadratic curves when roundRect is missing', () => {
    const ctx = createStubContext(false);
    traceRoundedRect(ctx, 0, 0, 100, 50, 10);
    expect(names(ctx)).toEqual([
      'moveTo',
      'lineTo', 'quadraticCurveTo',
      'lineTo', 'quadraticCurveTo',
      'lineTo', 'quadraticCurveTo',
      'lineTo', 'quadraticCurveTo',
      'closePath',
    ]);
  });
});

describe('withBlur', () => {
  it('applies the filter around the draw and restores it', () => {
    const ctx = createStubContext(true);
    const seen: string[] = [];

    withBlur(ctx, 10, () => {
      seen.push(ctx.filter);
    });

    expect(seen).toEqual([`blur(${10 * BLUR_CSS_FACTOR}px)`]);
    expect(ctx.filter).toBe('none');
  });

  it('leaves the filter untouched when there is no blur', () => {
    const ctx = createStubContext(true);
    ctx.filter = 'sepia(1)';
    let ran = false;

    withBlur(ctx, 0, () => {
      ran = true;
    });

    expect(ran).toBe(true);
    expect(ctx.filter).toBe('sepia(1)');
  });
});

/**
 * Minimal 2D context that records the path commands it receives, so a traced
 * outline can be asserted on without a real canvas.
 */
function outlineContext() {
    const calls: Call[] = [];
    const record = (name: string) => (...args: number[]) => { calls.push([name, ...args]); };

    return {
        calls,
        names: () => calls.map(c => c[0]),
        ctx: {
            save: record('save'),
            restore: record('restore'),
            translate: record('translate'),
            rotate: record('rotate'),
            scale: record('scale'),
            transform: record('transform'),
            beginPath: record('beginPath'),
            closePath: record('closePath'),
            moveTo: record('moveTo'),
            lineTo: record('lineTo'),
            bezierCurveTo: record('bezierCurveTo'),
            arc: record('arc'),
            ellipse: record('ellipse'),
            rect: record('rect'),
            roundRect: record('roundRect'),
        } as unknown as CanvasRenderingContext2D,
    };
}

function obj(type: ObjectType, props: Partial<ObjectProps>): SceneObject {
    return { id: 'o1', type, props } as SceneObject;
}

/** A triangle: three straight segments, closed. */
const trianglePoints = [
    { id: 'a', x: -50, y: -50 },
    { id: 'b', x: 50, y: -50 },
    { id: 'c', x: 0, y: 50 },
];

describe('traceObjectOutline', () => {
    it('traces a path shape rather than leaving the path empty', () => {
        const { ctx, names } = outlineContext();
        traceObjectOutline(ctx, obj('shape', { x: 10, y: 20, pathPoints: trianglePoints }));

        // The bug this guards: an untraced mask leaves an empty path, and clipping to
        // an empty path hides the mask and everything it was meant to reveal.
        expect(names()).toContain('moveTo');
        expect(names().filter(n => n === 'lineTo')).toHaveLength(3);
        expect(names()).toContain('closePath');
    });

    it('traces shape points in object-local coordinates, unshifted', () => {
        const { ctx, calls } = outlineContext();
        traceObjectOutline(ctx, obj('shape', { x: 10, y: 20, pathPoints: trianglePoints }));

        expect(calls.find(c => c[0] === 'translate')).toEqual(['translate', 10, 20]);
        expect(calls.find(c => c[0] === 'moveTo')).toEqual(['moveTo', -50, -50]);
    });

    it('emits a cubic segment when a point carries a bezier handle', () => {
        const { ctx, calls } = outlineContext();
        traceObjectOutline(ctx, obj('shape', {
            pathPoints: [
                { id: 'a', x: 0, y: 0, cp2: { x: 10, y: 0 } },
                { id: 'b', x: 100, y: 0, cp1: { x: -10, y: 0 } },
            ],
            closed: false,
        }));

        expect(calls.find(c => c[0] === 'bezierCurveTo')).toEqual(['bezierCurveTo', 10, 0, 90, 0, 100, 0]);
    });

    it('traces every sub-path of a multi-path shape', () => {
        const { ctx, names } = outlineContext();
        traceObjectOutline(ctx, obj('shape', {
            paths: [
                { id: 'p1', name: 'Path 1', pathPoints: trianglePoints, closed: true },
                { id: 'p2', name: 'Path 2', pathPoints: trianglePoints, closed: true },
            ],
        }));

        expect(names().filter(n => n === 'moveTo')).toHaveLength(2);
    });

    it('centres the box types on the origin and honours corner radius', () => {
        const { ctx, calls } = outlineContext();
        traceObjectOutline(ctx, obj('image', { x: 0, y: 0, width: 200, height: 100, cornerRadius: 8 }));

        expect(calls.find(c => c[0] === 'roundRect')).toEqual(['roundRect', -100, -50, 200, 100, 8]);
    });

    it('traces a circle from its size', () => {
        const { ctx, calls } = outlineContext();
        traceObjectOutline(ctx, obj('circle', { size: 80 }));

        const ellipse = calls.find(c => c[0] === 'ellipse');
        expect(ellipse?.slice(0, 5)).toEqual(['ellipse', 0, 0, 40, 40]);
    });

    it('traces a stretched circle as the ellipse it is', () => {
        const { ctx, calls } = outlineContext();
        traceObjectOutline(ctx, obj('circle', { size: 80, width: 200, height: 60 }));

        const ellipse = calls.find(c => c[0] === 'ellipse');
        expect(ellipse?.slice(0, 5)).toEqual(['ellipse', 0, 0, 100, 30]);
    });

    it('applies the mask object scale', () => {
        const { ctx, calls } = outlineContext();
        traceObjectOutline(ctx, obj('box', { x: 5, y: 5, scale: 2, width: 10, height: 10 }));

        expect(calls.find(c => c[0] === 'scale')).toEqual(['scale', 2, 2]);
    });

    it('restores the transform it applied', () => {
        const { ctx, names } = outlineContext();
        traceObjectOutline(ctx, obj('box', { x: 5, y: 5, width: 10, height: 10 }));

        expect(names()[0]).toBe('save');
        expect(names()[names().length - 1]).toBe('restore');
    });
});

describe('isMaskable', () => {
    it('accepts every visual type', () => {
        const types: ObjectType[] = ['box', 'circle', 'text', 'image', 'svg', 'video', 'shape'];
        types.forEach(type => expect(isMaskable(obj(type, {}))).toBe(true));
    });

    it('rejects audio, which has no outline', () => {
        expect(isMaskable(obj('audio', {}))).toBe(false);
    });
});

describe('traceObjectOutline placement override', () => {
    it('traces at the overridden position instead of the stored one', () => {
        const { ctx, calls } = outlineContext();
        traceObjectOutline(
            ctx,
            obj('box', { x: 10, y: 20, width: 10, height: 10 }),
            { x: 300, y: 400 },
        );

        // The mask being dragged has moved ahead of the props it was captured from.
        expect(calls.find(c => c[0] === 'translate')).toEqual(['translate', 300, 400]);
    });

    it('falls back to stored props for anything the override omits', () => {
        const { ctx, calls } = outlineContext();
        traceObjectOutline(
            ctx,
            obj('box', { x: 10, y: 20, rotate: 45, width: 10, height: 10 }),
            { x: 300 },
        );

        expect(calls.find(c => c[0] === 'translate')).toEqual(['translate', 300, 20]);
        expect(calls.find(c => c[0] === 'rotate')).toEqual(['rotate', Math.PI / 4]);
    });

    it('supports a non-uniform override scale', () => {
        const { ctx, calls } = outlineContext();
        traceObjectOutline(ctx, obj('box', { width: 10, height: 10 }), { scaleX: 3, scaleY: 0.5 });

        expect(calls.find(c => c[0] === 'scale')).toEqual(['scale', 3, 0.5]);
    });
});
