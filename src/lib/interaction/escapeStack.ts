/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

/**
 * What Escape backs out of, most urgent first.
 *
 * Escape means "back out of the innermost thing I am in", and only that thing.
 * Seven separate `window` listeners each decided independently whether the key
 * was theirs, and more than one of them was usually right at once — so
 * cancelling a drag also cleared the selection, abandoning a group rename also
 * cleared the selection, and dragging a dock panel and pressing Escape wiped the
 * canvas selection on the way past. Each handler was correct about its own job
 * and wrong about being the only one running.
 *
 * `stopPropagation` cannot fix that, which is why the obvious repair had not
 * worked: every one of those listeners sits on `window` in the same phase, and
 * propagation is between *nodes*. Only `stopImmediatePropagation` reaches a
 * sibling listener on the same node, and it does so in registration order —
 * which here was an accident of dependency arrays. `EditorLayer` happened to
 * come last, and therefore happened to lose, only because its effect re-ran on
 * every property write.
 *
 * So there is one listener and one order, stated here.
 */
export const ESCAPE_PRIORITIES = ['gesture', 'mode', 'selection'] as const;

export type EscapePriority = typeof ESCAPE_PRIORITIES[number];

/**
 * A registered claim on the key.
 *
 * `handle` returns whether it actually had something to back out of. A drag
 * handler with no drag in flight answers `false` and the next priority is asked,
 * so the same registration serves both "cancel my gesture" and "I have nothing,
 * carry on" without the caller having to unregister between gestures.
 */
export interface EscapeEntry {
    readonly priority: EscapePriority;
    /** Registration order, so the innermost of two equal claims wins. */
    readonly seq: number;
    readonly handle: () => boolean;
}

function byPriorityThenInnermost(a: EscapeEntry, b: EscapeEntry): number {
    const rank = ESCAPE_PRIORITIES.indexOf(a.priority) - ESCAPE_PRIORITIES.indexOf(b.priority);
    // Later registration means more deeply nested, or more recently opened.
    return rank !== 0 ? rank : b.seq - a.seq;
}

/**
 * Asks each claim in turn and answers with the one that took the key.
 *
 * A handler that throws is treated as having claimed nothing, so a single
 * broken gesture cannot wedge Escape for the whole application — the lower
 * priorities still get their turn, and the throw is reported rather than
 * swallowed.
 */
export function dispatchEscape(entries: readonly EscapeEntry[]): EscapePriority | null {
    for (const entry of [...entries].sort(byPriorityThenInnermost)) {
        try {
            if (entry.handle()) return entry.priority;
        } catch (error) {
            console.error('[Escape] a handler threw and was skipped:', error);
        }
    }
    return null;
}

/** Registers claims and dispatches to them. */
export interface EscapeStack {
    /** Returns the function that removes this claim again. */
    register(priority: EscapePriority, handle: () => boolean): () => void;
    dispatch(): EscapePriority | null;
    /** How many claims are registered, for the listener to know when to detach. */
    readonly size: number;
}

export function createEscapeStack(): EscapeStack {
    const entries = new Map<number, EscapeEntry>();
    let nextSeq = 0;

    return {
        register(priority, handle) {
            const seq = nextSeq++;
            entries.set(seq, { priority, seq, handle });
            return () => { entries.delete(seq); };
        },
        dispatch() {
            return dispatchEscape([...entries.values()]);
        },
        get size() {
            return entries.size;
        },
    };
}
