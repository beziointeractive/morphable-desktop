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
import { MAX_RECENT_PROJECTS, parseRecentProjects } from './recentProjectsFile';

const entry = (path: string, name = 'Project') => ({
    path,
    name,
    lastOpened: '2026-08-25T00:00:00.000Z',
});

describe('parseRecentProjects', () => {
    it('reads a well-formed list', () => {
        const raw = JSON.stringify([entry('/a.mrp', 'A'), entry('/b.mrp', 'B')]);

        expect(parseRecentProjects(raw).map(p => p.name)).toEqual(['A', 'B']);
    });

    it('answers with nothing for a file that will not parse', () => {
        // This was a bare `JSON.parse` under a `Project[]` annotation the
        // compiler could not check, so a truncated file rejected the read and
        // the launcher showed an empty list with no explanation — every launch,
        // because nothing rewrote the file.
        expect(parseRecentProjects('{"truncated"')).toEqual([]);
        expect(parseRecentProjects('')).toEqual([]);
    });

    it('answers with nothing for a file holding something else', () => {
        expect(parseRecentProjects('{"path":"/a.mrp"}')).toEqual([]);
        expect(parseRecentProjects('42')).toEqual([]);
        expect(parseRecentProjects('null')).toEqual([]);
    });

    it('keeps the entries it understands and drops the rest', () => {
        // Losing a hundred good entries to one bad one is the alternative.
        const raw = JSON.stringify([
            entry('/good.mrp', 'Good'),
            null,
            'nonsense',
            { name: 'No path' },
            { path: '/no-name.mrp' },
            { path: '', name: 'Empty path' },
            entry('/also-good.mrp', 'Also good'),
        ]);

        expect(parseRecentProjects(raw).map(p => p.name)).toEqual(['Good', 'Also good']);
    });

    it('keeps an entry whose timestamp is missing', () => {
        // The timestamp is ordering, not identity: without it an entry loses
        // its place in the order, not its place in the list.
        const raw = JSON.stringify([{ path: '/a.mrp', name: 'A' }]);

        expect(parseRecentProjects(raw)).toEqual([{ path: '/a.mrp', name: 'A', lastOpened: '' }]);
    });

    it('drops the thumbnail field a stored entry may still carry', () => {
        const raw = JSON.stringify([{ ...entry('/a.mrp', 'A'), thumbnail: 'data:image/png;base64,x' }]);

        expect(parseRecentProjects(raw)[0]).not.toHaveProperty('thumbnail');
    });

    it('caps the list at the ceiling', () => {
        const raw = JSON.stringify(
            Array.from({ length: MAX_RECENT_PROJECTS + 10 }, (_, i) => entry(`/p${i}.mrp`)),
        );

        expect(parseRecentProjects(raw)).toHaveLength(MAX_RECENT_PROJECTS);
    });
});
