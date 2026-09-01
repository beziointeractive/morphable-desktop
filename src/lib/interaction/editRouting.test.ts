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
    EDIT_CONTEXTS,
    EDIT_CONTEXT_PRIORITY,
    EDIT_SCOPES,
    isTextEntryTarget,
    resolveEditScope,
    type EditFocus,
} from './editRouting';

const focus = (overrides: Partial<EditFocus> = {}): EditFocus => ({
    context: 'canvas',
    hasObjects: false,
    hasAnimation: false,
    ...overrides,
});

describe('resolveEditScope', () => {
    it('acts on objects from the canvas and the scene list', () => {
        // Both offered an animation and an object, these two still mean the
        // object — there is nothing on either surface that stands for one
        // animation, so an animation-scoped delete there would come from nowhere.
        for (const context of ['canvas', 'scene'] as const) {
            expect(resolveEditScope(focus({ context, hasObjects: true, hasAnimation: true })))
                .toBe('objects');
        }
    });

    it('acts on the focused animation in the timeline and the animation panel', () => {
        for (const context of ['timeline', 'animations'] as const) {
            expect(resolveEditScope(focus({ context, hasObjects: true, hasAnimation: true })))
                .toBe('animations');
        }
    });

    it('falls back to the object when a timeline track is selected but no clip is', () => {
        // Right-clicking a track row and pressing Delete has to remove the
        // object; only a selected clip makes the command mean its animation.
        expect(resolveEditScope(focus({ context: 'timeline', hasObjects: true })))
            .toBe('objects');
    });

    it('answers even when there is nothing to act on', () => {
        // The caller still has to decide whether to claim the key — an answer of
        // "objects, but there are none" is what lets the browser keep its own
        // Ctrl+C over a text selection.
        for (const context of EDIT_CONTEXTS) {
            expect(EDIT_SCOPES).toContain(resolveEditScope(focus({ context })));
        }
    });

    it('gives every surface a preference ending in something always meaningful', () => {
        // The fallback is the last entry, so a list ending in a scope that can be
        // empty would leave a surface with no answer at all.
        for (const context of EDIT_CONTEXTS) {
            const priority = EDIT_CONTEXT_PRIORITY[context];
            expect(priority.length).toBeGreaterThan(0);
            expect(priority[priority.length - 1]).toBe('objects');
        }
    });
});

/** A stand-in for an element, which is all the duck-typed check looks at. */
const element = (tagName: string, isContentEditable = false) =>
    ({ tagName, isContentEditable }) as unknown as EventTarget;

describe('isTextEntryTarget', () => {
    it('recognises the fields a user types into', () => {
        expect(isTextEntryTarget(element('INPUT'))).toBe(true);
        expect(isTextEntryTarget(element('textarea'))).toBe(true);
        // A native select consumes typed characters to jump between options, and
        // the instanceof chain this replaced did not cover it.
        expect(isTextEntryTarget(element('SELECT'))).toBe(true);
        expect(isTextEntryTarget(element('DIV', true))).toBe(true);
    });

    it('leaves everything else to the shortcut router', () => {
        expect(isTextEntryTarget(element('DIV'))).toBe(false);
        expect(isTextEntryTarget(element('BUTTON'))).toBe(false);
        expect(isTextEntryTarget(null)).toBe(false);
        expect(isTextEntryTarget(undefined)).toBe(false);
    });
});
