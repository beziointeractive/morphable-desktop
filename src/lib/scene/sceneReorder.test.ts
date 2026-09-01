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
import { INDENT_STEP, projectDrop, resolveSceneDrop } from './sceneReorder';
import type { DropRow } from './sceneReorder';
import { buildSceneTree, normaliseSceneOrder } from './sceneTree';
import type { SceneTreeNode } from './sceneTree';
import type { ObjectProps, SceneObject } from '@/engine/Types';

const obj = (id: string, type: SceneObject['type'], parent?: string): SceneObject => ({
    id,
    type,
    props: { x: 0, y: 0, groupId: parent } as ObjectProps,
});

/** outer > [inner > [deep], near], plus two loose objects and an audio clip. */
const scene: SceneObject[] = [
    obj('a', 'box'),
    obj('outer', 'group'),
    obj('inner', 'group', 'outer'),
    obj('deep', 'box', 'inner'),
    obj('near', 'box', 'outer'),
    obj('b', 'box'),
    obj('snd', 'audio'),
];

/** Exactly what `ScenePanel` lists: roots reversed, each sibling set reversed. */
function displayRows(objects: readonly SceneObject[]): DropRow[] {
    const walk = (nodes: readonly SceneTreeNode[], depth: number): DropRow[] =>
        [...nodes].reverse().flatMap(node => [
            { id: node.obj.id, depth, isGroup: node.obj.type === 'group' },
            ...walk(node.children, depth + 1),
        ]);
    return walk(buildSceneTree(objects), 0);
}

const parentOf = (objects: readonly SceneObject[], id: string) =>
    objects.find(o => o.id === id)?.props.groupId;

describe('resolveSceneDrop — nothing to do', () => {
    it('refuses a drop that leaves a row exactly where it was', () => {
        expect(resolveSceneDrop(scene, 'a', { overId: 'a' }, rows)).toBeNull();
    });

    it('refuses a drop that would change neither order nor parent', () => {
        // Landing exactly where it already was is not an undo entry.
        expect(resolveSceneDrop(scene, 'deep', { overId: 'inner', parentId: 'inner' }, rows)).toBeNull();
    });
});

describe('resolveSceneDrop — reordering', () => {
    it('moves a loose object past another', () => {
        const result = resolveSceneDrop(scene, 'a', { overId: 'b' }, rows);
        expect(result).not.toBeNull();
        expect(result!.order.indexOf('a')).toBeGreaterThan(result!.order.indexOf('b'));
    });

    it('reports no reparent when only the order changed', () => {
        expect(resolveSceneDrop(scene, 'a', { overId: 'b' }, rows)!.reparents).toEqual([]);
    });

    it('never loses an object, audio included', () => {
        // Audio has no scene row at all, but `setObjectsOrder` takes the whole
        // list and quietly moves anything missing to the back.
        const result = resolveSceneDrop(scene, 'a', { overId: 'b' }, rows)!;
        expect([...result.order].sort()).toEqual(scene.map(o => o.id).sort());
    });
});

describe('resolveSceneDrop — reparenting', () => {
    it('adopts the group a row is dropped inside', () => {
        const result = resolveSceneDrop(scene, 'a', { overId: 'outer', parentId: 'outer' }, rows)!;
        expect(result.reparents).toEqual([{
            objectId: 'a',
            prevProps: { groupId: undefined },
            newProps: { groupId: 'outer' },
        }]);
    });

    it('adopts the parent of the row it lands beside', () => {
        const result = resolveSceneDrop(scene, 'a', { overId: 'near', parentId: 'outer' }, rows)!;
        expect(result.reparents[0].newProps).toEqual({ groupId: 'outer' });
    });

    it('takes a row out of its group when dropped beside a loose one', () => {
        const result = resolveSceneDrop(scene, 'near', { overId: 'b' }, rows)!;
        expect(result.reparents[0].newProps).toEqual({ groupId: undefined });
    });

    it('takes a row out of its group without moving it up or down', () => {
        // Landing on itself at a shallower depth. This is the whole reason the
        // depth is projected: a scene whose only loose rows are groups used to
        // offer nowhere to drop that meant "out".
        const result = resolveSceneDrop(scene, 'near', { overId: 'near' }, rows)!;
        expect(result.reparents[0].newProps).toEqual({ groupId: undefined });
    });
});

describe('resolveSceneDrop — a dragged group', () => {
    it('carries its grandchildren, not just its direct members', () => {
        // The old drag moved only the objects whose groupId matched directly,
        // so a nested group's contents were left where they were.
        const result = resolveSceneDrop(scene, 'outer', { overId: 'a' }, rows)!;
        const at = (id: string) => result.order.indexOf(id);
        expect(at('deep')).toBeGreaterThan(at('outer'));
        expect(at('deep')).toBeLessThan(at('outer') + 4);
    });

    it('refuses to be dropped inside its own child', () => {
        expect(resolveSceneDrop(scene, 'outer', { overId: 'inner', parentId: 'inner' }, rows)).toBeNull();
    });

    it('refuses to be dropped beside a row inside itself', () => {
        // Landing next to a descendant means adopting a parent that is itself
        // about to move, which closes a cycle in the parent chain.
        expect(resolveSceneDrop(scene, 'outer', { overId: 'deep', parentId: 'inner' }, rows)).toBeNull();
    });

    it('refuses a nest that would breach the depth ceiling', () => {
        // Counted against the moving subtree's own height, not just the row:
        // a three-deep branch dropped into a six-deep group breaches it even
        // though the row itself would fit.
        const deepChain: SceneObject[] = [obj('g0', 'group')];
        for (let level = 1; level < 8; level++) {
            deepChain.push(obj(`g${level}`, 'group', `g${level - 1}`));
        }
        deepChain.push(obj('branch', 'group'), obj('leaf', 'box', 'branch'));

        expect(resolveSceneDrop(deepChain, 'branch', { overId: 'g7', parentId: 'g7' }, displayRows(deepChain)))
            .toBeNull();
    });
});

describe('resolveSceneDrop — the order it produces', () => {
    it('gives each group a contiguous block', () => {
        // The old drag never normalised, so a group's members could end up
        // interleaved with objects that had nothing to do with them.
        const result = resolveSceneDrop(scene, 'a', { overId: 'near', parentId: 'outer' }, rows)!;
        const projected = result.order.map(id => {
            const source = scene.find(o => o.id === id)!;
            return id === 'a' ? { ...source, props: { ...source.props, groupId: 'outer' } } : source;
        });
        expect(normaliseSceneOrder(projected)).toEqual(result.order);
    });

    it('leaves the objects it did not move where they were, relative to each other', () => {
        const result = resolveSceneDrop(scene, 'a', { overId: 'b' }, rows)!;
        const untouched = result.order.filter(id => id !== 'a');
        const before = scene.map(o => o.id).filter(id => id !== 'a');
        expect(untouched).toEqual(before);
    });

    it('does not disturb the parents of the rows it carried', () => {
        const result = resolveSceneDrop(scene, 'outer', { overId: 'a' }, rows)!;
        expect(result.reparents).toEqual([]);
        expect(parentOf(scene, 'deep')).toBe('inner');
    });
});

/**
 * The fixture as the panel actually lists it.
 *
 * Every sibling set is reversed on screen, so `near` — which follows `inner` in
 * paint order — is listed above it. This had `inner, deep, near`, a layout the
 * panel never produces, so the projector was being checked against a scene that
 * does not exist. Derived from `buildSceneTree` rather than written out again,
 * because that is the thing it has to agree with.
 */
const rows: DropRow[] = displayRows(scene);

describe('projectDrop', () => {
    it('leaves a row where it is when the drag stays vertical', () => {
        expect(projectDrop(rows, 'near', 'near', 0)).toEqual({ depth: 1, parentId: 'outer' });
    });

    it('lets a row out of its group when the drag reaches left', () => {
        // `deep`, because what sits below it is at the root: outdenting a row
        // that still has a deeper one under it is what the floor refuses.
        expect(projectDrop(rows, 'deep', 'deep', -INDENT_STEP))
            .toEqual({ depth: 1, parentId: 'outer' });
    });

    it('refuses to outdent a row that something deeper still hangs off', () => {
        // `near` is listed directly above `inner`, so taking it to the root
        // would leave `inner` naming a parent that no longer precedes it.
        expect(projectDrop(rows, 'near', 'near', -INDENT_STEP))
            .toEqual({ depth: 1, parentId: 'outer' });
    });

    it('rounds to the nearest level rather than the one crossed', () => {
        // Half a step is still the level it started on, so a drag that wanders
        // sideways by a few pixels does not reparent anything.
        expect(projectDrop(rows, 'near', 'near', -INDENT_STEP * 0.4)?.depth).toBe(1);
    });

    it('puts a row inside the group above it when the drag reaches right', () => {
        expect(projectDrop(rows, 'a', 'a', INDENT_STEP)).toEqual({ depth: 1, parentId: 'outer' });
    });

    it('will not go deeper than one level inside the row above', () => {
        // 'a' is listed under 'deep', which holds nothing, so 'deep''s own
        // depth is the ceiling — reaching further right cannot invent a level
        // that no group offers.
        expect(projectDrop(rows, 'a', 'a', INDENT_STEP * 5)?.depth).toBe(2);
    });

    it('will not outdent past the row below, which would orphan it', () => {
        expect(projectDrop(rows, 'inner', 'inner', -INDENT_STEP * 3)?.depth).toBe(1);
    });

    it('reads the slot the row would land in, not the one it left', () => {
        // Dropping 'a' on 'deep' lands it between 'inner' and 'deep', where the
        // deepest it can be is inside 'inner'.
        expect(projectDrop(rows, 'a', 'deep', INDENT_STEP * 5)).toEqual({ depth: 2, parentId: 'inner' });
    });

    it('gives the root to anything dropped at the top of the list', () => {
        expect(projectDrop(rows, 'a', 'b', INDENT_STEP * 5)).toEqual({ depth: 0, parentId: undefined });
    });

    it('finds the parent by looking back for the level above', () => {
        // Landing under 'deep' at depth 1: the parent is 'outer', which is two
        // rows further back, not 'inner' immediately above.
        expect(projectDrop(rows, 'a', 'near', 0)).toEqual({ depth: 1, parentId: 'outer' });
    });

    it('has nothing to say about a row that is not on screen', () => {
        expect(projectDrop(rows, 'gone', 'a', 0)).toBeNull();
    });
});

describe('resolveSceneDrop — dropping onto a group header', () => {
    /** The ids the panel would list after applying a result. */
    const displayAfter = (result: NonNullable<ReturnType<typeof resolveSceneDrop>>) => {
        const patched = new Map(result.reparents.map(r => [r.objectId, r.newProps.groupId]));
        const index = new Map(scene.map(obj => [obj.id, obj]));
        const after = result.order.map(id => {
            const obj = index.get(id)!;
            return patched.has(id)
                ? { ...obj, props: { ...obj.props, groupId: patched.get(id) } } as SceneObject
                : obj;
        });
        return displayRows(after).map(row => row.id);
    };

    const drop = (activeId: string, overId: string) => {
        const projected = projectDrop(rows, activeId, overId, 0)!;
        return resolveSceneDrop(scene, activeId, { overId, parentId: projected.parentId }, rows)!;
    };

    it('lands a member beside the header it was dropped on, not past the group', () => {
        // B-48. The direction was inferred from paint order, which is the
        // reverse of the display order for two *siblings* but not for a group
        // and something it holds — the header precedes its members in both. So
        // this landed `near` after everything `outer` contained.
        expect(displayAfter(drop('near', 'outer')))
            .toEqual(['snd', 'b', 'near', 'outer', 'inner', 'deep', 'a']);
    });

    it('lifts a nested group out beside its parent', () => {
        expect(displayAfter(drop('inner', 'outer')))
            .toEqual(['snd', 'b', 'inner', 'deep', 'outer', 'near', 'a']);
    });

    it('moves a grandchild up beside the group it was dropped on', () => {
        expect(displayAfter(drop('deep', 'inner')))
            .toEqual(['snd', 'b', 'outer', 'near', 'deep', 'inner', 'a']);
    });

    it('still puts a sibling on the right side of a sibling', () => {
        // The case that always worked, kept so the fix cannot pay for the
        // group case with this one.
        expect(displayAfter(drop('a', 'b'))).toEqual(['snd', 'a', 'b', 'outer', 'near', 'inner', 'deep']);
    });

    it('refuses a drop on a row that is not listed', () => {
        // Everything inside a collapsed group has no row at all, and a
        // direction cannot be read for one.
        expect(resolveSceneDrop(scene, 'a', { overId: 'deep' }, rows.filter(r => r.id !== 'deep')))
            .toBeNull();
    });
});
