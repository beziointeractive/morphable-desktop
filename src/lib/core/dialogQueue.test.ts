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
import { createDialogQueue, isSameDialog, type DialogAnswer } from './dialogQueue';

interface Note {
    message: string;
    asks?: boolean;
}

/** A presenter that hands back the `done` of whatever is on screen. */
function manual() {
    const shown: { payload: Note; done: (answer: DialogAnswer) => void }[] = [];
    const queue = createDialogQueue<Note>(
        (payload, done) => { shown.push({ payload, done }); },
        (a, b) => !a.asks && !b.asks && a.message === b.message,
    );
    return { shown, queue };
}

describe('createDialogQueue', () => {
    it('shows one at a time and holds the rest back', async () => {
        // The whole point. A second payload used to overwrite the single slot
        // the first was waiting in.
        const { shown, queue } = manual();

        const first = queue.enqueue({ message: 'save?', asks: true });
        const second = queue.enqueue({ message: 'autosave failed' });

        expect(shown).toHaveLength(1);
        expect(shown[0].payload.message).toBe('save?');

        shown[0].done('discard');
        expect(await first).toBe('discard');

        expect(shown).toHaveLength(2);
        shown[1].done(null);
        expect(await second).toBeNull();
    });

    it('never loses a question answer to a notice raised behind it', async () => {
        // B-68 exactly: an autosave failure arriving while the unsaved-changes
        // prompt was outstanding destroyed the prompt's reply channel, so its
        // promise never settled and the editor could not be closed again.
        const { shown, queue } = manual();

        const prompt = queue.enqueue({ message: 'unsaved changes', asks: true });
        void queue.enqueue({ message: 'autosave failed' });
        void queue.enqueue({ message: 'saved' });

        shown[0].done('save');

        expect(await prompt).toBe('save');
    });

    it('settles an entry once, however many times the presenter reports', async () => {
        // A reply arriving as the window is destroyed reports twice.
        const { shown, queue } = manual();

        const first = queue.enqueue({ message: 'a', asks: true });
        const second = queue.enqueue({ message: 'b', asks: true });

        shown[0].done('yes');
        shown[0].done('no');

        expect(await first).toBe('yes');
        expect(shown).toHaveLength(2);
        shown[1].done('ok');
        expect(await second).toBe('ok');
    });

    it('advances past a presenter that throws rather than stalling on it', async () => {
        const order: string[] = [];
        const queue = createDialogQueue<Note>((payload, done) => {
            order.push(payload.message);
            if (payload.message === 'broken') throw new Error('no window');
            done('shown');
        });

        const bad = queue.enqueue({ message: 'broken' });
        const good = queue.enqueue({ message: 'fine' });

        expect(await bad).toBeNull();
        expect(await good).toBe('shown');
        expect(order).toEqual(['broken', 'fine']);
    });

    it('advances past a presenter whose promise rejects', async () => {
        const queue = createDialogQueue<Note>(async (payload, done) => {
            if (payload.message === 'broken') throw new Error('no window');
            done('shown');
        });

        expect(await queue.enqueue({ message: 'broken' })).toBeNull();
        expect(await queue.enqueue({ message: 'fine' })).toBe('shown');
    });

    it('collapses a repeated notice but never a repeated question', async () => {
        const { shown, queue } = manual();

        queue.enqueue({ message: 'busy', asks: true });
        const a = queue.enqueue({ message: 'saved' });
        const b = queue.enqueue({ message: 'saved' });
        const q1 = queue.enqueue({ message: 'overwrite?', asks: true });
        const q2 = queue.enqueue({ message: 'overwrite?', asks: true });

        // busy on screen, one 'saved', and two separate 'overwrite?'.
        expect(queue.pending()).toBe(4);

        shown[0].done(null);
        shown[1].done(null);
        expect(await a).toBeNull();
        expect(await b).toBeNull();

        shown[2].done('yes');
        shown[3].done('no');
        expect(await q1).toBe('yes');
        expect(await q2).toBe('no');
    });

    it('settles everything as dismissed when the window goes away', async () => {
        const { shown, queue } = manual();

        const first = queue.enqueue({ message: 'a', asks: true });
        const second = queue.enqueue({ message: 'b', asks: true });
        expect(shown).toHaveLength(1);

        queue.cancelOutstanding();

        expect(await first).toBeNull();
        expect(await second).toBeNull();
        expect(queue.pending()).toBe(0);
    });

    it('takes a new dialog after everything has been cancelled', async () => {
        const { shown, queue } = manual();

        queue.enqueue({ message: 'a', asks: true });
        queue.cancelOutstanding();

        const next = queue.enqueue({ message: 'b', asks: true });
        expect(shown).toHaveLength(2);
        shown[1].done('ok');
        expect(await next).toBe('ok');
    });
});

describe('isSameDialog', () => {
    const question = (event: string) => ({ message: 'unsaved changes', replyTo: { event } });

    it('recognises the same question arriving twice', () => {
        // The regression this exists for: the payload is redelivered by design
        // — the sender keeps it readable until it settles, and the dialog window
        // asks twice under StrictMode. Treating the second delivery as a new
        // dialog answered the first with "dismissed" before it was on screen,
        // so Save and Don't Save both did nothing.
        expect(isSameDialog(question('reply-1'), question('reply-1'))).toBe(true);
    });

    it('recognises a genuinely different question', () => {
        expect(isSameDialog(question('reply-1'), question('reply-2'))).toBe(false);
    });

    it('treats a notice arriving over a question as a different dialog', () => {
        expect(isSameDialog(question('reply-1'), { message: 'autosave failed' })).toBe(false);
        expect(isSameDialog({ message: 'saved' }, question('reply-1'))).toBe(false);
    });

    it('has nothing to displace when nothing is on screen', () => {
        expect(isSameDialog(null, question('reply-1'))).toBe(false);
        expect(isSameDialog(undefined, { message: 'saved' })).toBe(false);
    });

    it('reads two identical notices as the same notice', () => {
        expect(isSameDialog({ message: 'saved' }, { message: 'saved' })).toBe(true);
        expect(isSameDialog({ message: 'saved' }, { message: 'failed' })).toBe(false);
    });
});
