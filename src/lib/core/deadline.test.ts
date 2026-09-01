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
import { withDeadline } from './deadline';

/** Short enough that the suite does not wait on it. */
const SOON = 20;

describe('withDeadline', () => {
    it('answers with the work when the work answers', async () => {
        await expect(withDeadline(Promise.resolve('ok'), SOON, 'the thing')).resolves.toBe('ok');
    });

    it('answers with the work failure when the work fails', async () => {
        const failing = Promise.reject(new Error('decoder said no'));

        await expect(withDeadline(failing, SOON, 'the thing')).rejects.toThrow('decoder said no');
    });

    it('refuses when nothing answers at all', async () => {
        // The case this exists for: a media element that fires neither `load`
        // nor `error`, leaving a promise that can never settle and a caller
        // that waits for ever behind it.
        const silence = new Promise<never>(() => { /* never settles */ });

        await expect(withDeadline(silence, SOON, 'the video')).rejects.toThrow(/did not answer/);
    });

    it('names what it was waiting for', async () => {
        const silence = new Promise<never>(() => { /* never settles */ });

        await expect(withDeadline(silence, SOON, 'reading the video metadata'))
            .rejects.toThrow('reading the video metadata');
    });

    it('lets work that beats the deadline through even at the margin', async () => {
        const justInTime = new Promise(resolve => setTimeout(() => resolve('made it'), 1));

        await expect(withDeadline(justInTime, SOON, 'the thing')).resolves.toBe('made it');
    });
});
