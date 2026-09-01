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
import { sanitizeAnimationTiming, isPointSpan, isPointAnimation, DEFAULT_ANIMATION_DURATION_MS } from './animationTiming';

describe('sanitizeAnimationTiming', () => {
    it('passes a sane timing through unchanged', () => {
        expect(sanitizeAnimationTiming(250, 800)).toEqual({ delay: 250, duration: 800 });
    });

    it('keeps a zero duration, which evaluates as an instant jump', () => {
        expect(sanitizeAnimationTiming(0, 0)).toEqual({ delay: 0, duration: 0 });
    });

    it('substitutes the default for a duration that is not a number', () => {
        // A NaN duration made the playback loop read its own end time as NaN and
        // stop on the first frame, taking the whole scene down with it.
        expect(sanitizeAnimationTiming(0, NaN).duration).toBe(DEFAULT_ANIMATION_DURATION_MS);
        expect(sanitizeAnimationTiming(0, undefined).duration).toBe(DEFAULT_ANIMATION_DURATION_MS);
        expect(sanitizeAnimationTiming(0, Infinity).duration).toBe(DEFAULT_ANIMATION_DURATION_MS);
    });

    it('floors a negative duration, which would otherwise never complete', () => {
        expect(sanitizeAnimationTiming(0, -500).duration).toBe(0);
    });

    it('floors a negative delay to the start of the timeline', () => {
        expect(sanitizeAnimationTiming(-200, 500).delay).toBe(0);
    });

    it('treats a delay that is not a number as no delay', () => {
        expect(sanitizeAnimationTiming(NaN, 500).delay).toBe(0);
        expect(sanitizeAnimationTiming(undefined, 500).delay).toBe(0);
    });
});

describe('isPointSpan', () => {
    const span = (start: number, end: number, data?: unknown) =>
        ({ start, end, data }) as Parameters<typeof isPointSpan>[0];

    it('calls a zero-length item a point', () => {
        // The case the timeline used to draw as a sliver: an animation with no
        // duration has no span, so it belongs on screen as a keyframe.
        expect(isPointSpan(span(1000, 1000))).toBe(true);
    });

    it('leaves an ordinary span alone', () => {
        expect(isPointSpan(span(1000, 2000))).toBe(false);
    });

    it('does not call a one-millisecond span a point', () => {
        // Deliberately exact rather than a tolerance: a short animation is still
        // an animation, and rounding one into a keyframe would hide it.
        expect(isPointSpan(span(1000, 1001))).toBe(false);
    });

    it('keeps treating an inherently instantaneous animation as a point', () => {
        expect(isPointSpan(span(0, 1000, { to: { display: false } }))).toBe(true);
        expect(isPointSpan(span(0, 1000, { to: { videoFreezeTime: 2 } }))).toBe(true);
    });

    it('survives an item carrying no animation data', () => {
        expect(isPointSpan(span(0, 500))).toBe(false);
        expect(isPointSpan(span(0, 500, null))).toBe(false);
    });
});

describe('isPointAnimation', () => {
    it('calls a freeze a moment even with no freeze time on it', () => {
        // Clearing the checkbox writes `videoFreezeTime: undefined`, and the
        // merge keeps the key present with that value, so the marker the span
        // test reads is gone while the animation is still a freeze.
        expect(isPointAnimation({ type: 'videoFreeze', to: {} })).toBe(true);
        expect(isPointAnimation({ type: 'videoFreeze', to: { videoFreezeTime: undefined } })).toBe(true);
    });

    it('calls a visibility toggle a moment however long it says it is', () => {
        // The panel seeds every new animation with a duration of 1000 whatever
        // its type, so this is what any visibility animation made through the
        // panel looks like: the timeline drew a diamond and the animation list
        // read '1.00s' for the same one.
        expect(isPointAnimation({ type: 'display', to: { display: false } })).toBe(true);
    });

    it('calls an ordinary animation a span', () => {
        expect(isPointAnimation({ type: 'move', to: { x: 100 } })).toBe(false);
        expect(isPointAnimation({ type: 'move' })).toBe(false);
        expect(isPointAnimation({})).toBe(false);
    });

    it('does not read a duration, which is what separates it from isPointSpan', () => {
        // A clamp truncating an animation past the end of a shortened scene
        // leaves duration 0 behind. That is a zero-width span, and isPointSpan
        // says so; it is not a keyframe, and this must not say it is.
        expect(isPointAnimation({ type: 'move', to: { x: 100 } })).toBe(false);
        expect(isPointSpan({ start: 4000, end: 4000, data: { to: { x: 100 } } })).toBe(true);
    });
});
