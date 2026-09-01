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

/**
 * That the editor's number boxes still commit through one reader.
 *
 * A test that reads source rather than behaviour, which is unusual here and is
 * the point: sixty-four boxes each decided for themselves what a blank field
 * meant, and several let a value reach the document that the document cannot
 * hold. Nothing in the type system stops a sixty-fifth being written the old
 * way — the old way compiles, reads naturally, and is what every surrounding
 * line looked like until this batch.
 *
 * Scoped to the editor's own components. A parse elsewhere is answering a
 * different question, and this rule has nothing to say about it.
 */

/**
 * Every editor source, read at build time.
 *
 * Through the bundler rather than the filesystem: the app project compiles
 * without node types, and reaching for `node:fs` here would make this the one
 * test that cannot be typechecked alongside the code it guards.
 */
const SOURCES = import.meta.glob('../../components/editor/**/*.{ts,tsx}', {
    query: '?raw',
    import: 'default',
    eager: true,
}) as Record<string, string>;

/** The idiom this batch removed: a parse whose failure silently becomes zero. */
const PARSE_OR_ZERO = /parse(?:Float|Int)\([^;]*?\)\s*\|\|\s*0/;

/** A parse of a control's own text, which is what the reader is for. */
const RAW_EVENT_PARSE = /parse(?:Float|Int)\(\s*e\.target\.value/;

const FILES = Object.entries(SOURCES)
    .filter(([path]) => !/\.test\.tsx?$/.test(path))
    .map(([path, text]) => ({ path, text }));

describe('the editor commits numbers through one reader', () => {
    it('finds the editor sources at all', () => {
        // Guards the guard: a moved folder would make every assertion below
        // pass by looking at nothing.
        expect(FILES.length).toBeGreaterThan(20);
    });

    it('parses no control text by hand', () => {
        const offenders = FILES.filter(f => RAW_EVENT_PARSE.test(f.text)).map(f => f.path);

        expect(offenders).toEqual([]);
    });

    it('nowhere turns an unreadable number into zero', () => {
        // `parseFloat(x) || 0` reads a blank box, a half-typed one and a
        // deliberate zero as the same value, and lets `Infinity` past because
        // `Infinity` is truthy.
        const offenders = FILES.filter(f => PARSE_OR_ZERO.test(f.text)).map(f => f.path);

        expect(offenders).toEqual([]);
    });
});
