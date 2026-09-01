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
import { hasOwnKey } from './ownKey';

/**
 * The names a document or a clipboard payload can use to reach through a plain
 * object literal into `Object.prototype`. Each of them satisfies `in` and
 * returns something truthy of the wrong type.
 */
const INHERITED = ['toString', 'valueOf', 'constructor', 'hasOwnProperty', 'isPrototypeOf'];

describe('hasOwnKey', () => {
    const table = { linear: 1, easeIn: 2 };

    it('accepts a key the table really carries', () => {
        expect(hasOwnKey(table, 'linear')).toBe(true);
        expect(hasOwnKey(table, 'easeIn')).toBe(true);
    });

    it('refuses a key the table does not carry', () => {
        expect(hasOwnKey(table, 'nonsense')).toBe(false);
    });

    it.each(INHERITED)('refuses the inherited member %s', name => {
        // The whole point: `in` says true here, and the value is a function, so
        // every `?? default` and `if (!entry)` fallback downstream was skipped.
        expect(name in table).toBe(true);
        expect(hasOwnKey(table, name)).toBe(false);
    });

    it('refuses a key on an object whose prototype was replaced', () => {
        const planted = Object.create({ hostile: 'value' }) as Record<string, unknown>;
        planted.real = 'value';

        expect(hasOwnKey(planted, 'real')).toBe(true);
        expect(hasOwnKey(planted, 'hostile')).toBe(false);
    });
});
