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
import type { ObjectProps } from '@/engine/Types';
import { STAGED_TARGET_KEYS, narrowFrom, stagedTargetChanges } from './stagedTarget';

/** What the form holds after being seeded from the object, untouched. */
const SEEDED: Partial<ObjectProps> = {
    rotate: 0, scale: 1, opacity: 1, width: 100,
    height: 100, skewX: 0, skewY: 0, cornerRadius: 0,
};

const touched = (...keys: (keyof ObjectProps)[]) => new Set<keyof ObjectProps>(keys);

describe('stagedTargetChanges', () => {
    it('asks for nothing when the user has touched nothing', () => {
        // The form is seeded with the object's whole current transform on every
        // open, so its keys say nothing about intent — and the commit spread
        // all eight of them.
        expect(stagedTargetChanges(SEEDED, touched())).toEqual({});
    });

    it('asks only for what the user edited', () => {
        const staged = { ...SEEDED, rotate: 90 };

        expect(stagedTargetChanges(staged, touched('rotate'))).toEqual({ rotate: 90 });
    });

    it('keeps a value deliberately retyped as the one it already was', () => {
        // Why this is a touched-key set and not a value diff: retyping the
        // value something already has is a real instruction, and a diff cannot
        // tell it apart from never having opened the field.
        expect(stagedTargetChanges(SEEDED, touched('scale'))).toEqual({ scale: 1 });
    });

    it('leaves out a key that was touched but holds nothing', () => {
        // The key has to be absent, not merely undefined: the engine decides
        // what an animation drives with `Object.keys(anim.to)`, which counts a
        // key whose value is undefined exactly like any other.
        const staged = { ...SEEDED, rotate: undefined };

        expect('rotate' in stagedTargetChanges(staged, touched('rotate'))).toBe(false);
    });

    it('does not pass on the target bag of the previous animation', () => {
        // The form is seeded from the last animation's `to` as well as from the
        // object, so an eleven-key colour bag rode into the next animation
        // whatever it was: a move committed after a colour animation carried
        // that colour, and deleting the colour animation then left the box
        // fading to red on every pass of the move. None of those keys is a
        // target key and none of them was touched, so both filters exclude it.
        const leaked = {
            ...SEEDED,
            color: '#ff0000', bgColor: '#ff0000', gradientColor1: '#ff0000',
            gradientType: 'linear', colorOpacity: 1,
        } as unknown as Partial<ObjectProps>;

        expect(stagedTargetChanges(leaked, touched('rotate'))).toEqual({ rotate: 0 });
    });

    it('does not pass on a shape target left over from a morph', () => {
        // `paths` survives a switch away from Morph — the type change clears
        // the staged points and not the staged props — so a plain move
        // committed `to.paths`, and the engine fires its morph branch on
        // anything carrying one.
        const leftover = { ...SEEDED, paths: [{ id: 'p' }] } as unknown as Partial<ObjectProps>;
        const everything = new Set(Object.keys(leftover) as (keyof ObjectProps)[]);

        expect('paths' in stagedTargetChanges(leftover, everything)).toBe(false);
    });

    it('never sweeps up a key that belongs to another branch', () => {
        // `paths`, `pathPoints`, `videoFreezeTime` and `display` travel through
        // the same bag and are named explicitly by the branches that mean them.
        const staged = {
            ...SEEDED,
            paths: [{ id: 'p' }],
            pathPoints: [{ x: 0, y: 0 }],
            videoFreezeTime: 4,
            display: false,
        } as unknown as Partial<ObjectProps>;
        const everything = new Set(Object.keys(staged) as (keyof ObjectProps)[]);

        expect(Object.keys(stagedTargetChanges(staged, everything)).sort())
            .toEqual([...STAGED_TARGET_KEYS].sort());
    });
});

describe('narrowFrom', () => {
    /** What the panel builds before narrowing: twelve keys, always. */
    const FROM: Partial<ObjectProps> = {
        ...SEEDED, x: 10, y: 20, blur: 0, volume: 1,
    };

    it('keeps only the keys the target names', () => {
        // The engine unions `from` with `to` when deciding what an animation
        // drives, so a twelve-key `from` made every one of them the
        // animation's for its whole span — a plain rotate pinned a video's
        // volume and an image's blur.
        expect(narrowFrom(FROM, { rotate: 90 }, false)).toEqual({ rotate: 0 });
    });

    it('keeps the origin for an animation that travels', () => {
        // A move names its destination in `to` by another route, so without
        // this it would lose where it started.
        expect(narrowFrom(FROM, { rotate: 90 }, true))
            .toEqual({ x: 10, y: 20, rotate: 0 });
    });

    it('leaves out a key the object has no value for', () => {
        expect(narrowFrom({ rotate: 45 }, { rotate: 90, scale: 2 }, false))
            .toEqual({ rotate: 45 });
    });

    it('asks for nothing when the target asks for nothing', () => {
        expect(narrowFrom(FROM, {}, false)).toEqual({});
    });

    it('carries no blur or volume into an animation that never mentioned them', () => {
        const narrowed = narrowFrom(FROM, { scale: 2, opacity: 0.5 }, true);

        expect(narrowed).not.toHaveProperty('blur');
        expect(narrowed).not.toHaveProperty('volume');
        expect(narrowed).not.toHaveProperty('cornerRadius');
    });
});
