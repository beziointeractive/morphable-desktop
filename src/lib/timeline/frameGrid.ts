/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { MS_PER_SECOND } from '../core/constants';

/**
 * The instants a project is actually sampled at.
 *
 * Frames are indexed from zero and frame *n* is sampled at exactly
 * `n * 1000 / fps` — the exporter's own definition, so that a position on this
 * grid is a position the rendered file will contain. Positions between two
 * frames exist and are legal; they are simply not ones the render can show, so
 * anything stepping frame by frame has to land on the grid rather than merely
 * move by a frame's worth of milliseconds.
 */

/**
 * How close to a boundary counts as being on it, measured in frames.
 *
 * A boundary is not representable in binary at most rates — a frame at 30fps is
 * 33.333…ms — so a time this module produced is very rarely *exactly* on the
 * grid when it comes back. Without the tolerance, `Math.ceil` of an
 * already-aligned position returns the frame it is already on and the step key
 * stalls: press it twice, move once.
 *
 * A millionth of a frame is 33 nanoseconds at 30fps. That is far below anything
 * the timeline can express and far above the double-precision error at any
 * reachable frame index, which is around a billionth of a frame even at the
 * playhead's ceiling.
 */
export const FRAME_ALIGN_EPSILON = 1e-6;

interface FramePosition {
    /** Where the time falls on the frame axis, fractions included. */
    exact: number;
    /** The frame it is on, or the one it is nearest. */
    nearest: number;
    /** Whether it sits on a boundary, within the tolerance above. */
    aligned: boolean;
}

/** Whether a rate can define a grid at all. */
function usable(fps: number): boolean {
    return Number.isFinite(fps) && fps > 0;
}

function framePosition(timeMs: number, fps: number): FramePosition {
    const exact = (timeMs * fps) / MS_PER_SECOND;
    const nearest = Math.round(exact);
    return { exact, nearest, aligned: Math.abs(exact - nearest) < FRAME_ALIGN_EPSILON };
}

/** When frame `frame` is sampled. */
export function timeAtFrame(frame: number, fps: number): number {
    if (!usable(fps)) return 0;
    return (frame * MS_PER_SECOND) / fps;
}

/** The frame a moment belongs to — the one being shown at that instant. */
export function frameAtTime(timeMs: number, fps: number): number {
    if (!usable(fps)) return 0;
    const { exact, nearest, aligned } = framePosition(timeMs, fps);
    return Math.max(0, aligned ? nearest : Math.floor(exact));
}

/** The nearest sampled instant to a moment, in either direction. */
export function snapTimeToFrame(timeMs: number, fps: number): number {
    if (!usable(fps)) return timeMs;
    return Math.max(0, timeAtFrame(framePosition(timeMs, fps).nearest, fps));
}

/**
 * The next sampled instant after a moment, never past `maxMs`.
 *
 * From a position between two frames this is the frame ahead, not the frame
 * plus a frame: stepping used to add `1000 / fps` to wherever the playhead
 * happened to be, so from 1234ms at 30fps it went to 1267.33 and then 1300.67,
 * never onto a boundary, with the offset compounding for the rest of the
 * session — the frame on the canvas and the frame the exporter writes were
 * different frames from the first press onwards.
 */
export function nextFrameTime(timeMs: number, fps: number, maxMs: number): number {
    if (!usable(fps)) return Math.min(timeMs, maxMs);
    const { exact, nearest, aligned } = framePosition(timeMs, fps);
    const wanted = aligned ? nearest + 1 : Math.ceil(exact);
    return Math.max(0, Math.min(timeAtFrame(wanted, fps), maxMs));
}

/**
 * The previous sampled instant before a moment.
 *
 * From between two frames this is the frame the moment is *inside*, which is
 * the one already on screen — the first press back therefore aligns the
 * playhead, and every press after that moves a whole frame.
 */
export function previousFrameTime(timeMs: number, fps: number): number {
    if (!usable(fps)) return Math.max(0, timeMs);
    const { exact, nearest, aligned } = framePosition(timeMs, fps);
    const wanted = aligned ? nearest - 1 : Math.floor(exact);
    return Math.max(0, timeAtFrame(Math.max(0, wanted), fps));
}
