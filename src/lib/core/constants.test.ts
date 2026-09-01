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
import packageJson from '../../../package.json';
import tauriConf from '../../../src-tauri/tauri.conf.json';
import cargoToml from '../../../src-tauri/Cargo.toml?raw';
import constantsSource from './constants.ts?raw';
import { APP_VERSION, WINDOW_LABELS } from './constants';

/**
 * The one fact this repository states four times.
 *
 * A repository invariant rather than pure logic, which the house standards
 * otherwise steer away from testing — the exception is worth making because
 * nothing else can catch this and the failure is silent.
 *
 * `APP_VERSION` is shown in the About dialog and the launcher, and stamped into
 * every project file as the build that wrote it. The Tauri updater compares a
 * different one of the four. So a release that bumps the manifests and forgets
 * `constants.ts` ships an application that tells the user it is one version,
 * writes that version into their files, and updates itself as another.
 */

/** The first `version = "…"` in a Cargo manifest, which is the package's own. */
function cargoVersion(manifest: string): string | undefined {
    return /^version\s*=\s*"([^"]+)"/m.exec(manifest)?.[1];
}

describe('APP_VERSION', () => {
    it('matches the version every other manifest declares', () => {
        expect(APP_VERSION).toBe(packageJson.version);
        expect(APP_VERSION).toBe((tauriConf as { version?: string; package?: { version?: string } }).version ?? (tauriConf as any).package?.version);
        // The one the updater actually compares against the releases feed.
        expect(APP_VERSION).toBe(cargoVersion(cargoToml));
    });

    it('is shaped like a version', () => {
        // It reaches a dialog on the far side of a file, where the reader
        // accepts only this shape — a value it would reject is one this build
        // could write and then refuse to quote back.
        expect(APP_VERSION).toMatch(/^[\w.+-]{1,32}$/);
    });
});

describe('the shape src-tauri/build.rs parses this file for', () => {
    const source = constantsSource;

    /** The generator reads this file literally; `//` is the only comment form it strips. */
    function withoutComments(text: string): string {
        return text.split('\n').map(line => {
            const at = line.indexOf('//');
            return at === -1 ? line : line.slice(0, at);
        }).join('\n');
    }

    function objectBody(name: string): string {
        const anchor = `export const ${name} =`;
        const start = source.indexOf(anchor);
        expect(start, `${name} must exist for the native build`).toBeGreaterThan(-1);
        const open = source.indexOf('{', start);
        let depth = 0;
        for (let i = open; i < source.length; i += 1) {
            if (source[i] === '{') depth += 1;
            if (source[i] === '}') {
                depth -= 1;
                if (depth === 0) return withoutComments(source.slice(open + 1, i));
            }
        }
        throw new Error(`${name} has no closing brace`);
    }

    it('writes every window label as a single-quoted key: value pair', () => {
        // The generated list becomes the allowlist `validate_window_label`
        // enforces. Written any other way the generator finds fewer labels —
        // and the windows it missed simply never open, with nothing to say why.
        const members = objectBody('WINDOW_LABELS')
            .split(',')
            .map(part => part.trim())
            .filter(Boolean);

        expect(members.length).toBeGreaterThan(0);
        for (const member of members) {
            expect(member, `"${member}" is not a form build.rs can read`)
                .toMatch(/^\w+:\s*'[^']+'$/);
        }
    });

    it('finds the same labels the frontend exports', () => {
        const parsed = objectBody('WINDOW_LABELS')
            .split(',')
            .map(part => /:\s*'([^']+)'/.exec(part.trim())?.[1])
            .filter((v): v is string => !!v);

        expect(parsed.sort()).toEqual(Object.values(WINDOW_LABELS).sort());
    });

    it('keeps each shared scalar single-quoted on its own line', () => {
        // The parser reads one statement. A value on a continuation line, or in
        // double quotes, used to send it walking into the next declaration.
        const shared = [
            'PROJECT_FILE_EXTENSION',
            'PROJECT_FILE_MIME_TYPE',
            'PROJECT_FILE_PROG_ID',
            'MUX_PROGRESS_EVENT',
            'EASING_CACHE_KEY_SEPARATOR',
        ];
        for (const name of shared) {
            const line = source.split('\n').find((l: string) => l.includes(`export const ${name} =`));
            expect(line, `${name} must exist for the native build`).toBeDefined();
            expect(line, `${name} is not a form build.rs can read`)
                .toMatch(new RegExp(`export const ${name} = '[^']+';`));
        }
    });
});
