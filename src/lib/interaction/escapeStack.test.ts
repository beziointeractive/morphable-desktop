/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { describe, it, expect, vi } from 'vitest';
import { createEscapeStack, dispatchEscape, type EscapeEntry } from './escapeStack';

const entry = (
    priority: EscapeEntry['priority'],
    seq: number,
    handle: () => boolean,
): EscapeEntry => ({ priority, seq, handle });

const claims = () => true;
const declines = () => false;

describe('dispatchEscape', () => {
    it('answers with nothing when no claim is registered', () => {
        expect(dispatchEscape([])).toBeNull();
    });

    it('answers with nothing when every claim declines', () => {
        // Escape with no gesture, no mode and nothing selected is not an error.
        expect(dispatchEscape([entry('gesture', 0, declines)])).toBeNull();
    });

    it('gives the key to a live gesture rather than the selection', () => {
        const clearSelection = vi.fn(claims);

        // The failure this exists for: cancelling a drag also emptied the
        // selection, so one keypress both put the object back and took away the
        // handles needed to move it again.
        expect(dispatchEscape([
            entry('selection', 0, clearSelection),
            entry('gesture', 1, claims),
        ])).toBe('gesture');
        expect(clearSelection).not.toHaveBeenCalled();
    });

    it('falls through to the next priority when the one above declines', () => {
        const exitMode = vi.fn(claims);

        expect(dispatchEscape([
            entry('gesture', 0, declines),
            entry('mode', 1, exitMode),
        ])).toBe('mode');
        expect(exitMode).toHaveBeenCalledOnce();
    });

    it('walks all three in order', () => {
        const clearSelection = vi.fn(claims);

        expect(dispatchEscape([
            entry('selection', 0, clearSelection),
            entry('mode', 1, declines),
            entry('gesture', 2, declines),
        ])).toBe('selection');
        expect(clearSelection).toHaveBeenCalledOnce();
    });

    it('gives two equal claims to the one registered last', () => {
        // Registration order is mount order, so the later of two gestures is the
        // one nested inside the other — the path editor inside the canvas.
        const outer = vi.fn(claims);
        const inner = vi.fn(claims);

        dispatchEscape([entry('gesture', 0, outer), entry('gesture', 1, inner)]);

        expect(inner).toHaveBeenCalledOnce();
        expect(outer).not.toHaveBeenCalled();
    });

    it('asks the next claim when one throws', () => {
        // One broken gesture must not wedge the key for the whole application.
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => { });
        const clearSelection = vi.fn(claims);

        const thrower = () => { throw new Error('gesture state is gone'); };
        expect(dispatchEscape([
            entry('gesture', 0, thrower),
            entry('selection', 1, clearSelection),
        ])).toBe('selection');
        expect(clearSelection).toHaveBeenCalledOnce();
        expect(consoleError).toHaveBeenCalled();

        consoleError.mockRestore();
    });

    it('does not ask a claim below the one that took the key', () => {
        const lower = vi.fn(claims);

        dispatchEscape([entry('gesture', 0, claims), entry('mode', 1, lower)]);

        expect(lower).not.toHaveBeenCalled();
    });
});

describe('createEscapeStack', () => {
    it('starts empty and dispatches to nothing', () => {
        const stack = createEscapeStack();

        expect(stack.size).toBe(0);
        expect(stack.dispatch()).toBeNull();
    });

    it('dispatches to what has been registered', () => {
        const stack = createEscapeStack();
        stack.register('mode', claims);

        expect(stack.size).toBe(1);
        expect(stack.dispatch()).toBe('mode');
    });

    it('removes exactly the one claim its unregister names', () => {
        const stack = createEscapeStack();
        const dropFirst = stack.register('gesture', claims);
        stack.register('gesture', claims);

        dropFirst();

        expect(stack.size).toBe(1);
        expect(stack.dispatch()).toBe('gesture');
    });

    it('tolerates being unregistered twice', () => {
        // Effect cleanups run once, but a component that re-registers on every
        // render would otherwise be able to delete a later claim by its seat.
        const stack = createEscapeStack();
        const drop = stack.register('gesture', claims);

        drop();
        drop();

        expect(stack.size).toBe(0);
    });

    it('keeps registration order across removals', () => {
        const stack = createEscapeStack();
        const first = vi.fn(claims);
        const dropMiddle = stack.register('gesture', () => false);
        stack.register('gesture', first);
        dropMiddle();

        expect(stack.dispatch()).toBe('gesture');
        expect(first).toHaveBeenCalledOnce();
    });
});
