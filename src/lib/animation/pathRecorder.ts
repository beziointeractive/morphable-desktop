/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { Point } from '@/engine/Types';
import {
    applyMatrix,
    multiplyMatrix,
    IDENTITY_MATRIX,
    type Matrix2D,
} from '../spatial/groupTransform';

/**
 * A canvas context that records an outline instead of drawing it.
 *
 * Something has to be able to read back the shape of a path so it can be pushed
 * through a map the canvas cannot express — a group's 3D tilt, which clips its
 * contents and so has to clip through the same projection they are drawn with.
 *
 * A recorder rather than a second copy of the tracing code. `traceObjectOutline`
 * already knows what every object type looks like, down to the corner radius and
 * the sub-paths, and a parallel implementation would be a second answer to that
 * question that could drift from the first. This is handed to the same function
 * and comes back with the same outline as points.
 *
 * Curves are flattened here, at the source's own resolution, and that is
 * sufficient however the points are later mapped: a projective map carries
 * straight lines to straight lines, so the polygon through the mapped vertices
 * *is* the mapped polygon. Only the original curvature needs sampling.
 */

/** Segments per curve. Well past what a clip edge can show at any zoom. */
const CURVE_SEGMENTS = 16;

/** Segments per full ellipse, which is one curve the eye reads as round. */
const ELLIPSE_SEGMENTS = 64;

export class PathRecorder {
    private readonly finished: Point[][] = [];
    private current: Point[] = [];
    private matrix: Matrix2D = IDENTITY_MATRIX;
    private readonly stack: Matrix2D[] = [];
    /** Where the pen is, in the recorder's own untransformed space. */
    private pen: Point = { x: 0, y: 0 };

    /** The sub-paths recorded so far, each a closed ring of points. */
    outline(): Point[][] {
        this.flush();
        return this.finished;
    }

    private place(x: number, y: number): void {
        this.pen = { x, y };
        this.current.push(applyMatrix(this.matrix, { x, y }));
    }

    private flush(): void {
        if (this.current.length > 1) this.finished.push(this.current);
        this.current = [];
    }

    save(): void { this.stack.push(this.matrix); }

    restore(): void { this.matrix = this.stack.pop() ?? IDENTITY_MATRIX; }

    translate(x: number, y: number): void { this.concat([1, 0, 0, 1, x, y]); }

    scale(x: number, y: number): void { this.concat([x, 0, 0, y, 0, 0]); }

    rotate(radians: number): void {
        const c = Math.cos(radians);
        const s = Math.sin(radians);
        this.concat([c, s, -s, c, 0, 0]);
    }

    transform(a: number, b: number, c: number, d: number, e: number, f: number): void {
        this.concat([a, b, c, d, e, f]);
    }

    private concat(m: Matrix2D): void {
        this.matrix = multiplyMatrix(this.matrix, m);
    }

    beginPath(): void {
        this.flush();
        this.finished.length = 0;
    }

    moveTo(x: number, y: number): void {
        this.flush();
        this.place(x, y);
    }

    lineTo(x: number, y: number): void { this.place(x, y); }

    quadraticCurveTo(cx: number, cy: number, x: number, y: number): void {
        const from = this.pen;
        for (let i = 1; i <= CURVE_SEGMENTS; i += 1) {
            const t = i / CURVE_SEGMENTS;
            const u = 1 - t;
            this.place(
                u * u * from.x + 2 * u * t * cx + t * t * x,
                u * u * from.y + 2 * u * t * cy + t * t * y,
            );
        }
    }

    bezierCurveTo(
        c1x: number, c1y: number,
        c2x: number, c2y: number,
        x: number, y: number,
    ): void {
        const from = this.pen;
        for (let i = 1; i <= CURVE_SEGMENTS; i += 1) {
            const t = i / CURVE_SEGMENTS;
            const u = 1 - t;
            this.place(
                u * u * u * from.x + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * x,
                u * u * u * from.y + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * y,
            );
        }
    }

    rect(x: number, y: number, width: number, height: number): void {
        this.moveTo(x, y);
        this.lineTo(x + width, y);
        this.lineTo(x + width, y + height);
        this.lineTo(x, y + height);
        this.closePath();
    }

    ellipse(
        x: number, y: number,
        radiusX: number, radiusY: number,
        rotation: number, start: number, end: number,
    ): void {
        this.flush();
        const c = Math.cos(rotation);
        const s = Math.sin(rotation);
        for (let i = 0; i <= ELLIPSE_SEGMENTS; i += 1) {
            const angle = start + ((end - start) * i) / ELLIPSE_SEGMENTS;
            const ex = radiusX * Math.cos(angle);
            const ey = radiusY * Math.sin(angle);
            this.place(x + ex * c - ey * s, y + ex * s + ey * c);
        }
    }

    arc(x: number, y: number, radius: number, start: number, end: number): void {
        this.ellipse(x, y, radius, radius, 0, start, end);
    }

    closePath(): void { this.flush(); }
}

/**
 * The recorder in the shape `traceObjectOutline` expects.
 *
 * A cast rather than a full `CanvasRenderingContext2D`: the outline tracer uses
 * fourteen of that interface's two hundred members, and implementing the rest
 * would be pretending to be a canvas rather than reading one path off it.
 */
export function asTracingContext(recorder: PathRecorder): CanvasRenderingContext2D {
    return recorder as unknown as CanvasRenderingContext2D;
}
