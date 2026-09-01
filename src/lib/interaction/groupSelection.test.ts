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
    collectDescendantIds,
    expandSelectionToGroups,
    getActiveGroupId,
    getGroupPath,
    isNodeDraggable,
    resolveClickSelection,
    resolveDragSelection,
    resolveDrillPath,
    resolveEnteredPath,
    resolveHoverMembers,
    resolveSelectAll,
    type GroupMember,
} from './groupSelection';

const group = (id: string, parent?: string): GroupMember =>
    ({ id, type: 'group', props: { groupId: parent } });
const box = (id: string, parent?: string): GroupMember =>
    ({ id, type: 'box', props: { groupId: parent } });

/** outer > [inner > [m2, m3], m1], plus a loose object. */
const objects: GroupMember[] = [
    group('outer'),
    group('inner', 'outer'),
    box('m2', 'inner'),
    box('m3', 'inner'),
    box('m1', 'outer'),
    box('loose'),
];

describe('getGroupPath', () => {
    it('lists the enclosing groups outermost first', () => {
        expect(getGroupPath(objects, 'm2')).toEqual(['outer', 'inner']);
    });

    it('is empty for a loose object and for one that is not in the scene', () => {
        expect(getGroupPath(objects, 'loose')).toEqual([]);
        expect(getGroupPath(objects, 'missing')).toEqual([]);
    });
});

describe('getActiveGroupId', () => {
    it('reports the outermost group when nothing has been entered', () => {
        expect(getActiveGroupId(objects, 'm2', [])).toBe('outer');
    });

    it('reports the next group down once the outer one is entered', () => {
        expect(getActiveGroupId(objects, 'm2', ['outer'])).toBe('inner');
    });

    it('reaches the object once every enclosing group has been entered', () => {
        expect(getActiveGroupId(objects, 'm2', ['outer', 'inner'])).toBeNull();
    });

    it('reports nothing for a loose object', () => {
        expect(getActiveGroupId(objects, 'loose', [])).toBeNull();
    });

    it('ignores a path that belongs to a different branch', () => {
        expect(getActiveGroupId(objects, 'm2', ['somewhere-else'])).toBe('outer');
    });

    it('reports nothing for an object that is not in the scene', () => {
        expect(getActiveGroupId(objects, 'missing', [])).toBeNull();
    });
});

describe('resolveClickSelection', () => {
    it('selects the group object itself, not its members', () => {
        // The group is a real object, so the transformer can attach to its one
        // container node instead of to every member.
        expect(resolveClickSelection(objects, 'm2', [])).toEqual(['outer']);
    });

    it('selects the next group down once the outer one is entered', () => {
        expect(resolveClickSelection(objects, 'm2', ['outer'])).toEqual(['inner']);
    });

    it('reaches the member when fully drilled in', () => {
        expect(resolveClickSelection(objects, 'm2', ['outer', 'inner'])).toEqual(['m2']);
    });

    it('selects a loose object on its own', () => {
        expect(resolveClickSelection(objects, 'loose', [])).toEqual(['loose']);
    });
});

describe('resolveEnteredPath', () => {
    it('keeps the path while clicks stay inside it', () => {
        expect(resolveEnteredPath(objects, 'm2', ['outer', 'inner'])).toEqual(['outer', 'inner']);
    });

    it('truncates to the part a sibling branch shares', () => {
        expect(resolveEnteredPath(objects, 'm1', ['outer', 'inner'])).toEqual(['outer']);
    });

    it('leaves every group when the click lands outside them all', () => {
        expect(resolveEnteredPath(objects, 'loose', ['outer', 'inner'])).toEqual([]);
    });

    it('treats a click on the group object as still being inside it', () => {
        expect(resolveEnteredPath(objects, 'inner', ['outer', 'inner'])).toEqual(['outer', 'inner']);
    });

    it('stays empty when nothing was entered', () => {
        expect(resolveEnteredPath(objects, 'm2', [])).toEqual([]);
    });
});

describe('resolveDrillPath', () => {
    it('descends one level per double-click', () => {
        expect(resolveDrillPath(objects, 'm2', [])).toEqual(['outer']);
        expect(resolveDrillPath(objects, 'm2', ['outer'])).toEqual(['outer', 'inner']);
    });

    it('stops once the object itself is reachable', () => {
        expect(resolveDrillPath(objects, 'm2', ['outer', 'inner'])).toEqual(['outer', 'inner']);
    });

    it('does nothing on a loose object', () => {
        expect(resolveDrillPath(objects, 'loose', [])).toEqual([]);
    });
});

describe('resolveDragSelection', () => {
    it('moves the existing selection when the drag starts inside it', () => {
        expect(resolveDragSelection(objects, 'm2', ['m2', 'm3'], ['outer', 'inner']))
            .toEqual(['m2', 'm3']);
    });

    it('falls back to what a click would have selected', () => {
        // Konva raises dragstart before click, so on a press-and-drag the
        // selection has not caught up yet.
        expect(resolveDragSelection(objects, 'm2', [], [])).toEqual(['outer']);
    });
});

describe('expandSelectionToGroups', () => {
    it('widens a marquee hit to the group that owns it', () => {
        expect(expandSelectionToGroups(objects, ['m2'], [])).toEqual(['outer']);
    });

    it('widens to the inner group once the outer one is entered', () => {
        expect(expandSelectionToGroups(objects, ['m2'], ['outer'])).toEqual(['inner']);
    });

    it('collapses two hits in the same group to one entry', () => {
        expect(expandSelectionToGroups(objects, ['m2', 'm3'], [])).toEqual(['outer']);
    });

    it('orders by the scene, not by which corner the marquee came from', () => {
        expect(expandSelectionToGroups(objects, ['loose', 'm2'], [])).toEqual(['outer', 'loose']);
    });

    it('returns nothing for no hits', () => {
        expect(expandSelectionToGroups(objects, [], [])).toEqual([]);
    });
});

describe('isNodeDraggable', () => {
    it('refuses a member of a group that has not been entered', () => {
        // Konva hands a drag to the innermost draggable node, so letting this
        // through would move one member when the user grabbed the group.
        expect(isNodeDraggable(objects, 'm2', [], false)).toBe(false);
    });

    it('allows a member once its groups have been entered', () => {
        expect(isNodeDraggable(objects, 'm2', ['outer', 'inner'], false)).toBe(true);
    });

    it('allows the outermost group itself', () => {
        expect(isNodeDraggable(objects, 'outer', [], false)).toBe(true);
    });

    it('allows an inner group once its parent has been entered', () => {
        // Named "refuses the group the user has drilled into" while asserting
        // the opposite. Drilling into `outer` is what makes `inner` directly
        // manipulable, so `true` is right and the name was wrong.
        expect(isNodeDraggable(objects, 'inner', ['outer'], false)).toBe(true);
        expect(isNodeDraggable(objects, 'outer', ['outer'], false)).toBe(true);
    });

    it('leaves exactly one node draggable in a chain that has not been entered', () => {
        // The invariant the module's own comment states, and the one the canvas
        // broke: Konva gives a drag to the innermost draggable node, so a second
        // one anywhere in the chain moves something the user did not grab. With
        // nothing entered, only the outermost group answers yes.
        const chain = ['outer', 'inner', 'm2'];
        const draggable = chain.filter(id => isNodeDraggable(objects, id, [], false));

        expect(draggable).toEqual(['outer']);
    });

    it('moves the draggable node inward as each group is entered', () => {
        expect(['outer', 'inner', 'm2'].filter(id => isNodeDraggable(objects, id, ['outer'], false)))
            .toEqual(['outer', 'inner']);
        expect(['inner', 'm2'].filter(id => isNodeDraggable(objects, id, ['outer', 'inner'], false)))
            .toEqual(['inner', 'm2']);
    });

    it('refuses a locked object in every case', () => {
        expect(isNodeDraggable(objects, 'loose', [], true)).toBe(false);
        expect(isNodeDraggable(objects, 'm2', ['outer', 'inner'], true)).toBe(false);
    });
});

describe('collectDescendantIds and resolveHoverMembers', () => {
    it('collects a whole subtree, excluding the group', () => {
        expect(collectDescendantIds(objects, 'outer').sort())
            .toEqual(['inner', 'm1', 'm2', 'm3']);
    });

    it('highlights the outermost group a click would grab', () => {
        expect(resolveHoverMembers(objects, 'm2', []).sort())
            .toEqual(['inner', 'm1', 'm2', 'm3', 'outer']);
    });

    it('narrows the highlight as the user drills in', () => {
        expect(resolveHoverMembers(objects, 'm2', ['outer']).sort())
            .toEqual(['inner', 'm2', 'm3']);
    });

    it('highlights nothing once the object itself is reachable', () => {
        expect(resolveHoverMembers(objects, 'm2', ['outer', 'inner'])).toEqual([]);
    });

    it('highlights nothing when the pointer is over nothing', () => {
        expect(resolveHoverMembers(objects, null, [])).toEqual([]);
    });
});

describe('resolveSelectAll', () => {
    it('takes the top level, and not what is inside it', () => {
        // `outer` stands for its whole subtree already, so taking `inner`, `m1`,
        // `m2` and `m3` alongside it means a drag moves each of them twice —
        // once by the group's transform and once in its own right.
        expect(resolveSelectAll(objects, [])).toEqual(['outer', 'loose']);
    });

    it('takes the current level once a group has been entered', () => {
        expect(resolveSelectAll(objects, ['outer'])).toEqual(['inner', 'm1']);
    });

    it('follows the path all the way down', () => {
        expect(resolveSelectAll(objects, ['outer', 'inner'])).toEqual(['m2', 'm3']);
    });

    it('answers with nothing for a level that holds nothing', () => {
        expect(resolveSelectAll(objects, ['m1'])).toEqual([]);
    });

    it('leaves out what the marquee would leave out', () => {
        // The padlock and the eye were respected by a band drawn over the whole
        // canvas and ignored by Ctrl+A, which is the same request phrased twice.
        const mixed: GroupMember[] = [
            box('plain'),
            { id: 'pinned', type: 'box', props: { locked: true } },
            { id: 'hidden', type: 'box', props: { display: false } },
        ];

        expect(resolveSelectAll(mixed, [])).toEqual(['plain']);
    });

    it('leaves out a member of a locked group, not just the group', () => {
        const nested: GroupMember[] = [
            { id: 'g', type: 'group', props: { locked: true } },
            box('inside', 'g'),
        ];

        expect(resolveSelectAll(nested, ['g'])).toEqual([]);
    });

    it('holds an audio track like any other member', () => {
        const withTrack: GroupMember[] = [
            group('g'),
            box('art', 'g'),
            { id: 'music', type: 'audio', props: { groupId: 'g' } },
        ];

        expect(resolveSelectAll(withTrack, ['g'])).toEqual(['art', 'music']);
    });
});
