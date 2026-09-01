/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { clamp, roundNum } from '@/lib/core/utils';

/** Horizontal travel, in pixels, that advances a value by one `step`. */
export const DEFAULT_PIXELS_PER_STEP = 2;
/** Travel before a press stops being a click and becomes a scrub. */
export const DRAG_THRESHOLD_PX = 3;
/** Step multiplier while Shift is held. */
export const COARSE_MULTIPLIER = 10;
/** Step multiplier while Alt is held. */
export const FINE_MULTIPLIER = 0.1;

/** The range and granularity a scrub moves within, read off the input element. */
export interface ScrubBounds {
    min: number;
    max: number;
    step: number;
}

/** Where a scrub stands after one pointer move. */
export interface ScrubPosition {
    /**
     * The value at sub-step precision, carried into the next move. The box only
     * ever shows `value`, but keeping the remainder here stops a slow drag from
     * stalling: at one pixel per move, a rounded value would never budge.
     */
    raw: number;
    /** What the box should show, rounded to the granularity in play. */
    value: number;
}

/** Reads a DOM attribute or input value as a number, falling back when it is blank or unparseable. */
export function readNumber(raw: unknown, fallback: number): number {
    const parsed = typeof raw === 'number' ? raw : parseFloat(String(raw ?? ''));
    return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Decimals `step` is written to, so a 0.1 step does not emit
 * 0.30000000000000004. Capped, because a step that arrived as a float artefact
 * would otherwise ask for twenty of them.
 */
export function stepDecimals(step: number): number {
    const text = String(step);
    const point = text.indexOf('.');
    if (point === -1) return 0;
    return Math.min(6, text.length - point - 1);
}

/** How far one step travels under the modifiers currently held. */
export function scrubMultiplier(modifiers: { shiftKey?: boolean; altKey?: boolean }): number {
    if (modifiers.shiftKey) return COARSE_MULTIPLIER;
    if (modifiers.altKey) return FINE_MULTIPLIER;
    return 1;
}

/** Bounds read off an input's `min`, `max` and `step` attributes, with the defaults a bare number box implies. */
export function scrubBounds(attrs: { min?: unknown; max?: unknown; step?: unknown }): ScrubBounds {
    return {
        min: readNumber(attrs.min, -Infinity),
        max: readNumber(attrs.max, Infinity),
        // A zero or negative step would freeze the drag or run it backwards.
        step: Math.abs(readNumber(attrs.step, 1)) || 1,
    };
}

/**
 * Moves a scrub on by one pointer delta.
 *
 * `raw` is clamped rather than only the shown value, so a drag that runs past
 * the maximum and comes back responds immediately instead of first unwinding
 * the overshoot it silently banked.
 */
export function advanceScrub(
    raw: number,
    deltaX: number,
    pixelsPerStep: number,
    multiplier: number,
    bounds: ScrubBounds,
): ScrubPosition {
    const effectiveStep = bounds.step * multiplier;
    const next = clamp(raw + (deltaX / pixelsPerStep) * effectiveStep, bounds.min, bounds.max);
    // Fine mode works below the step, so it needs a decimal the step does not.
    const decimals = stepDecimals(bounds.step) + (multiplier < 1 ? 1 : 0);
    return { raw: next, value: roundNum(next, decimals) };
}
