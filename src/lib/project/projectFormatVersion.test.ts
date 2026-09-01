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
import {
    PROJECT_FORMAT_MIN_READER,
    PROJECT_FORMAT_VERSION,
    PROJECT_FORMAT_READER,
    formatStamp,
    readerTooOld,
    writingBuild,
} from './projectFormatVersion';

/** A document demanding a reader newer than this build, stamped by `version`. */
function fromFutureBuild(version: unknown) {
    return {
        minReader: PROJECT_FORMAT_READER + 1,
        scene: { metadata: { version } },
    };
}

describe('readerTooOld', () => {
    it('opens a document written before the stamp existed', () => {
        // Every project on disk today. The gate must only ever be able to
        // refuse a file written after it shipped.
        expect(readerTooOld({ scene: {}, settings: {} })).toBeNull();
    });

    it('opens a document this build is new enough for', () => {
        expect(readerTooOld({ minReader: PROJECT_FORMAT_READER })).toBeNull();
    });

    it('refuses a document that needs a newer build, and says so', () => {
        const refusal = readerTooOld({ minReader: PROJECT_FORMAT_READER + 1 });
        // The wording matters as much as the refusal: left to the validator
        // this arrives as "Object x has unknown type", which is true of one
        // field and misleading about the file.
        expect(refusal).toContain('newer version');
    });

    it('opens a document whose stamp is not a number', () => {
        // A hand-edited or truncated file is the validator's business, not
        // this gate's; refusing here would blame the wrong thing.
        for (const minReader of [undefined, null, 'two', NaN, {}]) {
            expect(readerTooOld({ minReader })).toBeNull();
        }
    });

    it('opens something that is not a document at all', () => {
        for (const document of [null, undefined, 'text', 7]) {
            expect(readerTooOld(document)).toBeNull();
        }
    });
});

describe('formatStamp', () => {
    it('writes both numbers', () => {
        expect(formatStamp()).toEqual({
            formatVersion: PROJECT_FORMAT_VERSION,
            minReader: PROJECT_FORMAT_MIN_READER,
        });
    });

    it('never demands a reader newer than this build is', () => {
        // The two are bumped independently and a minimum above our own would
        // make this build refuse its own output.
        expect(PROJECT_FORMAT_MIN_READER).toBeLessThanOrEqual(PROJECT_FORMAT_VERSION);
        // And this build can read what this build writes. The two were one
        // constant, so it held by definition; now that they are separate it is
        // a claim, and a build whose reader lags its own writer would refuse
        // the file it had just saved.
        expect(PROJECT_FORMAT_MIN_READER).toBeLessThanOrEqual(PROJECT_FORMAT_READER);
    });
});

describe('readerTooOld — naming the build that wrote the file', () => {
    it('names the version the file says wrote it', () => {
        // The stamp has been written on every save since long before the gate
        // existed and read by nothing, so the refusal said "a newer version" of
        // a file that plainly states which one.
        expect(readerTooOld(fromFutureBuild('26.4.0'))).toContain('Morphable 26.4.0');
    });

    it('falls back to the generic wording when the file does not say', () => {
        expect(readerTooOld({ minReader: PROJECT_FORMAT_READER + 1 }))
            .toContain('a newer version');
    });

    it('quotes nothing that is not version-shaped', () => {
        // The value goes straight into a dialog, and a project file is meant to
        // be shared — so this is attacker-controlled text like the rest of the
        // document. A paragraph, control characters or a non-string all fall
        // back rather than reaching the user.
        const hostile = [
            'x'.repeat(500),
            ['line one', 'line two'].join(String.fromCharCode(10)),
            '<script>alert(1)</script>',
            '26.4.0 — and everything you have made will be deleted',
            42,
            null,
            { version: '26.4.0' },
        ];

        for (const version of hostile) {
            const refusal = readerTooOld(fromFutureBuild(version));
            expect(refusal).toContain('a newer version');
            expect(refusal).not.toContain('x'.repeat(40));
            expect(refusal).not.toContain('script');
            expect(refusal).not.toContain('deleted');
        }
    });

    it('still refuses whatever the stamp says', () => {
        // The stamp only ever decides the wording. Letting it decide the
        // outcome would put the gate in the hands of the file being gated.
        expect(readerTooOld(fromFutureBuild('nonsense!!'))).not.toBeNull();
    });
});

describe('writingBuild', () => {
    it('reads the stamp the writer has always put inside the scene block', () => {
        expect(writingBuild({ scene: { metadata: { version: '26.1.0' } } })).toBe('26.1.0');
    });

    it('accepts the shapes a real version takes', () => {
        for (const version of ['1', '26.1.0', '26.1.0-beta.2', '26.1.0+build7']) {
            expect(writingBuild({ scene: { metadata: { version } } })).toBe(version);
        }
    });

    it('finds nothing in a document that carries no metadata', () => {
        for (const document of [{}, { scene: {} }, { scene: { metadata: {} } }, null, 'text']) {
            expect(writingBuild(document)).toBeNull();
        }
    });
});
