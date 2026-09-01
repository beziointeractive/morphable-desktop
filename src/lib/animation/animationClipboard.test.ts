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
import type { Animation, SceneObject } from '@/engine/Types';
import {
    ANIMATION_CLIPBOARD_FORMAT,
    ANIMATION_CLIPBOARD_VERSION,
    animationConfigFrom,
    decodeAnimationClipboard,
    encodeAnimationClipboard,
    pasteableOnto,
    serializeAnimation,
} from './animationClipboard';
import { encodeClipboard } from '../scene/objectClipboard';
import { DEFAULT_TEXT_ANIM } from '../text/textAnimSpec';

function animation(overrides: Partial<Animation> = {}): Animation {
    return {
        id: 'anim_1',
        objId: 'obj_1',
        type: 'move',
        from: { x: 0 },
        to: { x: 100 },
        delay: 250,
        duration: 800,
        easing: (t: number) => t,
        easingName: 'easeOutCubic',
        done: false,
        paused: true,
        ...overrides,
    };
}

const target = { id: 'obj_2', type: 'box', props: { x: 0, y: 0 } } as SceneObject;

describe('serializeAnimation', () => {
    it('drops the runtime bookkeeping an animation carries', () => {
        // The clock, the resolved easing function and the done flag describe a
        // run in progress, not the animation — and a function cannot be JSON.
        const stored = serializeAnimation(animation()) as unknown as Record<string, unknown>;
        for (const key of ['id', 'objId', 'easing', 'startTime', 'done', 'paused', 'initialProps']) {
            expect(stored[key]).toBeUndefined();
        }
    });

    it('keeps the fields a paste cannot rebuild', () => {
        // Each of these was dropped by a hand-written whitelist at some point:
        // `type` is what the video freeze is keyed off, and an animation that
        // loses its anchor pivots somewhere else than it was authored to.
        const stored = serializeAnimation(animation({
            type: 'text',
            anchor: 'top-left',
            hasCustomFrom: true,
            textAnim: { ...DEFAULT_TEXT_ANIM, kind: 'snapping' },
        }));
        expect(stored.type).toBe('text');
        expect(stored.anchor).toBe('top-left');
        expect(stored.hasCustomFrom).toBe(true);
        expect(stored.textAnim?.kind).toBe('snapping');
    });

    it('copies the nested bags rather than sharing them', () => {
        // A stored copy that aliased the live animation would be rewritten by
        // every later edit, so what finally reached the clipboard would not be
        // what the user copied.
        const source = animation();
        const stored = serializeAnimation(source);
        expect(stored.from).not.toBe(source.from);
        expect(stored.to).not.toBe(source.to);
    });
});

describe('animationConfigFrom', () => {
    it('aims a stored animation at a different object, timing intact', () => {
        const config = animationConfigFrom(target, serializeAnimation(animation()));
        expect(config.obj).toBe(target);
        expect(config.delay).toBe(250);
        expect(config.duration).toBe(800);
        expect(config.easingName).toBe('easeOutCubic');
    });

    it('takes an overridden delay, which is what a duplicate needs', () => {
        // A duplicate lands after the original: two identical animations at one
        // delay fold to whichever is applied last, so the copy would do nothing
        // visible and hide under the bar it came from.
        const source = animation();
        const config = animationConfigFrom(
            target, serializeAnimation(source), source.delay + source.duration,
        );
        expect(config.delay).toBe(1050);
    });

    it('copies the text spec so two animations cannot edit one another', () => {
        const stored = serializeAnimation(animation({ textAnim: { ...DEFAULT_TEXT_ANIM } }));
        expect(animationConfigFrom(target, stored).textAnim).not.toBe(stored.textAnim);
    });

    it('keeps the followed path across a copy', () => {
        // The serializer is a whitelist the compiler cannot check, and it has
        // already lost `anchor` and `type` once.
        const objectPath = { shapeId: 'obj_9', pathId: 'path_2', speed: 2, momentum: 60 };
        const stored = serializeAnimation(animation({ objectPath, orientation: 'local' }));
        const config = animationConfigFrom(target, stored);
        expect(config.objectPath).toEqual(objectPath);
        expect(config.orientation).toBe('local');
    });

    it('copies the followed path so two animations cannot edit one another', () => {
        const objectPath = { shapeId: 'obj_9', pathId: 'path_2', speed: 1, momentum: 0 };
        const stored = serializeAnimation(animation({ objectPath }));
        expect(animationConfigFrom(target, stored).objectPath).not.toBe(stored.objectPath);
    });

    it('lifts an orientation out of a spec that predates the move owning it', () => {
        // Orientation used to sit inside the spec. A payload written then
        // carries it only there, and it would otherwise be dropped on paste.
        const stored = serializeAnimation(animation());
        stored.objectPath = {
            shapeId: 'obj_9', pathId: 'path_2', orientation: 'local',
        } as unknown as typeof stored.objectPath;
        expect(animationConfigFrom(target, stored).orientation).toBe('local');
    });

    it('keeps the lane it was placed on across a copy', () => {
        const stored = serializeAnimation(animation({ lane: 2 }));
        expect(animationConfigFrom(target, stored).lane).toBe(2);
    });

    it('leaves an unplaced animation unplaced, so the copy still packs by timing', () => {
        // Absent is what means "worked out from timing"; a copy that arrived
        // pinned to lane 0 would stop stacking against whatever it lands beside.
        expect(animationConfigFrom(target, serializeAnimation(animation())).lane).toBeUndefined();
    });

    it('keeps what the user called it across a copy', () => {
        const stored = serializeAnimation(animation({ name: 'Slide in from the left' }));
        expect(animationConfigFrom(target, stored).name).toBe('Slide in from the left');
    });

    it('leaves an unnamed animation unnamed, so the copy still follows its type', () => {
        expect(animationConfigFrom(target, serializeAnimation(animation())).name).toBeUndefined();
    });

    it('leaves an animation that never asked to turn without an orientation', () => {
        // Absent is what means `global`, so stamping one on would be a change.
        expect(animationConfigFrom(target, serializeAnimation(animation())).orientation)
            .toBeUndefined();
    });
});

describe('the animation clipboard envelope', () => {
    it('round-trips what it was given', () => {
        const stored = [serializeAnimation(animation()), serializeAnimation(animation({ delay: 900 }))];
        expect(decodeAnimationClipboard(encodeAnimationClipboard(stored))).toEqual(stored);
    });

    it('reads nothing from text belonging to something else', () => {
        // The clipboard usually holds a URL or a paragraph, and a paste that
        // tried to make an animation out of one would be worse than no paste.
        expect(decodeAnimationClipboard('https://example.com')).toBeNull();
        expect(decodeAnimationClipboard('{"format":"other","animations":[]}')).toBeNull();
        expect(decodeAnimationClipboard(null)).toBeNull();
    });

    it('does not read a copy of objects as a copy of animations', () => {
        // Both formats share one system clipboard, so the format tag is the only
        // thing standing between a copied object and an animation paste.
        expect(decodeAnimationClipboard(encodeClipboard([]))).toBeNull();
    });

    it('refuses a payload from a newer format version', () => {
        // Reading as far as it parses would paste animations with silently
        // dropped fields, which is worse than not pasting at all.
        const future = JSON.stringify({
            format: ANIMATION_CLIPBOARD_FORMAT,
            version: ANIMATION_CLIPBOARD_VERSION + 1,
            appVersion: '99.0.0',
            animations: [serializeAnimation(animation())],
        });
        expect(decodeAnimationClipboard(future)).toBeNull();
    });

    it('drops entries missing what a paste needs, and reports none left as nothing', () => {
        const partial = JSON.stringify({
            format: ANIMATION_CLIPBOARD_FORMAT,
            version: ANIMATION_CLIPBOARD_VERSION,
            appVersion: '1.0.0',
            animations: [{ from: {}, to: {} }, 'nonsense'],
        });
        expect(decodeAnimationClipboard(partial)).toBeNull();
    });
});

describe('pasteableOnto', () => {
    const anim = (type: string) => ({ type } as unknown as Parameters<typeof pasteableOnto>[1][number]);

    it('keeps an animation the target can take', () => {
        expect(pasteableOnto('image', [anim('opacity'), anim('move')])).toHaveLength(2);
    });

    it('drops one the target cannot', () => {
        // Copying a colour animation off a box and pasting it onto an image
        // gave the image an animation naming color and colorEnabled — and a
        // media object turns its fill on the moment it has an explicit colour,
        // so the animation painted a solid rectangle over the picture.
        expect(pasteableOnto('image', [anim('color')])).toHaveLength(0);
        expect(pasteableOnto('box', [anim('volume')])).toHaveLength(0);
        expect(pasteableOnto('box', [anim('morph')])).toHaveLength(0);
    });

    it('lets an animation with no type through', () => {
        // A payload written by an older build may not name one, and a paste
        // that silently drops everything is worse than one that lands
        // something the user can undo.
        expect(pasteableOnto('image', [anim(undefined as unknown as string)])).toHaveLength(1);
    });

    it('reports a mixed clipboard as partly unusable rather than filtering silently', () => {
        // The caller compares lengths and refuses the whole paste, which is the
        // rule this module already states for objects.
        const mixed = [anim('opacity'), anim('color')];

        expect(pasteableOnto('image', mixed).length).not.toBe(mixed.length);
    });
});
