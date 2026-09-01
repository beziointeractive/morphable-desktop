/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { ObjectProps } from '@/engine/Types';
import { authoredDimension } from '../spatial/objectSize';

/** Fallback diameter for a circle that carries no size of its own. */
const DEFAULT_DIAMETER = 100;

export interface EllipseRadii {
    radiusX: number;
    radiusY: number;
}

/**
 * The two radii a `circle` object is drawn with.
 *
 * The type is still called `circle`, but it is backed by an ellipse so that a
 * side handle can stretch one axis. Before that it was a `Konva.Circle` with a
 * single radius derived from `size`: dragging a side handle scaled the node,
 * the sync baked only the horizontal factor back into `size`, and the next
 * redraw restored a circle — the handle visibly sprang back.
 *
 * `width` and `height` are authoritative when present. `size` remains the
 * fallback so circles saved before the change still open as circles.
 */
export function getEllipseRadii(props: Partial<ObjectProps>): EllipseRadii {
    const width = authoredDimension(props.width, props.size, DEFAULT_DIAMETER);
    const height = authoredDimension(props.height, props.size, DEFAULT_DIAMETER);
    return { radiusX: width / 2, radiusY: height / 2 };
}

/** Traces an object's ellipse onto a 2D context, centred on the current origin. */
export function traceEllipse(
    ctx: CanvasRenderingContext2D,
    radii: EllipseRadii
): void {
    ctx.ellipse(0, 0, Math.abs(radii.radiusX), Math.abs(radii.radiusY), 0, 0, Math.PI * 2);
}
