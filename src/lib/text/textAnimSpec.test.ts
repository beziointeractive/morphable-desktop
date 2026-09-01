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
import type { TextAnimSpec } from '@/engine/Types';
import {
    POSITION_MAX_PERCENT,
    ROTATION_MAX_DEGREES,
    SCALE_MAX,
    SCALE_MIN,
    SCALE_SLIDER_MAX,
    SHADOW_MAX_BLUR_PX,
    SHADOW_MAX_OFFSET_PX,
} from './textAnimConstants';
import {
    TEXT_ANIM_DIRECTIONS,
    TEXT_ANIM_KINDS,
    TEXT_ANIM_MODES,
    TEXT_ANIM_ORDERS,
    TEXT_ANIM_RESOLUTIONS,
} from '@/engine/Types';
import {
    DEFAULT_TEXT_ANIM,
    TEXT_ANIM_DIRECTION_LABELS,
    TEXT_ANIM_KIND_LABELS,
    TEXT_ANIM_MODE_LABELS,
    TEXT_ANIM_ORDER_LABELS,
    TEXT_ANIM_RESOLUTION_LABELS,
    buildTextAnimationParts,
    normaliseTextAnimSpec,
} from './textAnimSpec';

describe('DEFAULT_TEXT_ANIM', () => {
    it('opens on an animation in which every control is doing something', () => {
        // A default that leaves the direction pad, the offset slider or the
        // resolution dropdown inert teaches the user those controls are decoration.
        expect(DEFAULT_TEXT_ANIM.offset).toBeGreaterThan(0);
        expect(DEFAULT_TEXT_ANIM.stagger).toBeGreaterThan(0);
        expect(DEFAULT_TEXT_ANIM.kind).not.toBe('typewriter');
        expect(DEFAULT_TEXT_ANIM.resolution).not.toBe('all');
        // The default kind is bounce, so a zero amplitude would leave its three
        // spring controls visible and inert.
        expect(DEFAULT_TEXT_ANIM.bounceAmplitude).toBeGreaterThan(0);
    });

    it('enters rather than exits, so adding one does not hide the object', () => {
        expect(DEFAULT_TEXT_ANIM.mode).toBe('in');
    });

    it('leaves the position, scale and rotation neutral', () => {
        // These three were added after the feature shipped, so a non-neutral
        // default would silently restyle every animation already authored.
        expect(DEFAULT_TEXT_ANIM.positionX).toBe(0);
        expect(DEFAULT_TEXT_ANIM.positionY).toBe(0);
        expect(DEFAULT_TEXT_ANIM.scale).toBe(1);
        expect(DEFAULT_TEXT_ANIM.rotation).toBe(0);
        // Elasticity is not neutral but inert, since it only shapes the two
        // above: it sits mid-slider so the spring can be exaggerated as well as
        // damped, which is what the top half of the range is for.
        expect(DEFAULT_TEXT_ANIM.elasticity).toBe(50);
    });
});

describe('normaliseTextAnimSpec', () => {
    it('fills a whole spec from nothing', () => {
        expect(normaliseTextAnimSpec(undefined)).toEqual(DEFAULT_TEXT_ANIM);
        expect(normaliseTextAnimSpec({})).toEqual(DEFAULT_TEXT_ANIM);
    });

    it('keeps the fields it was given', () => {
        const spec = normaliseTextAnimSpec({ mode: 'out', kind: 'snapping', offset: 12 });
        expect(spec.mode).toBe('out');
        expect(spec.kind).toBe('snapping');
        expect(spec.offset).toBe(12);
        expect(spec.direction).toBe(DEFAULT_TEXT_ANIM.direction);
    });

    it('clamps a percentage typed past its range', () => {
        // The number box beside each slider accepts anything, so a typed 900
        // reaches the store unless it is caught on the way in.
        expect(normaliseTextAnimSpec({ offset: 900 }).offset).toBe(100);
        expect(normaliseTextAnimSpec({ stagger: -40 }).stagger).toBe(0);
        expect(normaliseTextAnimSpec({ fadeIntensity: NaN }).fadeIntensity)
            .toBe(DEFAULT_TEXT_ANIM.fadeIntensity);
    });

    it('keeps a signed position and a scale above 100', () => {
        // The percentage reader would have zeroed the first and capped the
        // second at 100, which is why these needed a validator of their own.
        expect(normaliseTextAnimSpec({ positionX: -75 }).positionX).toBe(-75);
        expect(normaliseTextAnimSpec({ scale: 2.5 }).scale).toBe(2.5);
        expect(normaliseTextAnimSpec({ rotation: -180 }).rotation).toBe(-180);
    });

    it('clamps the position, scale and rotation to their own bounds', () => {
        expect(normaliseTextAnimSpec({ positionX: 9000 }).positionX).toBe(POSITION_MAX_PERCENT);
        expect(normaliseTextAnimSpec({ scale: 999 }).scale).toBe(SCALE_MAX);
        expect(normaliseTextAnimSpec({ rotation: -9000 }).rotation).toBe(-ROTATION_MAX_DEGREES);
    });

    it('floors the scale above zero, which has no logarithm', () => {
        // The renderer interpolates the scale geometrically, so an exact zero
        // would take the whole pose to NaN. A hundredth is invisible anyway.
        expect(normaliseTextAnimSpec({ scale: 0 }).scale).toBe(SCALE_MIN);
        expect(SCALE_MIN).toBeGreaterThan(0);
    });

    it('accepts a scale far past what the slider reaches', () => {
        // The ceiling is the spec's, not the control's: the slider stops early
        // so ordinary values stay reachable, and clamping to it would put the
        // rest of the range out of reach entirely.
        expect(SCALE_MAX).toBeGreaterThan(SCALE_SLIDER_MAX);
        expect(normaliseTextAnimSpec({ scale: 40 }).scale).toBe(40);
    });

    it('returns a fully-populated spec unchanged, field for field', () => {
        // The guard that was missing: every other assertion here checks one
        // field, so a key dropped from the reader would show up nowhere. Compare
        // the key set too, since a field the reader forgot arrives `undefined`
        // while the type still claims it is a number.
        const authored: TextAnimSpec = {
            ...DEFAULT_TEXT_ANIM,
            mode: 'out', kind: 'snapping', resolution: 'line', order: 'end',
            direction: 'right', offset: 80, stagger: 65,
            positionX: -120, positionY: 45, scale: 3.25, rotation: -300, elasticity: 25,
            bounceFrequency: 5, bounceAmplitude: 90, bounceDecay: 10,
            fade: false, fadeIntensity: 40, motionBlur: true, motionBlurIntensity: 70,
        };
        expect(normaliseTextAnimSpec(authored)).toEqual(authored);
        expect(Object.keys(normaliseTextAnimSpec({})).sort())
            .toEqual(Object.keys(DEFAULT_TEXT_ANIM).sort());
    });

    it('rounds the bounce frequency into a whole number of cycles', () => {
        // The spring's oscillation only vanishes at the end of a unit's window
        // when it completes whole cycles, so a fractional frequency would leave
        // every unit resting slightly short of where it belongs.
        expect(normaliseTextAnimSpec({ bounceFrequency: 3.4 }).bounceFrequency).toBe(3);
        expect(normaliseTextAnimSpec({ bounceFrequency: 0 }).bounceFrequency).toBe(1);
        expect(normaliseTextAnimSpec({ bounceFrequency: 999 }).bounceFrequency).toBe(8);
    });

    it('replaces a value that is not in its union', () => {
        // A hand-edited project file can name a direction that does not exist,
        // and the renderer indexes straight into a lookup with it.
        const spec = normaliseTextAnimSpec({ direction: 'sideways' } as never);
        expect(spec.direction).toBe(DEFAULT_TEXT_ANIM.direction);
    });

    it('returns a fresh object rather than the shared default', () => {
        // Two animations holding one spec object would edit each other.
        const first = normaliseTextAnimSpec({});
        const second = normaliseTextAnimSpec({});
        expect(first).not.toBe(DEFAULT_TEXT_ANIM);
        expect(first).not.toBe(second);
    });
});

describe('label records', () => {
    it('names a label for every member of every vocabulary', () => {
        // A member added to a const array without a label renders a blank row in
        // the dropdown, which is only visible if someone opens that dropdown.
        for (const mode of TEXT_ANIM_MODES) expect(TEXT_ANIM_MODE_LABELS[mode]).toBeTruthy();
        for (const kind of TEXT_ANIM_KINDS) expect(TEXT_ANIM_KIND_LABELS[kind]).toBeTruthy();
        for (const r of TEXT_ANIM_RESOLUTIONS) expect(TEXT_ANIM_RESOLUTION_LABELS[r]).toBeTruthy();
        for (const d of TEXT_ANIM_DIRECTIONS) expect(TEXT_ANIM_DIRECTION_LABELS[d]).toBeTruthy();
        for (const o of TEXT_ANIM_ORDERS) expect(TEXT_ANIM_ORDER_LABELS[o]).toBeTruthy();
    });
});

describe('buildTextAnimationParts', () => {
    it('builds an animation that writes no properties', () => {
        // recalculateDerivedAnimations chains each animation's `from` off the
        // previous one's `to`, so anything left in `to` here becomes the starting
        // state of the next text animation — which is what would stop an entrance
        // at 0s and an exit at 3s from being independent of each other.
        const parts = buildTextAnimationParts({ kind: 'mix' });
        expect(parts.from).toEqual({});
        expect(parts.to).toEqual({});
    });

    it('normalises the spec it is handed', () => {
        expect(buildTextAnimationParts({ offset: 900 }).textAnim.offset).toBe(100);
    });
});

describe('normaliseTextAnimSpec — colour and shadow', () => {
    it('leaves both switched off for a spec stored before they existed', () => {
        // Absent has to mean off, or every animation already authored would
        // start repainting its text the moment the project was opened.
        const spec = normaliseTextAnimSpec({ kind: 'bounce' });
        expect(spec.colorEnabled).toBe(false);
        expect(spec.shadow).toBe(false);
    });

    it('keeps a colour the editor can read', () => {
        expect(normaliseTextAnimSpec({ color: '#ff336680' }).color).toBe('#ff336680');
        expect(normaliseTextAnimSpec({ shadowColor: 'rgb(10, 20, 30)' }).shadowColor)
            .toBe('rgb(10, 20, 30)');
    });

    it('falls back for a colour nothing can paint', () => {
        // Refused here rather than at the canvas, which would silently keep
        // whatever fill happened to be set and paint the wrong glyph.
        expect(normaliseTextAnimSpec({ color: 'ultraviolet' }).color)
            .toBe(DEFAULT_TEXT_ANIM.color);
        expect(normaliseTextAnimSpec({ shadowColor: '' }).shadowColor)
            .toBe(DEFAULT_TEXT_ANIM.shadowColor);
    });

    it('clamps a blur and an offset to what a shadow may reach', () => {
        expect(normaliseTextAnimSpec({ shadowBlur: 10_000 }).shadowBlur).toBe(SHADOW_MAX_BLUR_PX);
        expect(normaliseTextAnimSpec({ shadowBlur: -5 }).shadowBlur).toBe(0);
        expect(normaliseTextAnimSpec({ shadowOffsetX: -10_000 }).shadowOffsetX)
            .toBe(-SHADOW_MAX_OFFSET_PX);
        expect(normaliseTextAnimSpec({ shadowOffsetY: 10_000 }).shadowOffsetY)
            .toBe(SHADOW_MAX_OFFSET_PX);
    });

    it('leaves both transitions settling with the pose by default', () => {
        // Zero is where the behaviour already was before either had a length of
        // its own, so adding the sliders changed nothing already authored.
        const spec = normaliseTextAnimSpec({ kind: 'bounce' });
        expect(spec.colorTransition).toBe(0);
        expect(spec.shadowTransition).toBe(0);
    });

    it('clamps a transition to a percentage', () => {
        expect(normaliseTextAnimSpec({ colorTransition: 250 }).colorTransition).toBe(100);
        expect(normaliseTextAnimSpec({ shadowTransition: -40 }).shadowTransition).toBe(0);
    });

    it('clamps both opacities to a percentage', () => {
        expect(normaliseTextAnimSpec({ colorOpacity: 400 }).colorOpacity).toBe(100);
        expect(normaliseTextAnimSpec({ shadowOpacity: -20 }).shadowOpacity).toBe(0);
    });
});
