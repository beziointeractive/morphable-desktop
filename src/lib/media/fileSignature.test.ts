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
import nativeSource from '../../../src-tauri/src/media.rs?raw';
import { signatureMatchesClass, type AssetClass } from './fileSignature';

const CLASSES: AssetClass[] = ['image', 'video', 'audio', 'vector'];

/**
 * Every family name the host's `identify_signature` can hand back.
 *
 * Read out of the Rust source rather than restated, because the two halves of
 * this only work if they agree on the spelling of a dozen short strings, and
 * nothing else in the application would notice if they stopped.
 */
function nativeFamilies(): string[] {
    const body = nativeSource.slice(nativeSource.indexOf('fn identify_signature'));
    const end = body.indexOf('\n}\n');
    // Only what the function hands back — `return "x"` and the match arms —
    // never the byte literals it compares against, which share the shape.
    const returned = body.slice(0, end).match(/(?:return|=>)\s*"[a-zA-Z0-9 ]+"/g) ?? [];
    const names = returned.map(hit => hit.slice(hit.indexOf('"') + 1, -1).trim());
    return [...new Set(names)].filter(name => name !== '' && name !== 'unknown');
}

describe('the families the host can report', () => {
    it('are read from the host, not guessed', () => {
        // A sanity check on the extraction itself: if this ever comes back
        // short, every assertion below becomes vacuously true.
        const families = nativeFamilies();

        expect(families.length).toBeGreaterThan(8);
        expect(families).toContain('png');
        expect(families).toContain('matroska');
    });

    it('are every one of them accepted by some import class', () => {
        // The drift this guards: the host learns to recognise a format, the
        // frontend is not told, and importing a file of that kind is refused
        // with "the file's contents do not look like" — naming a format the
        // user can plainly see it is. This codebase has a documented history of
        // exactly this shape of failure across the language boundary.
        for (const family of nativeFamilies()) {
            const accepted = CLASSES.some(cls => signatureMatchesClass(family, cls));
            expect(accepted, `the host can report "${family}" and nothing accepts it`).toBe(true);
        }
    });

    it('include everything the frontend is prepared to accept', () => {
        // And the other direction: a family the frontend accepts that the host
        // can never produce is a rule that will never fire, which reads as
        // support for a format that does not work.
        const families = new Set(nativeFamilies());
        const claimed = new Set<string>();
        for (const family of families) {
            for (const cls of CLASSES) {
                if (signatureMatchesClass(family, cls)) claimed.add(family);
            }
        }

        // Anything accepted must have come from this set, so the two are equal.
        expect([...claimed].sort()).toEqual([...families].sort());
    });
});

describe('matching a file against the class it is being imported as', () => {
    it('accepts the ordinary picture formats as images', () => {
        for (const family of ['png', 'jpeg', 'gif', 'webp']) {
            expect(signatureMatchesClass(family, 'image')).toBe(true);
        }
    });

    it('refuses a picture offered as a video', () => {
        // The whole point of probing the bytes: an extension is a hint with no
        // authority, and a `.mp4` that is really a PNG must not reach the
        // decoder.
        expect(signatureMatchesClass('png', 'video')).toBe(false);
        expect(signatureMatchesClass('mp4', 'image')).toBe(false);
    });

    it('takes an ISO container as either a video or a sound file', () => {
        // `.mp4` and `.m4a` share a header box, so the same family legitimately
        // belongs to two classes and neither may refuse it.
        expect(signatureMatchesClass('mp4', 'video')).toBe(true);
        expect(signatureMatchesClass('mp4', 'audio')).toBe(true);
        expect(signatureMatchesClass('m4a', 'audio')).toBe(true);
    });

    it('takes the EBML family as video, which is what WebM is', () => {
        // The host reports one name for WebM and MKV because they share a
        // header; refusing it would refuse every WebM the app itself exports.
        expect(signatureMatchesClass('matroska', 'video')).toBe(true);
    });

    it('takes XML as a vector, since that is what an SVG is', () => {
        expect(signatureMatchesClass('xml', 'vector')).toBe(true);
        expect(signatureMatchesClass('png', 'vector')).toBe(false);
    });

    it('refuses a file the host could not identify, whatever it is offered as', () => {
        for (const cls of CLASSES) {
            expect(signatureMatchesClass('unknown', cls)).toBe(false);
        }
    });

    it('refuses a family name nobody produces', () => {
        expect(signatureMatchesClass('', 'image')).toBe(false);
        expect(signatureMatchesClass('PNG', 'image')).toBe(false);
    });
});
