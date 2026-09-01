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
import type { ObjectType, SceneObject } from '@/engine/Types';
import { reorderForZ } from './zOrder';

function object(id: string, type: ObjectType = 'box', groupId?: string): SceneObject {
    return { id, type, props: { x: 0, y: 0, ...(groupId ? { groupId } : {}) } } as SceneObject;
}

/** Four boxes at the root, painted a, b, c, d — d nearest the viewer. */
const FLAT = [object('a'), object('b'), object('c'), object('d')];

/** A group holding two members, with a box on either side of it. */
const NESTED = [
    object('before'),
    object('grp', 'group'),
    object('in1', 'box', 'grp'),
    object('in2', 'box', 'grp'),
    object('after'),
];

describe('reorderForZ — moving to an end', () => {
    it('brings the selection to the front of its siblings', () => {
        expect(reorderForZ(FLAT, ['a'], 'front')).toEqual(['b', 'c', 'd', 'a']);
    });

    it('sends the selection to the back of its siblings', () => {
        expect(reorderForZ(FLAT, ['d'], 'back')).toEqual(['d', 'a', 'b', 'c']);
    });

    it('keeps a multi-selection in the order it already had', () => {
        // Reversing the pair would be an edit of its own, and not one asked for.
        expect(reorderForZ(FLAT, ['a', 'c'], 'front')).toEqual(['b', 'd', 'a', 'c']);
    });

    it('gathers a scattered selection without reordering it', () => {
        expect(reorderForZ(FLAT, ['d', 'b'], 'back')).toEqual(['b', 'd', 'a', 'c']);
    });
});

describe('reorderForZ — stepping one place', () => {
    it('steps a single object forward', () => {
        expect(reorderForZ(FLAT, ['b'], 'forward')).toEqual(['a', 'c', 'b', 'd']);
    });

    it('steps a single object backward', () => {
        expect(reorderForZ(FLAT, ['c'], 'backward')).toEqual(['a', 'c', 'b', 'd']);
    });

    it('moves an adjacent block as a block', () => {
        // Swapping each in index order instead would have the leading one hop
        // over the one behind it, folding a block into itself.
        expect(reorderForZ(FLAT, ['b', 'c'], 'forward')).toEqual(['a', 'd', 'b', 'c']);
    });

    it('moves a block backward without splitting it', () => {
        expect(reorderForZ(FLAT, ['c', 'd'], 'backward')).toEqual(['a', 'c', 'd', 'b']);
    });

    it('carries a scattered selection past one neighbour each', () => {
        expect(reorderForZ(FLAT, ['a', 'c'], 'forward')).toEqual(['b', 'a', 'd', 'c']);
    });
});

describe('reorderForZ — when nothing would move', () => {
    it('refuses a front on something already at the front', () => {
        // A no-op must not reach the undo stack, or Ctrl+Z does nothing visible.
        expect(reorderForZ(FLAT, ['d'], 'front')).toBeNull();
    });

    it('refuses a back on something already at the back', () => {
        expect(reorderForZ(FLAT, ['a'], 'back')).toBeNull();
    });

    it('refuses a step that runs off the end', () => {
        expect(reorderForZ(FLAT, ['d'], 'forward')).toBeNull();
        expect(reorderForZ(FLAT, ['a'], 'backward')).toBeNull();
    });

    it('refuses a move with nothing selected', () => {
        expect(reorderForZ(FLAT, [], 'front')).toBeNull();
    });

    it('ignores an id naming nothing in the scene', () => {
        expect(reorderForZ(FLAT, ['ghost'], 'front')).toBeNull();
    });

    it('refuses a front on the whole selection at once', () => {
        expect(reorderForZ(FLAT, ['a', 'b', 'c', 'd'], 'front')).toBeNull();
    });
});

describe('reorderForZ — inside a group', () => {
    it('restacks a member among its siblings', () => {
        expect(reorderForZ(NESTED, ['in1'], 'front'))
            .toEqual(['before', 'grp', 'in2', 'in1', 'after']);
    });

    it('does not let a member escape its group', () => {
        // Its place in the hierarchy is the scene panel's business; sending it
        // back must not promote it to the root.
        const order = reorderForZ(NESTED, ['in1'], 'back');
        expect(order).toBeNull();
    });

    it('keeps the group contiguous when the group itself moves', () => {
        // The tree tolerates an interleaved group, but paint order stops being
        // possible to reason about — the invariant `normaliseSceneOrder` holds.
        expect(reorderForZ(NESTED, ['grp'], 'front'))
            .toEqual(['before', 'after', 'grp', 'in1', 'in2']);
    });

    it('moves a member and the group independently of one another', () => {
        expect(reorderForZ(NESTED, ['before'], 'front'))
            .toEqual(['grp', 'in1', 'in2', 'after', 'before']);
    });
});

describe('reorderForZ — audio', () => {
    it('leaves audio where it sits rather than shunting it to the end', () => {
        // Audio is painted apart from the tree, so it has no stacking to take
        // part in — but it does have a place in the list the panel shows, and
        // moving something else must not move it. It used to be collected into
        // a trailing block, so raising an unrelated object dropped every track
        // to the bottom of the scene.
        const objects = [object('a'), object('sound', 'audio'), object('b')];

        expect(reorderForZ(objects, ['a'], 'front')).toEqual(['sound', 'b', 'a']);
    });

    it('refuses a move that only shuffles audio', () => {
        const objects = [object('a'), object('sound', 'audio')];

        expect(reorderForZ(objects, ['sound'], 'front')).toBeNull();
    });
});
