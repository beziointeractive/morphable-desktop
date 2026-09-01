/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

/**
 * Screen-pixel sizes for the handles editor overlays draw on the canvas.
 *
 * Shared by the animation path editor, the shape path editor and the gradient
 * direction overlay, so the same kind of point is the same size everywhere: a
 * vertex grabs identically whether it belongs to a motion path, a shape
 * outline or a gradient direction. Every number here is in screen pixels —
 * an overlay divides by the stage scale (and, where its own drawing is scaled
 * again, by that too) before using one, which is what keeps a handle the size
 * it was chosen for at any zoom and on any object.
 *
 * The three radii step deliberately: a control point sits inside its anchor's
 * grab circle rather than competing with it, and an indicator is furniture
 * rather than a handle, so it reads slightly quieter than both.
 */

/** A draggable point that owns geometry: a vertex, waypoint or endpoint. */
export const HANDLE_RADIUS_PX = 4;

/** The same handle under the cursor or held in a selection. */
export const HANDLE_EMPHASIS_RADIUS_PX = 5;

/** A secondary point that shapes its anchor: a bezier tangent or mid-curve control. */
export const CONTROL_RADIUS_PX = 3.5;

/** A non-draggable dot: a path's start marker or an insert-point preview. */
export const INDICATOR_RADIUS_PX = 4;

/** The halo offered around a start point to close a path being drawn. */
export const CLOSE_RING_RADIUS_PX = 10;

/** Stroke widths, in screen pixels, matching the roles above. */
export const HANDLE_STROKE_PX = 2;
export const CONTROL_STROKE_PX = 1.5;
export const INDICATOR_STROKE_PX = 1.5;
