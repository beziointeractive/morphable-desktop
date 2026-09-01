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
    buildSceneTree,
    canMask,
    emptiedGroupIds,
    filterSceneTree,
    flattenSceneTree,
    hasChildren,
    normaliseSceneOrder,
    sceneRowLabel,
} from './sceneTree';
import type { ObjectProps, SceneObject } from '@/engine/Types';

const obj = (
    id: string,
    type: SceneObject['type'],
    parent?: string,
    extra: Partial<ObjectProps> = {},
): SceneObject => ({
    id,
    type,
    props: { x: 0, y: 0, groupId: parent, ...extra } as ObjectProps,
});

const ids = (nodes: ReturnType<typeof buildSceneTree>): string[] => nodes.map(n => n.obj.id);

describe('buildSceneTree', () => {
    it('returns a flat scene unchanged, in order', () => {
        const scene = [obj('a', 'box'), obj('b', 'box')];
        expect(ids(buildSceneTree(scene))).toEqual(['a', 'b']);
        expect(buildSceneTree(scene).every(n => n.children.length === 0)).toBe(true);
    });

    it('nests members under their group', () => {
        const tree = buildSceneTree([obj('g', 'group'), obj('a', 'box', 'g'), obj('b', 'box', 'g')]);
        expect(ids(tree)).toEqual(['g']);
        expect(ids(tree[0].children)).toEqual(['a', 'b']);
    });

    it('nests a group inside a group', () => {
        const tree = buildSceneTree([
            obj('outer', 'group'),
            obj('inner', 'group', 'outer'),
            obj('leaf', 'box', 'inner'),
        ]);
        expect(ids(tree)).toEqual(['outer']);
        expect(ids(tree[0].children)).toEqual(['inner']);
        expect(ids(tree[0].children[0].children)).toEqual(['leaf']);
    });

    it('places a group at its earliest member, so migrated stacking is kept', () => {
        // A scene authored before groups were objects has the group appended
        // after its members; it must still paint where its members were.
        const tree = buildSceneTree([
            obj('below', 'box', 'g'),
            obj('above', 'box'),
            obj('g', 'group'),
        ]);
        expect(ids(tree)).toEqual(['g', 'above']);
    });

    it('promotes an object whose group is missing rather than dropping it', () => {
        // Losing an object would read as data loss; showing it unnested reads as
        // the data glitch it is.
        expect(ids(buildSceneTree([obj('a', 'box', 'gone')]))).toEqual(['a']);
    });

    it('promotes an object whose parent is not a group', () => {
        expect(ids(buildSceneTree([obj('a', 'box', 'b'), obj('b', 'box')]))).toEqual(['a', 'b']);
    });

    it('breaks a cycle instead of looping forever, keeping both objects', () => {
        // One of the pair is promoted to the root so the chain terminates; which
        // one is not worth pinning, but losing either would be.
        const tree = buildSceneTree([obj('x', 'group', 'y'), obj('y', 'group', 'x')]);
        expect(flattenSceneTree(tree).map(o => o.id).sort()).toEqual(['x', 'y']);
    });

    it('holds audio, which is a member even though it is painted apart', () => {
        // The tree is structure — what contains what. Filtering audio out of it
        // conflated that with paint, and the cost was that a track could be put
        // in a group, deleted with that group, and never once appear in the
        // panel that would have shown it was in there.
        expect(ids(buildSceneTree([obj('a', 'box'), obj('snd', 'audio')]))).toEqual(['a', 'snd']);
    });

    it('puts a grouped audio track inside its group', () => {
        const tree = buildSceneTree([obj('g', 'group'), obj('music', 'audio', 'g')]);

        expect(ids(tree)).toEqual(['g']);
        expect(ids(tree[0].children)).toEqual(['music']);
    });

    it('clips a group to a direct maskable child', () => {
        const tree = buildSceneTree([
            obj('g', 'group'),
            obj('m', 'box', 'g', { mask: true }),
            obj('a', 'box', 'g'),
        ]);
        expect(tree[0].maskObj?.id).toBe('m');
    });

    it('does not let an outer group adopt a mask from a nested subgroup', () => {
        // The clip is traced in the node's own frame, so a mask one level down
        // would be traced in the wrong coordinates.
        const tree = buildSceneTree([
            obj('outer', 'group'),
            obj('inner', 'group', 'outer'),
            obj('m', 'box', 'inner', { mask: true }),
        ]);
        expect(tree[0].maskObj).toBeNull();
        expect(tree[0].children[0].maskObj?.id).toBe('m');
    });
});

describe('flattenSceneTree', () => {
    const scene = [
        obj('outer', 'group'),
        obj('inner', 'group', 'outer'),
        obj('leaf', 'box', 'inner'),
        obj('sibling', 'box', 'outer'),
        obj('loose', 'box'),
    ];

    it('never loses or duplicates an object', () => {
        const flat = flattenSceneTree(buildSceneTree(scene)).map(o => o.id);
        expect(flat.slice().sort()).toEqual(['inner', 'leaf', 'loose', 'outer', 'sibling']);
    });

    it('puts a group immediately before a contiguous block of its descendants', () => {
        expect(flattenSceneTree(buildSceneTree(scene)).map(o => o.id))
            .toEqual(['outer', 'inner', 'leaf', 'sibling', 'loose']);
    });
});

describe('normaliseSceneOrder', () => {
    it('reflows an interleaved scene so each group is contiguous', () => {
        const scene = [
            obj('g', 'group'),
            obj('a', 'box', 'g'),
            obj('intruder', 'box'),
            obj('b', 'box', 'g'),
        ];
        expect(normaliseSceneOrder(scene)).toEqual(['g', 'a', 'b', 'intruder']);
    });

    it('is idempotent', () => {
        const scene = [obj('g', 'group'), obj('a', 'box', 'g'), obj('loose', 'box')];
        const once = normaliseSceneOrder(scene);
        const reordered = once.map(id => scene.find(o => o.id === id)!);
        expect(normaliseSceneOrder(reordered)).toEqual(once);
    });

    it('leaves audio in the place the document gives it', () => {
        // It used to be forced into a trailing block, so a track sat at the
        // bottom of the scene however the user had arranged the list.
        const scene = [obj('snd', 'audio'), obj('a', 'box')];
        expect(normaliseSceneOrder(scene)).toEqual(['snd', 'a']);
    });

    it('keeps a grouped audio track inside its group block', () => {
        const scene = [obj('g', 'group'), obj('music', 'audio', 'g'), obj('loose', 'box')];

        expect(normaliseSceneOrder(scene)).toEqual(['g', 'music', 'loose']);
    });
});

describe('hasChildren', () => {
    it('is true only for a group that currently holds something', () => {
        const scene = [obj('g', 'group'), obj('a', 'box', 'g'), obj('empty', 'group'), obj('loose', 'box')];
        expect(hasChildren(scene, 'g')).toBe(true);
        expect(hasChildren(scene, 'empty')).toBe(false);
        expect(hasChildren(scene, 'loose')).toBe(false);
    });
});

describe('sceneRowLabel', () => {
    it('is the name when there is one', () => {
        expect(sceneRowLabel(obj('a', 'box', undefined, { name: 'Hero' }))).toBe('Hero');
    });

    it('falls back to the id, which is what an unnamed row shows', () => {
        expect(sceneRowLabel(obj('obj_2pxe', 'box'))).toBe('obj_2pxe');
    });

    it('calls an unnamed group Group, as the header does', () => {
        expect(sceneRowLabel(obj('g', 'group'))).toBe('Group');
    });
});

describe('filterSceneTree', () => {
    /** The rows a query leaves, flattened with their depth. */
    const rows = (scene: SceneObject[], query: string): string[] => {
        const walk = (nodes: ReturnType<typeof buildSceneTree>, depth = 0): string[] =>
            nodes.flatMap(node => [
                `${'-'.repeat(depth)}${node.obj.id}`,
                ...walk(node.children, depth + 1),
            ]);
        return walk(filterSceneTree(buildSceneTree(scene), query));
    };

    const named = (id: string, type: SceneObject['type'], name: string, parent?: string) =>
        obj(id, type, parent, { name });

    it('keeps every object that matches, not just the first', () => {
        const scene = [named('a', 'box', 'Box'), named('b', 'box', 'Box'), named('c', 'circle', 'Ring')];
        expect(rows(scene, 'box')).toEqual(['a', 'b']);
    });

    it('keeps matches from more than one group at once', () => {
        const scene = [
            named('g1', 'group', 'One'), named('a', 'box', 'Box', 'g1'),
            named('g2', 'group', 'Two'), named('b', 'box', 'Box', 'g2'),
        ];
        expect(rows(scene, 'box')).toEqual(['g1', '-a', 'g2', '-b']);
    });

    it('keeps the groups a match sits inside, so the indent still reads', () => {
        const scene = [
            named('outer', 'group', 'Outer'), named('inner', 'group', 'Inner', 'outer'),
            named('deep', 'box', 'Target', 'inner'),
        ];
        expect(rows(scene, 'target')).toEqual(['outer', '-inner', '--deep']);
    });

    it('keeps everything inside a group whose own name matched', () => {
        const scene = [named('g', 'group', 'Shapes'), named('a', 'box', 'One', 'g'), named('b', 'circle', 'Two', 'g')];
        expect(rows(scene, 'shapes')).toEqual(['g', '-a', '-b']);
    });

    it('does not list the same object twice when a group and its child both match', () => {
        const scene = [named('g', 'group', 'Box set'), named('a', 'box', 'Box', 'g'), named('b', 'circle', 'Ring', 'g')];
        expect(rows(scene, 'box')).toEqual(['g', '-a', '-b']);
    });

    it('leaves out a branch with nothing matching in it', () => {
        const scene = [named('g', 'group', 'Other'), named('a', 'circle', 'Ring', 'g'), named('b', 'box', 'Box')];
        expect(rows(scene, 'box')).toEqual(['b']);
    });

    it('ignores the object type, which every object of a kind shares', () => {
        // Matching on it meant `b` returned every box and `e` returned circles,
        // shapes and images alike — most of the scene, for most queries.
        const scene = [named('a', 'box', 'Hero'), named('b', 'box', 'Sky'), named('c', 'circle', 'Boat')];
        expect(rows(scene, 'box')).toEqual([]);
        expect(rows(scene, 'bo')).toEqual(['c']);
    });

    it('matches an unnamed object on the id its row shows', () => {
        const scene = [obj('obj_2pxe', 'box'), obj('obj_28n7', 'box'), obj('shape_9', 'shape')];
        expect(rows(scene, 'obj_2')).toEqual(['obj_2pxe', 'obj_28n7']);
    });

    it('returns nothing when nothing matches', () => {
        expect(rows([named('a', 'box', 'Hero')], 'nothing')).toEqual([]);
    });
});

describe('emptiedGroupIds', () => {
    const scene = (...entries: [string, string, string?][]) =>
        entries.map(([id, type, groupId]) => ({
            id, type, props: groupId ? { groupId } : {},
        })) as unknown as SceneObject[];

    it('names a group whose every member is going', () => {
        // B-77: the group survived as an object with no hit region — not
        // clickable, not draggable, not marquee-selectable — while keeping its
        // scene row, its timeline track and its animations.
        const objects = scene(['g', 'group'], ['a', 'rect', 'g'], ['b', 'rect', 'g']);

        expect(emptiedGroupIds(objects, { removed: ['a', 'b'] })).toEqual(['g']);
    });

    it('leaves a group that keeps a member', () => {
        const objects = scene(['g', 'group'], ['a', 'rect', 'g'], ['b', 'rect', 'g']);

        expect(emptiedGroupIds(objects, { removed: ['a'] })).toEqual([]);
    });

    it('cascades to a group whose only member was another group', () => {
        const objects = scene(
            ['outer', 'group'], ['inner', 'group', 'outer'], ['a', 'rect', 'inner'],
        );

        expect(emptiedGroupIds(objects, { removed: ['a'] }).sort()).toEqual(['inner', 'outer']);
    });

    it('counts the descendants of a doomed group as going too', () => {
        const objects = scene(
            ['outer', 'group'], ['inner', 'group', 'outer'], ['a', 'rect', 'inner'],
        );

        expect(emptiedGroupIds(objects, { removed: ['inner'] })).toEqual(['outer']);
    });

    it('leaves an already-empty group alone', () => {
        // Carrying it off inside an unrelated delete would put a change the
        // user did not ask for into their undo step.
        const objects = scene(['empty', 'group'], ['loose', 'rect']);

        expect(emptiedGroupIds(objects, { removed: ['loose'] })).toEqual([]);
    });

    it('says nothing when no groups are involved', () => {
        const objects = scene(['a', 'rect'], ['b', 'rect']);

        expect(emptiedGroupIds(objects, { removed: ['a', 'b'] })).toEqual([]);
    });

    it('names a group whose last member is moved out to the root', () => {
        // The other half of B-77: dragging the sole member's row out in the
        // scene panel empties the group just as deleting it would.
        const objects = scene(['g', 'group'], ['a', 'rect', 'g']);

        expect(emptiedGroupIds(objects, { moved: new Map([['a', undefined]]) })).toEqual(['g']);
    });

    it('names the group a member left, not the one it joined', () => {
        // The trap in treating a move as a removal: `Runtime.remove` cascades,
        // so deleting the destination would take the moved object with it.
        const objects = scene(
            ['from', 'group'], ['to', 'group'], ['a', 'rect', 'from'], ['b', 'rect', 'to'],
        );

        expect(emptiedGroupIds(objects, { moved: new Map([['a', 'to']]) })).toEqual(['from']);
    });

    it('leaves a group whose last member moved deeper inside it', () => {
        const objects = scene(
            ['outer', 'group'], ['inner', 'group', 'outer'], ['a', 'rect', 'outer'],
        );

        expect(emptiedGroupIds(objects, { moved: new Map([['a', 'inner']]) })).toEqual([]);
    });

    it('cascades up when a move empties a nested group', () => {
        const objects = scene(
            ['outer', 'group'], ['inner', 'group', 'outer'], ['a', 'rect', 'inner'],
        );

        expect(emptiedGroupIds(objects, { moved: new Map([['a', undefined]]) }).sort())
            .toEqual(['inner', 'outer']);
    });

    it('reads a removal and a move in the same change', () => {
        const objects = scene(['g', 'group'], ['a', 'rect', 'g'], ['b', 'rect', 'g']);

        expect(emptiedGroupIds(objects, {
            removed: ['a'],
            moved: new Map([['b', undefined]]),
        })).toEqual(['g']);
    });
});

describe('canMask', () => {
    const scene = (...entries: [string, string, string?, boolean?][]) =>
        entries.map(([id, type, groupId, mask]) => ({
            id, type, props: { ...(groupId ? { groupId } : {}), ...(mask ? { mask: true } : {}) },
        })) as unknown as SceneObject[];

    it('offers the switch to a maskable child of a group', () => {
        const objects = scene(['g', 'group'], ['a', 'box', 'g']);

        expect(canMask(objects, 'a')).toBe(true);
    });

    it('refuses an object at the root, where nothing reads the flag', () => {
        // B-73: the switch was live here and toggling it wrote an undo entry
        // and changed nothing on screen.
        const objects = scene(['a', 'box']);

        expect(canMask(objects, 'a')).toBe(false);
    });

    it('refuses a group, whose own mask is never read', () => {
        const objects = scene(['outer', 'group'], ['inner', 'group', 'outer']);

        expect(canMask(objects, 'inner')).toBe(false);
    });

    it('refuses a second child once a sibling already holds the mask', () => {
        // `buildSceneTree` takes the *first* maskable child that has it set.
        const objects = scene(['g', 'group'], ['a', 'box', 'g', true], ['b', 'box', 'g']);

        expect(canMask(objects, 'b')).toBe(false);
    });

    it('keeps the switch for the child that holds it, so it can be turned off', () => {
        const objects = scene(['g', 'group'], ['a', 'box', 'g', true], ['b', 'box', 'g']);

        expect(canMask(objects, 'a')).toBe(true);
    });

    it('refuses a type that cannot be a mask', () => {
        const objects = scene(['g', 'group'], ['a', 'audio', 'g']);

        expect(canMask(objects, 'a')).toBe(false);
    });
});
