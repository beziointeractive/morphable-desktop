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
import Runtime from './Runtime';
import type { SceneObject, TextAnimSpec } from './Types';
import { DEFAULT_TEXT_ANIM } from '@/lib/text/textAnimSpec';

/**
 * The engine half of text animation.
 *
 * A text animation writes no properties. It reaches the renderer as a frame
 * list on `props.textAnimations`, rebuilt from scratch on every evaluation, so
 * that an entrance and an exit can stand on one object without sharing a
 * channel — which the single scalar this replaced could not do.
 */

const ASPECT = { width: 1920, height: 1080, label: '16:9' } as never;

function textObject(rt: Runtime): SceneObject {
    return rt.spawn('text', { x: 0, y: 0, text: 'hello there', width: 200, height: 40 });
}

function spec(overrides: Partial<TextAnimSpec> = {}): TextAnimSpec {
    return { ...DEFAULT_TEXT_ANIM, ...overrides };
}

function frame(rt: Runtime, obj: SceneObject) {
    return rt.getObject(obj.id)!.props.textAnimations;
}

describe('text animations — the frame list', () => {
    it('holds an entrance at zero progress before its delay', () => {
        // The exact bug the old delay filter had: text was drawn in full until
        // the instant the entrance began, then vanished and re-entered.
        const rt = new Runtime(ASPECT);
        const text = textObject(rt);
        rt.add({ obj: text, type: 'text', textAnim: spec({ mode: 'in' }), delay: 2000, duration: 1000 });

        rt.seekAll(500);
        expect(frame(rt, text)).toHaveLength(1);
        expect(frame(rt, text)![0].progress).toBe(0);
    });

    it('leaves an exit out of the list before its delay', () => {
        // An exit's resting state is "still here", which is what an empty list
        // already says — listing it at progress 0 would repeat that at a cost.
        const rt = new Runtime(ASPECT);
        const text = textObject(rt);
        rt.add({ obj: text, type: 'text', textAnim: spec({ mode: 'out' }), delay: 2000, duration: 1000 });

        rt.seekAll(500);
        expect(frame(rt, text) ?? []).toHaveLength(0);
    });

    it('does not move any other property before the delay', () => {
        // Guards the short-circuit: a pre-delay animation contributes its resting
        // text state and nothing else, or anything else it carried would pin its
        // target from the very start of the timeline.
        const rt = new Runtime(ASPECT);
        const text = textObject(rt);
        rt.add({
            obj: text, type: 'text', textAnim: spec({ mode: 'in' }),
            to: { x: 900 }, delay: 2000, duration: 1000,
        });

        rt.seekAll(500);
        expect(rt.getObject(text.id)!.props.x).toBe(0);
    });

    it('carries an entrance and an exit together while they overlap', () => {
        const rt = new Runtime(ASPECT);
        const text = textObject(rt);
        rt.add({ obj: text, type: 'text', textAnim: spec({ mode: 'in' }), delay: 0, duration: 1000 });
        rt.add({ obj: text, type: 'text', textAnim: spec({ mode: 'out' }), delay: 500, duration: 1000 });

        rt.seekAll(800);
        const list = frame(rt, text)!;
        expect(list).toHaveLength(2);
        expect(list.map(entry => entry.spec.mode)).toEqual(['in', 'out']);
    });

    it('rebuilds the list from scratch on every evaluation', () => {
        // Accumulating through the folded context would append one entry per
        // frame forever, because the baseline is the previous frame's props.
        const rt = new Runtime(ASPECT);
        const text = textObject(rt);
        rt.add({ obj: text, type: 'text', textAnim: spec(), delay: 0, duration: 1000 });

        for (const time of [100, 100, 400, 900, 400]) {
            rt.seekAll(time);
            expect(frame(rt, text)).toHaveLength(1);
        }
    });

    it('clears the list when the last text animation is removed', () => {
        // `update` merges, so a key the base properties never had is not cleared
        // by restoring them — and evaluate never visits an object with no
        // animations left, so a stale list would animate glyphs forever.
        const rt = new Runtime(ASPECT);
        const text = textObject(rt);
        const anim = rt.add({ obj: text, type: 'text', textAnim: spec(), delay: 0, duration: 1000 });

        rt.seekAll(500);
        expect(frame(rt, text)).toHaveLength(1);

        rt.removeAnimation(anim.id);
        expect(frame(rt, text)).toBeUndefined();
    });

    it('carries the timing the renderer needs to derive motion blur', () => {
        const rt = new Runtime(ASPECT);
        const text = textObject(rt);
        rt.add({
            obj: text, type: 'text', textAnim: spec(),
            delay: 0, duration: 800, easingName: 'easeOutQuart',
        });

        rt.seekAll(400);
        expect(frame(rt, text)![0]).toMatchObject({ durationMs: 800, easingName: 'easeOutQuart' });
    });

    it('leaves the list empty in design mode', () => {
        const rt = new Runtime(ASPECT);
        const text = textObject(rt);
        rt.add({ obj: text, type: 'text', textAnim: spec(), delay: 0, duration: 1000 });

        rt.setAnimationsSuppressed(true);
        rt.seekAll(500);
        expect(frame(rt, text)).toBeUndefined();
    });

    it('keeps the list off the authored state of the object', () => {
        const rt = new Runtime(ASPECT);
        const text = textObject(rt);
        rt.add({ obj: text, type: 'text', textAnim: spec(), delay: 0, duration: 1000 });

        rt.seekAll(500);
        expect(rt.getObject(text.id)!.baseProps?.textAnimations).toBeUndefined();
    });

    it('reports a text object as changed while its animation runs', () => {
        // The frame list is the only thing that differs between two frames of a
        // pure text animation, so a change check that ignored it would freeze the
        // text while everything else on the timeline carried on animating.
        const rt = new Runtime(ASPECT);
        const text = textObject(rt);
        rt.add({ obj: text, type: 'text', textAnim: spec(), delay: 0, duration: 1000 });

        rt.seekAll(300);
        const before = rt.getObject(text.id)!.props;
        rt.seekAll(600);
        expect(rt.getObject(text.id)!.props).not.toBe(before);
    });

    it('reports no change once the animation has finished', () => {
        // The list is rebuilt every evaluation, so calling every array different
        // would mark the object changed on every frame of the whole timeline and
        // re-measure and redraw the text for nothing.
        const rt = new Runtime(ASPECT);
        const text = textObject(rt);
        rt.add({ obj: text, type: 'text', textAnim: spec(), delay: 0, duration: 1000 });

        rt.seekAll(1400);
        const settled = rt.getObject(text.id)!.props;
        rt.seekAll(1800);
        expect(rt.getObject(text.id)!.props).toBe(settled);
    });

    it('reports no change while an entrance is still waiting for its delay', () => {
        const rt = new Runtime(ASPECT);
        const text = textObject(rt);
        rt.add({ obj: text, type: 'text', textAnim: spec(), delay: 2000, duration: 1000 });

        rt.seekAll(200);
        const waiting = rt.getObject(text.id)!.props;
        rt.seekAll(900);
        expect(rt.getObject(text.id)!.props).toBe(waiting);
    });
});

describe('text animations — chaining', () => {
    it('leaves an exit independent of the entrance before it', () => {
        // A text animation writes no properties, so there is nothing for
        // recalculateDerivedAnimations to chain off — which is what keeps an
        // exit at 3s from inheriting the entrance's end state as its start.
        const rt = new Runtime(ASPECT);
        const text = textObject(rt);
        rt.add({ obj: text, type: 'text', textAnim: spec({ mode: 'in' }), delay: 0, duration: 1000 });
        const exit = rt.add({
            obj: text, type: 'text', textAnim: spec({ mode: 'out' }), delay: 3000, duration: 1000,
        });

        const stored = rt.getObjectAnimations(text.id).find(a => a.id === exit.id)!;
        expect(stored.from).toEqual({});
        expect(stored.to).toEqual({});
    });

    it('copies the spec into a history snapshot rather than sharing it', () => {
        // cloneAnimation spreads one level, so a nested spec would be shared by
        // reference and every later edit would rewrite its own undo entry.
        const rt = new Runtime(ASPECT);
        const text = textObject(rt);
        const anim = rt.add({ obj: text, type: 'text', textAnim: spec(), delay: 0, duration: 1000 });

        rt.updateAnimation(anim.id, { textAnim: spec({ kind: 'snapping' }) });
        const stored = rt.getObjectAnimations(text.id)[0];
        expect(stored.textAnim!.kind).toBe('snapping');
        expect(stored.textAnim).not.toBe(anim.textAnim);
    });
});
