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
import { getObjectSizeFromProps } from './objectSize';

/** What an object with neither a size nor a measurable one falls back to. */
const FALLBACK = 100;

describe('getObjectSizeFromProps', () => {
    it('takes an explicit width and height', () => {
        expect(getObjectSizeFromProps('box', { width: 300, height: 40 }))
            .toEqual({ width: 300, height: 40 });
    });

    it('falls back to size for a shape that carries one instead', () => {
        // A circle authored at 250 carries `size` and no `width`, which is what
        // made a stray `width` on the evaluated frame render it at 100.
        expect(getObjectSizeFromProps('circle', { size: 250 }))
            .toEqual({ width: 250, height: 250 });
    });

    it('prefers an explicit dimension over size', () => {
        expect(getObjectSizeFromProps('box', { width: 300, size: 250 }).width).toBe(300);
    });

    it('falls back when a bag carries neither', () => {
        expect(getObjectSizeFromProps('box', {}))
            .toEqual({ width: FALLBACK, height: FALLBACK });
    });

    it('honours a dimension of zero', () => {
        // Zero is a legal width. It used to be read as absent here while
        // `EditorSyncManager` honoured it on the node, so an object resized to
        // nothing vanished and went on snapping, showing full-size transformer
        // handles and pivoting an anchored transform as though it were 100 wide.
        expect(getObjectSizeFromProps('box', { width: 0, height: 0 }))
            .toEqual({ width: 0, height: 0 });
        // One axis at a time: a flattened object keeps the other dimension.
        expect(getObjectSizeFromProps('box', { width: 0, height: 40 }))
            .toEqual({ width: 0, height: 40 });
    });

    it('still reads a damaged dimension as absent', () => {
        // NaN is what a damaged document delivers, and it is the one case the
        // old `||` rule got right: a non-finite size poisons every position
        // derived from it, and never recovers.
        expect(getObjectSizeFromProps('box', { width: NaN, height: NaN }))
            .toEqual({ width: FALLBACK, height: FALLBACK });
        expect(getObjectSizeFromProps('box', { width: NaN, size: 60 }))
            .toEqual({ width: 60, height: 60 });
    });

    it('measures each axis independently', () => {
        expect(getObjectSizeFromProps('box', { width: 300, size: 60 }))
            .toEqual({ width: 300, height: 60 });
    });
});
