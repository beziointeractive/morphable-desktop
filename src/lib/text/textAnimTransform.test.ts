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
import type { ActiveTextAnimation, TextAnimKind, TextAnimSpec } from '@/engine/Types';
import type { EasingName } from '../core/constants';
import { DEFAULT_TEXT_ANIM } from './textAnimSpec';
import { parseColor } from '../core/colorFormat';
import {
    IDENTITY_UNIT_TRANSFORM,
    composeUnitTransforms,
    unitTransform,
    type UnitTransform,
} from './textAnimTransform';
import {
    ELASTICITY_CURVE,
    ELASTICITY_SCALE,
    MIX_WEIGHTS,
    SCALE_MAX,
} from './textAnimConstants';

const WIDTH = 400;
const HEIGHT = 100;
const ALL_KINDS: TextAnimKind[] = ['bounce', 'typewriter', 'snapping', 'mix'];
/** A sweep across a unit's window, fine enough to catch a bounce mid-swing. */
const SAMPLES = Array.from({ length: 41 }, (_, i) => i / 40);

function active(
    spec: Partial<TextAnimSpec>,
    progress: number,
    durationMs = 1000,
    easingName: EasingName = 'linear',
): ActiveTextAnimation {
    return {
        animId: 'a1',
        spec: { ...DEFAULT_TEXT_ANIM, stagger: 0, fade: false, ...spec },
        progress,
        durationMs,
        easingName,
    };
}

/** The single-unit transform, which is the case every assertion here is about. */
function one(spec: Partial<TextAnimSpec>, progress: number, durationMs = 1000): UnitTransform {
    return unitTransform(active(spec, progress, durationMs), 0, 1, WIDTH, HEIGHT);
}

/** One unit out of several, which is the only case a stagger or a spread shapes. */
function ofMany(
    spec: Partial<TextAnimSpec>,
    progress: number,
    unitIndex: number,
    unitCount = 4,
): UnitTransform {
    return unitTransform(active(spec, progress), unitIndex, unitCount, WIDTH, HEIGHT);
}

/** The same, on a curved easing rather than the default linear one. */
function eased(spec: Partial<TextAnimSpec>, progress: number, easingName: EasingName): UnitTransform {
    return unitTransform(active(spec, progress, 1000, easingName), 0, 1, WIDTH, HEIGHT);
}

describe('unitTransform — travel', () => {
    it('places an entrance at the full offset before it starts', () => {
        const t = one({ mode: 'in', direction: 'up', offset: 50, kind: 'snapping' }, 0);
        expect(t.dy).toBeCloseTo(HEIGHT * 0.5, 10);
        expect(t.dx).toBeCloseTo(0, 10);
    });

    it('measures a vertical offset against height and a horizontal one against width', () => {
        // The same 50% has to read as the same amount of motion whichever way a
        // title is shaped, which it cannot if both axes measure the same edge.
        const up = one({ direction: 'up', offset: 50, kind: 'snapping' }, 0);
        const left = one({ direction: 'left', offset: 50, kind: 'snapping' }, 0);
        expect(up.dy).toBeCloseTo(50, 10);
        expect(left.dx).toBeCloseTo(200, 10);
    });

    it('sends an exit away in the direction it names', () => {
        // Getting the sign wrong makes every exit fly out of the side an entrance
        // would have come in from, which looks deliberate and is not.
        const entering = one({ mode: 'in', direction: 'up', offset: 50, kind: 'snapping' }, 0);
        const leaving = one({ mode: 'out', direction: 'up', offset: 50, kind: 'snapping' }, 1);
        expect(entering.dy).toBeGreaterThan(0);
        expect(leaving.dy).toBeCloseTo(-entering.dy, 10);
    });

    it('leaves an exit at rest before it begins', () => {
        expect(one({ mode: 'out', kind: 'snapping' }, 0).dy).toBeCloseTo(0, 10);
    });

    it('never travels for typewriter', () => {
        // The offset slider is deliberately inert for this kind: it appears, it
        // does not arrive from somewhere.
        for (const progress of [0, 0.25, 0.5, 0.75, 1]) {
            const t = one({ kind: 'typewriter', offset: 100 }, progress);
            expect(t.dx).toBeCloseTo(0, 10);
            expect(t.dy).toBeCloseTo(0, 10);
        }
    });
});

describe('unitTransform — resting state', () => {
    it('settles an entrance to exactly the identity', () => {
        // Chaining rests on this: a finished entrance that is a hair off identity
        // displaces and dims every exit that follows it on the same object.
        for (const kind of ALL_KINDS) {
            const t = one({ kind, mode: 'in' }, 1);
            expect(t.dx).toBeCloseTo(0, 10);
            expect(t.dy).toBeCloseTo(0, 10);
            expect(t.scaleX).toBeCloseTo(1, 10);
            expect(t.scaleY).toBeCloseTo(1, 10);
            expect(t.alpha).toBeCloseTo(1, 10);
        }
    });

    it('leaves an exit at the identity before it begins', () => {
        for (const kind of ALL_KINDS) {
            const t = one({ kind, mode: 'out' }, 0);
            expect(t.dx).toBeCloseTo(0, 10);
            expect(t.dy).toBeCloseTo(0, 10);
            expect(t.scaleX).toBeCloseTo(1, 10);
            expect(t.scaleY).toBeCloseTo(1, 10);
            expect(t.alpha).toBeCloseTo(1, 10);
        }
    });
});

describe('unitTransform — kinds', () => {
    it('carries a bounce unit past its resting place and back', () => {
        // The whole point of the kind: dy crosses zero and comes back, where
        // snapping only ever approaches zero from one side.
        const spec = { kind: 'bounce' as const, direction: 'up' as const, offset: 50 };
        const track = SAMPLES.map(p => one(spec, p).dy);
        expect(track.some(dy => dy < -1)).toBe(true);
        expect(track.some(dy => dy > 1)).toBe(true);
    });

    it('rings more times at a higher bounce frequency', () => {
        // Frequency counts overshoots, so it has to change how many times the
        // unit crosses its resting place, not merely how far it goes.
        const shared = {
            kind: 'bounce' as const, direction: 'up' as const, offset: 50, bounceDecay: 0,
        };
        const crossings = (frequency: number) => {
            const track = SAMPLES.map(p => one({ ...shared, bounceFrequency: frequency }, p).dy);
            return track.filter((dy, i) => i > 0 && Math.sign(dy) !== Math.sign(track[i - 1])).length;
        };
        expect(crossings(4)).toBeGreaterThan(crossings(1));
    });

    it('swings further at a higher bounce amplitude', () => {
        const shared = { kind: 'bounce' as const, direction: 'up' as const, offset: 50 };
        const furthestPast = (amplitude: number) => Math.min(
            ...SAMPLES.map(p => one({ ...shared, bounceAmplitude: amplitude }, p).dy),
        );
        expect(furthestPast(90)).toBeLessThan(furthestPast(20));
    });

    it('stops bouncing sooner at a higher decay', () => {
        // Measured late in the window, where a fast decay has already settled
        // and a slow one is still moving.
        const shared = { kind: 'bounce' as const, direction: 'up' as const, offset: 50 };
        const lateSwing = (decay: number) => Math.max(
            ...[0.7, 0.8, 0.9].map(p => Math.abs(one({ ...shared, bounceDecay: decay }, p).dy)),
        );
        expect(lateSwing(100)).toBeLessThan(lateSwing(0));
    });

    it('paces a bounce by even time rather than by the easing curve', () => {
        // An ease-out flattens as it approaches the end, so equal steps along it
        // take progressively longer in real time. Running the spring on that
        // clock stretched each period a little further than the last, and the
        // bounces ground to a crawl before the animation finished. A spring is
        // its own arrival curve, so it reads the even clock and comes out
        // identical whatever easing the animation carries.
        const spec = { kind: 'bounce' as const, direction: 'up' as const, offset: 50 };
        for (const p of SAMPLES) {
            expect(eased(spec, p, 'easeOutCubic').dy).toBeCloseTo(one(spec, p).dy, 12);
            expect(eased(spec, p, 'easeInExpo').dy).toBeCloseTo(one(spec, p).dy, 12);
        }
    });

    it('still lets the easing curve shape a snapping arrival', () => {
        // Even time is a bounce concession, not a blanket one — the kinds that do
        // not oscillate must keep responding to the easing control.
        const spec = { kind: 'snapping' as const, direction: 'up' as const, offset: 50 };
        expect(eased(spec, 0.2, 'easeInExpo').dy).not.toBeCloseTo(one(spec, 0.2).dy, 3);
    });

    it('does not wobble the size of a bouncing glyph', () => {
        // Squash-and-stretch driven off the ringing is what made this jitter:
        // the oscillation is fast by design, and a glyph whose size tracks it
        // reads as flicker rather than as weight.
        const spec = { kind: 'bounce' as const, direction: 'up' as const, offset: 50 };
        for (const p of SAMPLES) {
            expect(one(spec, p).scaleX).toBe(1);
            expect(one(spec, p).scaleY).toBe(1);
        }
    });

    it('never overshoots for snapping', () => {
        // The defining requirement of the kind: it caps, it does not spring past.
        for (let p = 0; p <= 1.0001; p += 0.02) {
            expect(one({ kind: 'snapping', direction: 'up', offset: 50 }, p).dy)
                .toBeGreaterThanOrEqual(-1e-9);
        }
    });

    it('holds a snapping unit still once it has arrived', () => {
        // The hold is what reads as a hard stop rather than as a fast ease.
        const spec = { kind: 'snapping' as const, direction: 'up' as const, offset: 50 };
        expect(one(spec, 0.7).dy).toBeCloseTo(0, 10);
        expect(one(spec, 0.95).dy).toBeCloseTo(0, 10);
    });

    it('pops a typewriter unit up from a smaller scale', () => {
        expect(one({ kind: 'typewriter' }, 0).scaleX).toBeLessThan(1);
        expect(one({ kind: 'typewriter' }, 0).alpha).toBe(0);
    });

    it('blends all three behaviours into every mix unit', () => {
        // Guards a regression to assigning one kind per unit, which still looks
        // animated and so passes any test that only checks "something moved".
        const at = 0.4;
        const shared = { direction: 'up' as const, offset: 50 };
        const parts = (['bounce', 'typewriter', 'snapping'] as const)
            .map(kind => one({ ...shared, kind }, at));
        const expectedDy = parts[0].dy * MIX_WEIGHTS.bounce
            + parts[1].dy * MIX_WEIGHTS.typewriter
            + parts[2].dy * MIX_WEIGHTS.snapping;

        const mixed = one({ ...shared, kind: 'mix' }, at);
        expect(mixed.dy).toBeCloseTo(expectedDy, 10);
        expect(mixed.alpha).toBeCloseTo(parts[1].alpha, 10);
        for (const part of parts) expect(mixed.dy).not.toBeCloseTo(part.dy, 6);
    });
});

describe('unitTransform — fade', () => {
    it('fades from the floor its intensity sets', () => {
        expect(one({ kind: 'snapping', fade: true, fadeIntensity: 100 }, 0).alpha).toBeCloseTo(0, 10);
        expect(one({ kind: 'snapping', fade: true, fadeIntensity: 50 }, 0).alpha).toBeCloseTo(0.5, 10);
    });

    it('fades a travelling unit in step with its journey, not with the clock', () => {
        // The kinds ease hard: a snapping unit used to cover 94% of its distance
        // while under 30% opaque, then fade in standing still — which reads as no
        // movement at all and made it indistinguishable from a typewriter.
        // Opacity now tracks arrival, so half the journey left is half visible.
        const travel = WIDTH * 0.5;
        const spec = {
            kind: 'snapping' as const, direction: 'left' as const, offset: 50,
            fade: true, fadeIntensity: 100,
        };
        for (const p of [0.05, 0.1, 0.2, 0.3]) {
            const t = one(spec, p);
            expect(t.alpha).toBeCloseTo(1 - Math.abs(t.dx) / travel, 10);
        }
    });

    it('does not pulse a bouncing unit in step with its spring', () => {
        // Opacity rides the settling envelope rather than the position, which
        // swings either side of the target — a fade following that would flicker
        // once per bounce.
        const spec = {
            kind: 'bounce' as const, direction: 'up' as const, offset: 50,
            fade: true, fadeIntensity: 100,
        };
        const alphas = SAMPLES.map(p => one(spec, p).alpha);
        for (let i = 1; i < alphas.length; i += 1) {
            expect(alphas[i]).toBeGreaterThanOrEqual(alphas[i - 1]);
        }
    });

    it('agrees with the toggle at zero intensity', () => {
        // The switch and the slider must not disagree about what "no fade" means.
        expect(one({ kind: 'snapping', fade: true, fadeIntensity: 0 }, 0).alpha).toBe(1);
        expect(one({ kind: 'snapping', fade: false }, 0).alpha).toBe(1);
    });
});

describe('unitTransform — motion blur', () => {
    const blurred = { kind: 'snapping' as const, direction: 'up' as const, offset: 50, motionBlur: true };

    it('draws no streak once the unit has settled', () => {
        // The streak is derived from the slope of the arrival curve, so it fades
        // out on its own as the unit stops rather than needing a taper of its own.
        expect(Math.hypot(one(blurred, 1).smearX, one(blurred, 1).smearY)).toBeCloseTo(0, 6);
    });

    it('streaks while the unit is travelling', () => {
        expect(Math.abs(one(blurred, 0.1).smearY)).toBeGreaterThan(0);
    });

    it('streaks against the direction of travel, so the ghosts trail behind', () => {
        // An entrance from below moves upward, so the smear points up and the
        // renderer lays its ghosts down towards where the glyph came from.
        expect(one(blurred, 0.1).smearY).toBeLessThan(0);
    });

    it('streaks a short animation harder than a long one over the same distance', () => {
        // Dropping the duration term leaves the blur a function of travel alone,
        // so a four-second drift smears as hard as a 200ms snap.
        const quick = Math.abs(one(blurred, 0.2, 200).smearY);
        const slow = Math.abs(one(blurred, 0.2, 4000).smearY);
        expect(quick).toBeGreaterThan(slow);
    });

    it('leaves a typewriter unstreaked whatever the intensity', () => {
        // Blur is defined on translation, and a typewriter does not translate.
        const t = one({ kind: 'typewriter', motionBlur: true, motionBlurIntensity: 100 }, 0.3);
        expect(t.smearX).toBe(0);
        expect(t.smearY).toBe(0);
    });

    it('draws nothing when the toggle is off', () => {
        expect(one({ ...blurred, motionBlur: false }, 0.2).smearY).toBe(0);
    });
});

describe('unitTransform — position, scale and rotation', () => {
    it('leaves an animation that sets none of them exactly as it was', () => {
        // The guarantee that adding three controls changed nothing already
        // authored: neutral defaults must fall out of the arithmetic, not merely
        // out of the panel not showing them.
        for (const kind of ALL_KINDS) {
            for (const p of [0, 0.2, 0.5, 1]) {
                const t = one({ kind, direction: 'up', offset: 50 }, p);
                expect(t.rotation).toBeCloseTo(0, 12);
                expect(Number.isFinite(t.dx)).toBe(true);
                expect(Number.isFinite(t.scaleX)).toBe(true);
            }
        }
    });

    it('adds the position to the direction travel rather than replacing it', () => {
        // The whole point of the control: offset keeps working and position
        // extends it, so the two combine into a diagonal.
        const shared = { kind: 'snapping' as const, direction: 'up' as const, offset: 50 };
        const travelOnly = one(shared, 0);
        const both = one({ ...shared, positionX: -25 }, 0);
        expect(both.dy).toBeCloseTo(travelOnly.dy, 10);
        expect(both.dx).toBeCloseTo(-WIDTH * 0.25, 10);
    });

    it('measures X against the width and Y against the height', () => {
        const t = one({ kind: 'snapping', offset: 0, positionX: 50, positionY: 50 }, 0);
        expect(t.dx).toBeCloseTo(WIDTH * 0.5, 10);
        expect(t.dy).toBeCloseTo(HEIGHT * 0.5, 10);
    });

    it('sends an exit to the position an entrance would have come from', () => {
        const shared = { kind: 'snapping' as const, offset: 0, positionX: 40, positionY: -20 };
        const entering = one({ ...shared, mode: 'in' }, 0);
        const leaving = one({ ...shared, mode: 'out' }, 1);
        expect(leaving.dx).toBeCloseTo(entering.dx, 10);
        expect(leaving.dy).toBeCloseTo(entering.dy, 10);
    });

    it('settles the scale and the rotation to exactly rest', () => {
        // Chaining depends on it: a finished entrance that is a hair off identity
        // leaves every exit after it turned or resized.
        for (const kind of ALL_KINDS) {
            const t = one({ kind, mode: 'in', positionX: 60, scale: 2.5, rotation: 45 }, 1);
            expect(t.dx).toBeCloseTo(0, 10);
            expect(t.scaleX).toBeCloseTo(1, 10);
            expect(t.scaleY).toBeCloseTo(1, 10);
            expect(t.rotation).toBeCloseTo(0, 10);
        }
    });

    it('starts at the scale and the rotation it was given', () => {
        const t = one({ kind: 'snapping', scale: 2, rotation: 45 }, 0);
        expect(t.scaleX).toBeCloseTo(2, 10);
        expect(t.rotation).toBeCloseTo(45, 10);
    });

    it('ignores the position on a typewriter, exactly as it ignores the offset', () => {
        // That kind is defined by not travelling, and a position is travel. This
        // is the whole reason scale and rotation need a progress of their own.
        for (const p of [0, 0.3, 0.7, 1]) {
            const t = one({ kind: 'typewriter', offset: 100, positionX: 80, positionY: -80 }, p);
            expect(t.dx).toBeCloseTo(0, 10);
            expect(t.dy).toBeCloseTo(0, 10);
        }
    });

    it('still scales and rotates a typewriter', () => {
        // The kind opts out of travel, not of everything: an explicit scale
        // multiplies its own pop rather than being ignored with the position.
        const turned = one({ kind: 'typewriter', rotation: 90 }, 0);
        expect(turned.rotation).toBeCloseTo(90, 10);

        const popOnly = one({ kind: 'typewriter', scale: 1 }, 0);
        const doubled = one({ kind: 'typewriter', scale: 2 }, 0);
        expect(doubled.scaleX).toBeCloseTo(popOnly.scaleX * 2, 10);
    });

    it('never mirrors a glyph, however large the scale', () => {
        // A linear blend drove `1 + (scale - 1) * u` negative once the pose curve
        // carried past its target, which flipped the text — visible from about
        // 7x on bounce. A scale is a ratio and is interpolated as one, so it
        // cannot cross zero at any value the spec admits.
        for (const kind of ALL_KINDS) {
            for (const scale of [2, 8, 12, 20, SCALE_MAX]) {
                for (const p of SAMPLES) {
                    // Full elasticity is the worst case: it multiplies the very
                    // overshoot that used to drive the linear blend negative.
                    expect(one({ kind, offset: 0, scale, elasticity: 100 }, p).scaleX)
                        .toBeGreaterThan(0);
                }
            }
        }
    });

    it('shrinks by an even ratio rather than an even amount', () => {
        // Halfway through, a geometric settle from 100x sits at 10x; a linear one
        // would still be at 50x and do nine tenths of the shrink at the very end.
        const half = one({ kind: 'snapping', offset: 0, scale: 16, elasticity: 0 }, 0.15);
        const quarter = one({ kind: 'snapping', offset: 0, scale: 4, elasticity: 0 }, 0.15);
        expect(half.scaleX).toBeCloseTo(quarter.scaleX ** 2, 6);
    });

    it('damps the pose overshoot by the elasticity, down to none at zero', () => {
        const scaleAt = (elasticity: number) => Math.min(
            ...SAMPLES.map(p => one({ kind: 'bounce', offset: 0, scale: 12, elasticity }, p).scaleX),
        );
        expect(scaleAt(0)).toBeCloseTo(1, 10);
        expect(scaleAt(50)).toBeGreaterThan(scaleAt(100));
        expect(scaleAt(50)).toBeLessThan(1);
    });

    it('damps the rotation overshoot on the same slider', () => {
        // One control for the pose, not one per property: size and angle settle
        // on the same curve, so they spring by the same amount.
        const past = (elasticity: number) => Math.min(
            ...SAMPLES.map(p => one({ kind: 'bounce', offset: 0, rotation: 45, elasticity }, p).rotation),
        );
        expect(past(0)).toBeCloseTo(0, 10);
        expect(past(100)).toBeLessThan(past(50));
    });

    it('puts the natural spring at the middle of the slider, not at its end', () => {
        // The two constants are chosen together to make the midpoint neutral, so
        // the default can sit there and the top half exaggerate past it. Nothing
        // else pins that relationship, and either one moving alone breaks it.
        expect(ELASTICITY_SCALE * Math.pow(0.5, ELASTICITY_CURVE)).toBeCloseTo(1, 12);
        expect(DEFAULT_TEXT_ANIM.elasticity).toBe(50);
    });

    it('leaves the pose exactly on the kind’s own spring at the default', () => {
        // What "neutral" means, checked rather than asserted by construction: for
        // bounce the pose and the travel share one curve, so at the midpoint an
        // angle must be exactly as far through its swing as the offset is.
        const spec = {
            kind: 'bounce' as const, direction: 'up' as const, offset: 50, rotation: 45,
            elasticity: DEFAULT_TEXT_ANIM.elasticity,
        };
        for (const p of SAMPLES) {
            const t = one(spec, p);
            expect(t.rotation / 45).toBeCloseTo(t.dy / (HEIGHT * 0.5), 10);
        }
    });

    it('leaves no spring at all at zero', () => {
        // Rotation, because it is pure pose — no kind contributes an angle of its
        // own, so anything non-monotone here is elasticity's doing. Clipping only
        // the overshoot used to leave a bounce's ring underneath it, so the angle
        // reached upright, drifted back out a degree or two and settled again.
        for (const kind of ALL_KINDS) {
            const track = SAMPLES.map(p =>
                one({ kind, offset: 0, rotation: 45, elasticity: 0 }, p).rotation);
            for (let i = 1; i < track.length; i += 1) {
                expect(track[i]).toBeLessThanOrEqual(track[i - 1] + 1e-9);
            }
            expect(track[track.length - 1]).toBeCloseTo(0, 10);
        }
    });

    it('shrinks a scale straight down at zero, without bulging back past its target', () => {
        // Excludes typewriter, whose own pop scale overshoots whatever the pose
        // is doing — that is the kind's character, not the pose's spring.
        for (const kind of ['bounce', 'snapping', 'mix'] as TextAnimKind[]) {
            const track = SAMPLES.map(p =>
                one({ kind, offset: 0, scale: 8, elasticity: 0 }, p).scaleX);
            for (let i = 1; i < track.length; i += 1) {
                expect(track[i]).toBeLessThanOrEqual(track[i - 1] + 1e-9);
            }
            expect(track[track.length - 1]).toBeCloseTo(1, 10);
        }
    });

    it('reaches far past that spring at the top of the slider', () => {
        const past = (elasticity: number) => Math.min(
            ...SAMPLES.map(p => one({ kind: 'bounce', offset: 0, rotation: 45, elasticity }, p).rotation),
        );
        expect(past(100)).toBeCloseTo(past(50) * ELASTICITY_SCALE, 10);
    });

    it('leaves the travel springing whatever the elasticity says', () => {
        // Elasticity shapes the pose, not the journey — the bounce controls
        // already own that, and folding the two together would make the offset
        // stop bouncing when a rotation was calmed down.
        const spec = { kind: 'bounce' as const, direction: 'up' as const, offset: 50 };
        for (const p of SAMPLES) {
            expect(one({ ...spec, elasticity: 0 }, p).dy).toBeCloseTo(one(spec, p).dy, 12);
        }
    });

    it('smears along a position-only entrance', () => {
        // Guards the blur reading the direction travel alone: with no offset set
        // there would be nothing to derive a velocity from.
        const t = one({
            kind: 'snapping', offset: 0, positionX: -60, motionBlur: true,
        }, 0.1);
        expect(Math.abs(t.smearX)).toBeGreaterThan(0);
    });

    it('does not smear a glyph that only grows or turns', () => {
        // A decision rather than an oversight: something changing size or angle
        // in place is not travelling.
        const t = one({
            kind: 'snapping', offset: 0, scale: 3, rotation: 180, motionBlur: true,
        }, 0.1);
        expect(t.smearX).toBe(0);
        expect(t.smearY).toBe(0);
    });
});

describe('composeUnitTransforms', () => {
    it('leaves a transform untouched when composed with the identity', () => {
        const t: UnitTransform = {
            dx: 3, dy: -4, scaleX: 0.5, scaleY: 2, rotation: 30, alpha: 0.25, smearX: 1, smearY: -1,
            fill: null, shadow: null,
        };
        expect(composeUnitTransforms(t, IDENTITY_UNIT_TRANSFORM)).toEqual(t);
        expect(composeUnitTransforms(IDENTITY_UNIT_TRANSFORM, t)).toEqual(t);
    });

    it('adds offsets and rotations, and multiplies scale and opacity', () => {
        // Rotation has to add like an offset does — multiplying or overwriting it
        // would drop one of two text animations stacked on the same glyph.
        const a: UnitTransform = {
            dx: 1, dy: 2, scaleX: 2, scaleY: 3, rotation: 20, alpha: 0.5, smearX: 1, smearY: 0,
            fill: null, shadow: null,
        };
        const b: UnitTransform = {
            dx: 4, dy: 8, scaleX: 0.5, scaleY: 2, rotation: -5, alpha: 0.5, smearX: 2, smearY: 3,
            fill: null, shadow: null,
        };
        expect(composeUnitTransforms(a, b)).toEqual({
            dx: 5, dy: 10, scaleX: 1, scaleY: 6, rotation: 15, alpha: 0.25, smearX: 3, smearY: 3,
            fill: null, shadow: null,
        });
    });
});

describe('unitTransform — colour and shadow', () => {
    const TINT = '#ff3366';

    it('carries the whole colour before a unit starts and none of it at rest', () => {
        const start = one({ kind: 'snapping', colorEnabled: true, color: TINT }, 0);
        expect(start.fill).toEqual({ color: TINT, mix: 1 });
        // Null rather than a mix of zero: a settled animation has to stop
        // claiming the colour so a later one can take it over.
        expect(one({ kind: 'snapping', colorEnabled: true, color: TINT }, 1).fill).toBeNull();
    });

    it('says nothing about the colour when the animation does not set one', () => {
        expect(one({ kind: 'snapping', colorEnabled: false }, 0).fill).toBeNull();
    });

    it('ends an exit in the colour rather than starting there', () => {
        // An `out` is the time-reverse of an `in`, so the displaced end is the
        // finish — the colour has to follow the pose, not the clock.
        const spec = { kind: 'snapping' as const, mode: 'out' as const, colorEnabled: true };
        expect(one(spec, 0).fill).toBeNull();
        expect(one(spec, 1).fill?.mix).toBeCloseTo(1, 10);
    });

    it('folds the opacity into the colour it hands the renderer', () => {
        const t = one({ kind: 'snapping', colorEnabled: true, color: TINT, colorOpacity: 50 }, 0);
        expect(parseColor(t.fill!.color)?.alpha).toBeCloseTo(0.5, 2);
        expect(parseColor(t.fill!.color)?.rgb).toEqual({ r: 255, g: 51, b: 102 });
    });

    it('keeps the mix inside its two ends however far the pose springs', () => {
        // Elasticity carries the pose past its target, and extrapolating a colour
        // outside its endpoints only clips — which reads as a flicker, not a spring.
        for (const at of SAMPLES) {
            const t = one({ kind: 'bounce', elasticity: 100, colorEnabled: true, shadow: true }, at);
            expect(t.fill === null || (t.fill.mix >= 0 && t.fill.mix <= 1)).toBe(true);
            expect(t.shadow === null || (t.shadow.mix >= 0 && t.shadow.mix <= 1)).toBe(true);
        }
    });

    it('settles the shadow on the same curve as the colour', () => {
        const spec = { kind: 'snapping' as const, colorEnabled: true, shadow: true };
        const at = one(spec, 0.3);
        expect(at.shadow?.mix).toBeCloseTo(at.fill!.mix, 10);
    });

    it('hands the shadow over in object pixels, not device ones', () => {
        const t = one({
            kind: 'snapping', shadow: true, shadowBlur: 12, shadowOffsetX: -3, shadowOffsetY: 6,
        }, 0);
        expect(t.shadow).toMatchObject({ blur: 12, offsetX: -3, offsetY: 6 });
    });
});

describe('composeUnitTransforms — colour', () => {
    const tinted = (color: string): UnitTransform => ({
        ...IDENTITY_UNIT_TRANSFORM,
        fill: { color, mix: 0.5 },
    });

    it('lets a live animation take the colour from a settled one', () => {
        const settled = IDENTITY_UNIT_TRANSFORM;
        expect(composeUnitTransforms(settled, tinted('#00ff00')).fill)
            .toEqual({ color: '#00ff00', mix: 0.5 });
        expect(composeUnitTransforms(tinted('#00ff00'), settled).fill)
            .toEqual({ color: '#00ff00', mix: 0.5 });
    });

    it('gives the later animation the colour when both are still tinting', () => {
        // Colours cannot be summed or multiplied the way the rest of the
        // transform is, so the rule is the runtime's own: last writer wins.
        expect(composeUnitTransforms(tinted('#00ff00'), tinted('#0000ff')).fill?.color)
            .toBe('#0000ff');
    });
});

describe('unitTransform — how long the paint lasts', () => {
    /** Unit 0 of 4 at full stagger owns only the first quarter of the span. */
    const colourAt = (transition: number, progress: number) => ofMany({
        kind: 'snapping', stagger: 100, colorEnabled: true, colorTransition: transition,
    }, progress, 0).fill;

    it('drops the colour with the pose when the transition is nothing', () => {
        // A fifth of the way through the animation this unit has long since
        // landed, and at zero the colour lands with it.
        expect(colourAt(0, 0.2)).toBeNull();
    });

    it('fades a unit off evenly across its own slot', () => {
        // Unit 0 of 4 at full transition owns the first quarter of the span, and
        // fades across the whole of it. Even, with no hold in front: a colour
        // that sits unchanged stops reading as a transition and starts reading
        // as the colour the text is.
        expect(colourAt(100, 0.05)?.mix).toBeCloseTo(0.8, 6);
        expect(colourAt(100, 0.15)?.mix).toBeCloseTo(0.4, 6);
        expect(colourAt(100, 0.225)?.mix).toBeCloseTo(0.1, 6);
    });

    it('finishes the first of two words by the halfway mark', () => {
        // The acceptance criterion, in the terms it was given: two words at
        // `resolution: 'word'` and full transition, and at 50% played the first
        // is already at its target colour while the second has not begun. The
        // transition divides the span between the units the way `stagger`
        // divides it for their arrivals.
        const word = (unit: number, progress: number) => ofMany({
            kind: 'snapping', stagger: 0, colorEnabled: true, colorTransition: 100,
        }, progress, unit, 2).fill?.mix ?? 0;

        expect(word(0, 0.5)).toBe(0);
        expect(word(1, 0.5)).toBeCloseTo(1, 6);
        // And each covers its own half, rather than one long crossfade.
        expect(word(0, 0.25)).toBeCloseTo(0.5, 6);
        expect(word(1, 0.75)).toBeCloseTo(0.5, 6);
    });

    it('offsets the paint the same however fast the text enters', () => {
        // The transition is the paint's own stagger, and this is why. Sharing the
        // animation's meant the only way to watch one word shed its colour before
        // the next arrived was to stagger the entrance to 100 — which is also
        // what makes the entrance crawl.
        const second = (stagger: number) => ofMany({
            kind: 'snapping', stagger, colorEnabled: true, colorTransition: 100,
        }, 0.5, 1, 2).fill?.mix ?? 0;
        expect(second(0)).toBeCloseTo(second(100), 12);
        expect(second(30)).toBeCloseTo(second(100), 12);
        // And it is a real offset, not a coincidence of both being settled.
        expect(second(0)).toBeCloseTo(1, 6);
    });

    it('widens the gap between units as the transition does', () => {
        const gap = (transition: number) => {
            const [first, second] = [0, 1].map(unit => ofMany({
                kind: 'snapping', stagger: 0, colorEnabled: true, colorTransition: transition,
            }, 0.5, unit, 2).fill?.mix ?? 0);
            return second - first;
        };
        expect(gap(100)).toBeCloseTo(1, 6);
        expect(gap(100)).toBeGreaterThan(gap(60));
        expect(gap(60)).toBeGreaterThan(0);
    });

    it('never doubles back on its way out', () => {
        // A bounce's ring used to flicker the colour on again after it had gone.
        // The release is monotone, so nothing switches back on.
        for (const kind of ALL_KINDS) {
            let previous = Infinity;
            for (let step = 0; step <= 40; step++) {
                const mix = ofMany({
                    kind, stagger: 100, colorEnabled: true, colorTransition: 100,
                }, step / 40, 0).fill?.mix ?? 0;
                expect(mix).toBeLessThanOrEqual(previous + 1e-12);
                previous = mix;
            }
        }
    });

    it('fades at the same rate at full transition whatever the kind', () => {
        // The kind shapes how a unit arrives, and at the top of the slider the
        // paint has stopped riding that at all.
        for (const kind of ALL_KINDS) {
            const mix = ofMany({
                kind, stagger: 100, colorEnabled: true, colorTransition: 100,
            }, 0.1, 0).fill?.mix;
            expect(mix).toBeCloseTo(0.6, 6);
        }
    });

    it('builds an exit into its colour rather than fading out of one', () => {
        // The time-reverse, as everywhere else here: the paint arrives as the
        // text leaves.
        const departing = (progress: number) => ofMany({
            kind: 'snapping', mode: 'out', stagger: 100,
            colorEnabled: true, colorTransition: 100,
        }, progress, 0, 7).fill?.mix ?? 0;
        expect(departing(0)).toBe(0);
        expect(departing(1 / 14)).toBeCloseTo(0.5, 6);
        expect(departing(0.4)).toBeCloseTo(1, 6);
    });

    it('still leaves nothing on the final frame, however far it was stretched', () => {
        // Stretched to the end is still settled *at* the end. A tint surviving it
        // would have a finished animation claiming the colour for good, and an
        // exit chained after it would never get to paint.
        expect(colourAt(100, 1)).toBeNull();
    });

    it('gives the colour and the shadow clocks of their own', () => {
        const t = ofMany({
            kind: 'snapping', stagger: 100,
            colorEnabled: true, colorTransition: 100,
            shadow: true, shadowTransition: 0,
        }, 0.2, 0);
        expect(t.fill).not.toBeNull();
        expect(t.shadow).toBeNull();
    });

    it('says nothing about a colour that is switched off, however long its transition', () => {
        const t = ofMany({
            kind: 'snapping', stagger: 100, colorEnabled: false, colorTransition: 100,
        }, 0.2, 0);
        expect(t.fill).toBeNull();
    });

    it('leaves the pose alone however long the paint takes', () => {
        // The two ride separate clocks now, and stretching one must not slow the
        // size and angle it used to share a curve with.
        const pose = { kind: 'snapping' as const, stagger: 100, scale: 3, rotation: 90 };
        const plain = ofMany(pose, 0.15, 0);
        const stretched = ofMany({ ...pose, colorEnabled: true, colorTransition: 100 }, 0.15, 0);
        expect(stretched.scaleX).toBeCloseTo(plain.scaleX, 12);
        expect(stretched.rotation).toBeCloseTo(plain.rotation, 12);
    });
});
