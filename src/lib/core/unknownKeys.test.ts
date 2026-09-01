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
import { unknownKeys } from './unknownKeys';

describe('unknownKeys', () => {
    it('keeps what the reader was not expecting', () => {
        // The whole point: a field a newer build added has to survive a round
        // trip through this one rather than being deleted on the next save.
        expect(unknownKeys({ gridSize: 40, futureSetting: 'on' }, ['gridSize']))
            .toEqual({ futureSetting: 'on' });
    });

    it('keeps nothing the reader already handles', () => {
        expect(unknownKeys({ gridSize: 40, showGrid: true }, ['gridSize', 'showGrid']))
            .toEqual({});
    });

    it('keeps a key the source set to undefined', () => {
        // Present-and-undefined is a value a JSON reader can see, and dropping
        // it here would differ from what the file said.
        expect(unknownKeys({ future: undefined }, [])).toHaveProperty('future');
    });

    it('finds nothing in something that is not an object', () => {
        // This runs on untrusted input ahead of the reader that judges it, so a
        // malformed block contributes nothing rather than throwing.
        for (const source of [null, undefined, 42, 'text', [1, 2]]) {
            expect(unknownKeys(source, ['gridSize'])).toEqual({});
        }
    });
});
