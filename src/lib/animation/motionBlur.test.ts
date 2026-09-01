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
import {
    MOTION_BLUR_GAIN,
    MOTION_BLUR_MAX_PX,
    MOTION_BLUR_MAX_SAMPLES,
    MOTION_BLUR_MIN_PX,
    MOTION_BLUR_REFERENCE_FPS,
    MOTION_BLUR_SAMPLE_SPACING_PX,
    MOTION_BLUR_STREAK_COVERAGE,
    isSmearVisible,
    smearVector,
    streakAlphas,
} from './motionBlur';
import { MS_PER_SECOND, PERCENT } from '../core/constants';

/**
 * Only the shutter maths is exercised here. The drawing around it runs against
 * a live Konva context, which these tests have no canvas for.
 */

/** What the copies composite to where they all overlap, drawn source-over. */
function composite(alphas: number[]): number {
    return 1 - alphas.reduce((clear, alpha) => clear * (1 - alpha), 1);
}

describe('streakAlphas', () => {
    it('spaces its copies evenly however long the smear is', () => {
        // A fixed sample count combs apart on a long smear and piles up on a
        // short one; the spacing is what has to stay constant.
        for (const smear of [2, 8, 30, 90]) {
            const taps = streakAlphas(smear, 1).length - 1;
            expect(taps).toBe(Math.min(
                MOTION_BLUR_MAX_SAMPLES,
                Math.ceil(smear / MOTION_BLUR_SAMPLE_SPACING_PX),
            ));
        }
    });

    it('caps the copy count however fast the glyph is going', () => {
        expect(streakAlphas(10_000, 1).length - 1).toBe(MOTION_BLUR_MAX_SAMPLES);
    });

    it('never spreads its copies further apart than the spacing', () => {
        // The banding regression: with too low a cap the count stops growing and
        // the gap between copies widens instead, so the longest and fastest
        // smears — the ones that most need to look smooth — are the ones that
        // come out as visible stripes.
        const longest = streakAlphas(MOTION_BLUR_MAX_PX, 1);
        expect(MOTION_BLUR_MAX_PX / (longest.length - 1))
            .toBeLessThanOrEqual(MOTION_BLUR_SAMPLE_SPACING_PX);
    });

    it('fades every copy back from the head', () => {
        const alphas = streakAlphas(60, 1);
        for (let i = 1; i < alphas.length; i += 1) {
            expect(alphas[i]).toBeLessThan(alphas[i - 1]);
        }
        expect(alphas[alphas.length - 1]).toBeGreaterThan(0);
    });

    it('composites to the same opacity however long the smear is', () => {
        // The multicolour bug: opacity used to move with the copy count, the
        // copy count moves with the smear length, and the smear length moves
        // with speed — so a bouncing line of text rippled light and dark as each
        // unit's speed oscillated through its own bounce.
        for (const smear of [1, 6, 20, 55, 120]) {
            expect(composite(streakAlphas(smear, 1)))
                .toBeCloseTo(MOTION_BLUR_STREAK_COVERAGE, 6);
        }
    });

    it('composites in proportion to the opacity it was asked for', () => {
        // Fade is the only thing that decides how bright a unit is; blur spreads
        // that light along the trail rather than deciding how much there is.
        for (const target of [0.25, 0.5, 0.8]) {
            expect(composite(streakAlphas(70, target)))
                .toBeCloseTo(target * MOTION_BLUR_STREAK_COVERAGE, 6);
        }
    });

    it('draws nothing for a unit that is fully faded out', () => {
        expect(streakAlphas(60, 0).every(alpha => alpha === 0)).toBe(true);
    });
});

describe('smearVector', () => {
    /** Pixels per unit progress that come out at exactly one pixel per frame. */
    const oneFramePerFrame = (durationMs: number) =>
        durationMs / (MS_PER_SECOND / MOTION_BLUR_REFERENCE_FPS);

    it('smears in proportion to how fast the travel is, not how far', () => {
        // The same distance in a fifth of the time is five times the streak,
        // which is the whole reason duration is an input.
        const slow = smearVector({ x: 60, y: 0 }, 1000, 100);
        const fast = smearVector({ x: 60, y: 0 }, 200, 100);
        expect(fast.x).toBeCloseTo(slow.x * 5, 6);
    });

    it('opens the shutter to the gain at full intensity', () => {
        const smear = smearVector({ x: oneFramePerFrame(800), y: 0 }, 800, PERCENT);
        expect(smear.x).toBeCloseTo(MOTION_BLUR_GAIN, 6);
    });

    it('scales with intensity', () => {
        const full = smearVector({ x: 60, y: 0 }, 1000, 100);
        const half = smearVector({ x: 60, y: 0 }, 1000, 50);
        expect(half.x).toBeCloseTo(full.x / 2, 6);
    });

    it('points along the direction of travel', () => {
        const smear = smearVector({ x: -30, y: 40 }, 1000, 100);
        // Direction, not magnitude: the copies trail the negative of this, and a
        // sign error there draws the trail in front of the object.
        const length = Math.hypot(smear.x, smear.y);
        expect(smear.x / length).toBeCloseTo(-0.6, 6);
        expect(smear.y / length).toBeCloseTo(0.8, 6);
    });

    it('never streaks past the ceiling however fast the travel is', () => {
        const smear = smearVector({ x: 1e6, y: 1e6 }, 100, 100);
        expect(Math.hypot(smear.x, smear.y)).toBeCloseTo(MOTION_BLUR_MAX_PX, 6);
    });

    it('smears nothing for a subject that is not moving', () => {
        expect(smearVector({ x: 0, y: 0 }, 500, 100)).toEqual({ x: 0, y: 0 });
    });

    it('smears nothing for an animation with no duration', () => {
        // A zero duration divides the speed by zero; the guard is what keeps an
        // instant animation from reporting an infinite streak.
        expect(smearVector({ x: 60, y: 0 }, 0, 100)).toEqual({ x: 0, y: 0 });
    });
});

describe('isSmearVisible', () => {
    it('ignores a streak too short to clear the head', () => {
        expect(isSmearVisible({ x: MOTION_BLUR_MIN_PX / 2, y: 0 })).toBe(false);
        expect(isSmearVisible({ x: MOTION_BLUR_MIN_PX, y: 0 })).toBe(true);
    });

    it('treats an absent smear as nothing to draw', () => {
        expect(isSmearVisible(undefined)).toBe(false);
    });
});
