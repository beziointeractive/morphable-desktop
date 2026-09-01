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
import { isCompoundPathAnimType, isPathAnimType } from './pathAnimTypes';

describe('isPathAnimType', () => {
    it('accepts the compound movements as well as the move type', () => {
        // The three compound types are what a `move` grew out of, and projects
        // are full of them. Offering the controls only on `move` left every
        // animation authored before it without them.
        for (const type of ['move', 'direct', 'waypoints', 'bezier']) {
            expect(isPathAnimType(type)).toBe(true);
        }
    });

    it('rejects animations that do not travel', () => {
        for (const type of ['scale', 'rotate', 'opacity', 'text', 'videoFreeze', 'morph']) {
            expect(isPathAnimType(type)).toBe(false);
        }
    });

    it('treats an animation with no type as not travelling', () => {
        // `Animation.type` is optional, and an untyped one is interpolated
        // property by property rather than walked along a path.
        expect(isPathAnimType(undefined)).toBe(false);
    });
});

describe('isCompoundPathAnimType', () => {
    it('names the three standalone movements', () => {
        for (const type of ['direct', 'waypoints', 'bezier']) {
            expect(isCompoundPathAnimType(type)).toBe(true);
        }
    });

    it('leaves `move` out, because its own form places those controls', () => {
        // Both forms are mounted at once, so a `move` counted here would draw
        // the orientation and blur rows twice.
        expect(isCompoundPathAnimType('move')).toBe(false);
    });
});
