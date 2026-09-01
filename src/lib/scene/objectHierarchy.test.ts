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
import { canGroup, canReparent, findCommonAncestor, getAncestorIds, getChildren, getDepth, getDescendantIds, getParentId, getSubtreeHeight, isLockedInTree, isRenderable, topLevelSelection, type HierarchyObject } from './objectHierarchy';
import { MAX_GROUP_DEPTH } from '../core/constants';

const group = (id: string, parent?: string): HierarchyObject =>
    ({ id, type: 'group', props: { groupId: parent } });
const box = (id: string, parent?: string): HierarchyObject =>
    ({ id, type: 'box', props: { groupId: parent } });

/** outer > [inner > [m2, m3], m1], plus a loose object. */
const nested: HierarchyObject[] = [
    group('outer'),
    group('inner', 'outer'),
    box('m2', 'inner'),
    box('m3', 'inner'),
    box('m1', 'outer'),
    box('loose'),
];

/** A chain of `depth` nested groups, g0 at the root. */
function chain(depth: number): HierarchyObject[] {
    return Array.from({ length: depth }, (_, i) => group(`g${i}`, i === 0 ? undefined : `g${i - 1}`));
}

describe('getParentId', () => {
    it('resolves a parent that is a group', () => {
        expect(getParentId(nested, 'm2')).toBe('inner');
    });

    it('reports no parent at the scene root', () => {
        expect(getParentId(nested, 'loose')).toBeUndefined();
    });

    it('treats a groupId naming a missing object as no parent', () => {
        expect(getParentId([box('a', 'gone')], 'a')).toBeUndefined();
    });

    it('treats a groupId naming a non-group as no parent', () => {
        expect(getParentId([box('a', 'b'), box('b')], 'a')).toBeUndefined();
    });

    it('ignores an object claiming itself as its parent', () => {
        expect(getParentId([group('a', 'a')], 'a')).toBeUndefined();
    });
});

describe('getAncestorIds', () => {
    it('returns the chain outermost first', () => {
        expect(getAncestorIds(nested, 'm2')).toEqual(['outer', 'inner']);
    });

    it('is empty for a loose object', () => {
        expect(getAncestorIds(nested, 'loose')).toEqual([]);
    });

    it('terminates on a two-group cycle', () => {
        // The guarantee that matters: a corrupt file makes the scene wrong,
        // not unresponsive. The walk stops the moment it revisits the object it
        // started from, so the chain is truncated rather than repeated forever.
        const cyclic = [group('a', 'b'), group('b', 'a')];
        expect(getAncestorIds(cyclic, 'a')).toEqual(['b']);
    });

    it('stops at the depth ceiling on an over-long chain', () => {
        const deep = chain(MAX_GROUP_DEPTH + 5);
        expect(getAncestorIds(deep, `g${MAX_GROUP_DEPTH + 4}`).length)
            .toBeLessThanOrEqual(MAX_GROUP_DEPTH + 1);
    });
});

describe('getDescendantIds', () => {
    it('includes grandchildren and excludes the group itself', () => {
        expect(getDescendantIds(nested, 'outer').sort())
            .toEqual(['inner', 'm1', 'm2', 'm3']);
    });

    it('returns descendants in scene order, not tree order', () => {
        // The fixture lists inner's children before outer's other member, and
        // that flat order is what paint order and the scene panel follow.
        expect(getDescendantIds(nested, 'outer')).toEqual(['inner', 'm2', 'm3', 'm1']);
    });

    it('is empty for a leaf', () => {
        expect(getDescendantIds(nested, 'm1')).toEqual([]);
    });

    it('terminates on a cycle', () => {
        const cyclic = [group('a', 'b'), group('b', 'a')];
        expect(getDescendantIds(cyclic, 'a')).toEqual(['b']);
    });
});

describe('getChildren', () => {
    it('returns direct children only', () => {
        expect(getChildren(nested, 'outer').map(o => o.id)).toEqual(['inner', 'm1']);
    });
});

describe('getDepth and getSubtreeHeight', () => {
    it('counts the groups an object sits inside', () => {
        expect(getDepth(nested, 'loose')).toBe(0);
        expect(getDepth(nested, 'inner')).toBe(1);
        expect(getDepth(nested, 'm2')).toBe(2);
    });

    it('measures how far nesting reaches below an object', () => {
        expect(getSubtreeHeight(nested, 'outer')).toBe(2);
        expect(getSubtreeHeight(nested, 'inner')).toBe(1);
        expect(getSubtreeHeight(nested, 'm1')).toBe(0);
    });
});

describe('topLevelSelection', () => {
    it('drops an id already covered by another id in the set', () => {
        expect(topLevelSelection(nested, ['outer', 'm2'])).toEqual(['outer']);
    });

    it('keeps siblings', () => {
        expect(topLevelSelection(nested, ['m2', 'm3'])).toEqual(['m2', 'm3']);
    });
});

describe('findCommonAncestor', () => {
    it('finds the deepest group holding every id', () => {
        expect(findCommonAncestor(nested, ['m2', 'm3'])).toBe('inner');
        expect(findCommonAncestor(nested, ['m2', 'm1'])).toBe('outer');
    });

    it('returns undefined when the ids do not share a group', () => {
        expect(findCommonAncestor(nested, ['m2', 'loose'])).toBeUndefined();
    });

    it('returns undefined for an empty selection', () => {
        expect(findCommonAncestor(nested, [])).toBeUndefined();
    });
});

describe('canReparent', () => {
    it('allows a move to the scene root', () => {
        expect(canReparent(nested, 'm2', undefined)).toEqual({ ok: true });
    });

    it('allows a move into an unrelated group', () => {
        expect(canReparent(nested, 'm1', 'inner')).toEqual({ ok: true });
    });

    it('refuses a group as its own parent', () => {
        expect(canReparent(nested, 'outer', 'outer')).toEqual({ ok: false, reason: 'self' });
    });

    it('refuses a move that would close a cycle', () => {
        expect(canReparent(nested, 'outer', 'inner')).toEqual({ ok: false, reason: 'cycle' });
    });

    it('refuses a parent that is not a group', () => {
        expect(canReparent(nested, 'm2', 'm1')).toEqual({ ok: false, reason: 'not-a-group' });
    });

    it('refuses a parent that does not exist', () => {
        expect(canReparent(nested, 'm2', 'gone')).toEqual({ ok: false, reason: 'missing-parent' });
    });

    it('measures the moving subtree, not just the object', () => {
        // A three-level branch landing under a group already near the ceiling
        // breaches it even though the branch's root would fit on its own.
        const deep = chain(MAX_GROUP_DEPTH - 1);
        const branch = [group('b0'), group('b1', 'b0'), group('b2', 'b1')];
        const objects = [...deep, ...branch];
        const target = `g${MAX_GROUP_DEPTH - 2}`;

        expect(canReparent(objects, 'b2', target)).toEqual({ ok: true });
        expect(canReparent(objects, 'b0', target)).toEqual({ ok: false, reason: 'depth' });
    });
});

describe('isRenderable', () => {
    it('excludes the two object kinds that draw nothing', () => {
        expect(isRenderable(box('a'))).toBe(true);
        expect(isRenderable(group('g'))).toBe(false);
        expect(isRenderable({ type: 'audio' })).toBe(false);
    });
});

describe('canGroup', () => {
    /** A chain `g0 > g1 > … > leaf`, as deep as asked for. */
    function chain(depth: number) {
        const objects: { id: string; type: string; props: { groupId?: string } }[] = [];
        for (let i = 0; i < depth; i += 1) {
            objects.push({ id: `g${i}`, type: 'group', props: i === 0 ? {} : { groupId: `g${i - 1}` } });
        }
        objects.push({ id: 'leaf', type: 'box', props: { groupId: `g${depth - 1}` } });
        return objects as never;
    }

    it('allows grouping at the root', () => {
        const objects = [
            { id: 'a', type: 'box', props: {} },
            { id: 'b', type: 'box', props: {} },
        ] as never;

        expect(canGroup(objects, ['a', 'b'])).toBe(true);
    });

    it('refuses a wrap that would push the deepest member past the ceiling', () => {
        // The loader enforces this ceiling by *clearing* the too-deep object's
        // parent, which drops that artwork at the scene root and leaves the
        // empty groups behind. Refusing the gesture is what keeps a file from
        // being saved in a shape its own loader will take apart.
        const objects = chain(MAX_GROUP_DEPTH);

        expect(canGroup(objects, ['leaf'])).toBe(false);
    });

    it('allows a wrap that lands exactly on the ceiling', () => {
        const objects = chain(MAX_GROUP_DEPTH - 2);

        expect(canGroup(objects, ['leaf'])).toBe(true);
    });

    it('counts the height of what is wrapped, not just the member itself', () => {
        // Wrapping a group brings everything beneath it down a level too, so
        // the member's own subtree is what decides — not its depth.
        expect(canGroup(chain(MAX_GROUP_DEPTH - 1), ['g0'])).toBe(true);
        expect(canGroup(chain(MAX_GROUP_DEPTH), ['g0'])).toBe(false);
    });

    it('lets a deep object be regrouped shallower', () => {
        // Grouping a deep member with a root-level one puts the new group at
        // their common ancestor, which is the root — so this moves the deep
        // member up rather than down, and must be allowed.
        const objects = [
            ...(chain(MAX_GROUP_DEPTH) as never as { id: string; type: string; props: { groupId?: string } }[]),
            { id: 'shallow', type: 'box', props: {} },
        ] as never;

        expect(canGroup(objects, ['shallow', 'leaf'])).toBe(true);
    });

    it('refuses an empty selection', () => {
        expect(canGroup([] as never, [])).toBe(false);
    });
});

describe('isLockedInTree', () => {
    /** outer > inner > deep, plus a loose object. */
    const tree = [
        { id: 'outer', type: 'group', props: {} },
        { id: 'inner', type: 'group', props: { groupId: 'outer' } },
        { id: 'deep', type: 'rect', props: { groupId: 'inner' } },
        { id: 'loose', type: 'rect', props: {} },
    ] as unknown as HierarchyObject[];

    const withLock = (id: string) =>
        tree.map(obj => (obj.id === id ? { ...obj, props: { ...obj.props, locked: true } } : obj));

    it('reports an object locked by its own flag', () => {
        expect(isLockedInTree(withLock('loose'), 'loose')).toBe(true);
    });

    it('reaches a grandchild of a locked group', () => {
        // B-75: the lock was written to the group and its *direct* children,
        // so two double-clicks put you inside a locked group with a freely
        // draggable grandchild.
        const locked = withLock('outer');

        expect(isLockedInTree(locked, 'inner')).toBe(true);
        expect(isLockedInTree(locked, 'deep')).toBe(true);
    });

    it('locks a member that joined after the group was locked', () => {
        // The reason this is resolved rather than written down: a copied lock
        // is only true of the members that existed when it was copied.
        const locked = [...withLock('outer'), {
            id: 'newcomer', type: 'rect', props: { groupId: 'outer' },
        }] as unknown as HierarchyObject[];

        expect(isLockedInTree(locked, 'newcomer')).toBe(true);
    });

    it('leaves everything outside the locked group alone', () => {
        const locked = withLock('inner');

        expect(isLockedInTree(locked, 'deep')).toBe(true);
        expect(isLockedInTree(locked, 'outer')).toBe(false);
        expect(isLockedInTree(locked, 'loose')).toBe(false);
    });

    it('is false for a tree with no lock anywhere', () => {
        expect(tree.every(obj => !isLockedInTree(tree, obj.id))).toBe(true);
    });
});
