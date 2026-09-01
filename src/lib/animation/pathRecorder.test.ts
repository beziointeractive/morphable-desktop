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
import { PathRecorder, asTracingContext } from './pathRecorder';

/** The outermost extent of everything recorded. */
function extent(rings: { x: number; y: number }[][]) {
    const xs = rings.flat().map(p => p.x);
    const ys = rings.flat().map(p => p.y);
    return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

describe('PathRecorder', () => {
    it('records a rectangle as its four corners', () => {
        const r = new PathRecorder();
        r.beginPath();
        r.rect(-10, -5, 20, 10);
        const rings = r.outline();
        expect(rings).toHaveLength(1);
        expect(rings[0]).toEqual([
            { x: -10, y: -5 }, { x: 10, y: -5 }, { x: 10, y: 5 }, { x: -10, y: 5 },
        ]);
    });

    it('keeps sub-paths apart', () => {
        const r = new PathRecorder();
        r.beginPath();
        r.rect(0, 0, 4, 4);
        r.rect(10, 10, 4, 4);
        expect(r.outline()).toHaveLength(2);
    });

    it('carries the transform stack, so a placement reaches the points', () => {
        const r = new PathRecorder();
        r.beginPath();
        r.save();
        r.translate(100, 50);
        r.scale(2, 2);
        r.rect(-1, -1, 2, 2);
        r.restore();
        const [ring] = r.outline();
        expect(ring[0]).toEqual({ x: 98, y: 48 });
        expect(ring[2]).toEqual({ x: 102, y: 52 });
    });

    it('composes rotation and skew the way a canvas does', () => {
        const r = new PathRecorder();
        r.beginPath();
        r.rotate(Math.PI / 2);
        r.moveTo(10, 0);
        r.lineTo(10, 0);
        const [ring] = r.outline();
        // A quarter turn takes +x to +y.
        expect(ring[0].x).toBeCloseTo(0, 9);
        expect(ring[0].y).toBeCloseTo(10, 9);
    });

    it('flattens a bezier onto the curve it describes', () => {
        const r = new PathRecorder();
        r.beginPath();
        r.moveTo(0, 0);
        r.bezierCurveTo(0, 10, 10, 10, 10, 0);
        const [ring] = r.outline();
        expect(ring.length).toBeGreaterThan(8);
        expect(ring[0]).toEqual({ x: 0, y: 0 });
        expect(ring[ring.length - 1].x).toBeCloseTo(10, 9);
        expect(ring[ring.length - 1].y).toBeCloseTo(0, 9);
        // The curve bulges towards its handles but never reaches them.
        const bounds = extent([ring]);
        expect(bounds.maxY).toBeGreaterThan(0);
        expect(bounds.maxY).toBeLessThan(10);
    });

    it('flattens an ellipse to something round and the right size', () => {
        const r = new PathRecorder();
        r.beginPath();
        r.ellipse(0, 0, 30, 20, 0, 0, Math.PI * 2);
        const [ring] = r.outline();
        const bounds = extent([ring]);
        expect(bounds.maxX).toBeCloseTo(30, 6);
        expect(bounds.minY).toBeCloseTo(-20, 6);
        // Every point is on the ellipse, not merely inside its box.
        for (const p of ring) {
            expect((p.x / 30) ** 2 + (p.y / 20) ** 2).toBeCloseTo(1, 6);
        }
    });

    it('drops a sub-path with nothing in it rather than emitting a dot', () => {
        const r = new PathRecorder();
        r.beginPath();
        r.moveTo(5, 5);
        r.closePath();
        expect(r.outline()).toHaveLength(0);
    });

    it('starts over when the path does', () => {
        const r = new PathRecorder();
        r.beginPath();
        r.rect(0, 0, 4, 4);
        r.beginPath();
        r.rect(20, 20, 4, 4);
        const rings = r.outline();
        expect(rings).toHaveLength(1);
        expect(rings[0][0]).toEqual({ x: 20, y: 20 });
    });

    it('passes for a canvas context to whatever traces onto it', () => {
        // The whole reason this exists: `traceObjectOutline` is handed one of
        // these instead of a canvas, so the recorded outline is the same outline
        // that would have been drawn rather than a second guess at it.
        const r = new PathRecorder();
        const ctx = asTracingContext(r);
        ctx.save();
        ctx.translate(3, 4);
        ctx.beginPath();
        ctx.rect(0, 0, 2, 2);
        ctx.transform(1, 0, 0, 1, 0, 0);
        ctx.restore();
        expect(r.outline()[0][0]).toEqual({ x: 3, y: 4 });
    });
});
