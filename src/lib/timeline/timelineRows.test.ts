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
import { buildTimelineRows, filterTimelineRows } from './timelineRows';
import type { ObjectProps, SceneObject } from '@/engine/Types';
import type { TimelineRow } from './timelineRows';

const obj = (id: string, type: SceneObject['type'], parent?: string): SceneObject => ({
    id,
    type,
    props: { x: 0, y: 0, groupId: parent } as ObjectProps,
});

/** outer > [inner > [m2], m1], plus a loose object and an audio clip. */
const scene: SceneObject[] = [
    obj('outer', 'group'),
    obj('inner', 'group', 'outer'),
    obj('m2', 'box', 'inner'),
    obj('m1', 'box', 'outer'),
    obj('loose', 'box'),
    obj('snd', 'audio'),
];

const shape = (rows: ReturnType<typeof buildTimelineRows>) =>
    rows.map(row => `${'-'.repeat(row.depth)}${row.obj.id}`);

describe('buildTimelineRows', () => {
    it('gives a group its own row and nests its members under it', () => {
        // `snd` is topmost because it is last in the document, like any other
        // object. It used to be appended after the walk, flush left at the
        // bottom below every group, whatever its real place was.
        expect(shape(buildTimelineRows(scene)))
            .toEqual(['snd', 'loose', 'outer', '-m1', '-inner', '--m2']);
    });

    it('lists the topmost object first, matching the scene panel', () => {
        const rows = buildTimelineRows([obj('back', 'box'), obj('front', 'box')]);
        expect(shape(rows)).toEqual(['front', 'back']);
    });

    it('keeps a collapsed group visible and hides only its contents', () => {
        // The group can still be animated while folded, so its own track stays.
        expect(shape(buildTimelineRows(scene, new Set(['outer']))))
            .toEqual(['snd', 'loose', 'outer']);
    });

    it('folds one level without folding the one above it', () => {
        expect(shape(buildTimelineRows(scene, new Set(['inner']))))
            .toEqual(['snd', 'loose', 'outer', '-m1', '-inner']);
    });

    it('keeps a lone audio track reachable', () => {
        expect(shape(buildTimelineRows([obj('snd', 'audio')]))).toEqual(['snd']);
    });

    it('indents a grouped audio track under its group', () => {
        // It used to be drawn flush left at the bottom, below every group — so
        // a soundtrack grouped with the artwork it belongs to read as a loose
        // scene-level track, and the panel beside it showed no such member at
        // all. The two lists are meant to be read against each other.
        const grouped = [obj('g', 'group'), obj('art', 'box', 'g'), obj('music', 'audio', 'g')];

        expect(shape(buildTimelineRows(grouped))).toEqual(['g', '-music', '-art']);
    });

    it('folds a grouped audio track away with its group', () => {
        // Collapsing did not fold it either, because it was not among the
        // group's children to fold.
        const grouped = [obj('g', 'group'), obj('art', 'box', 'g'), obj('music', 'audio', 'g')];

        expect(shape(buildTimelineRows(grouped, new Set(['g'])))).toEqual(['g']);
    });

    it('never loses an object', () => {
        expect(buildTimelineRows(scene)).toHaveLength(scene.length);
    });

    it('handles a scene with nothing in it', () => {
        expect(buildTimelineRows([])).toEqual([]);
    });
});

describe('filterTimelineRows', () => {
    const rows = buildTimelineRows(scene);
    const only = (...ids: string[]) => (row: TimelineRow) => ids.includes(row.obj.id);

    it('keeps the groups a matched row sits inside, so the indent still reads', () => {
        expect(shape(filterTimelineRows(rows, only('m2'))))
            .toEqual(['outer', '-inner', '--m2']);
    });

    it('keeps everything nested under a matched group', () => {
        expect(shape(filterTimelineRows(rows, only('inner'))))
            .toEqual(['outer', '-inner', '--m2']);
    });

    it('leaves an unrelated branch out entirely', () => {
        expect(shape(filterTimelineRows(rows, only('loose')))).toEqual(['loose']);
    });

    it('keeps each match once when several are related', () => {
        expect(shape(filterTimelineRows(rows, only('m1', 'm2'))))
            .toEqual(['outer', '-m1', '-inner', '--m2']);
    });

    it('returns nothing when nothing matches', () => {
        expect(filterTimelineRows(rows, () => false)).toEqual([]);
    });

    it('returns every row when everything matches', () => {
        expect(shape(filterTimelineRows(rows, () => true))).toEqual(shape(rows));
    });
});
