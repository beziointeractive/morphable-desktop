/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { SceneObject } from '@/engine/Types';
import { buildSceneTree, flattenSceneTree, type SceneTreeNode } from './sceneTree';

/**
 * Restacking objects.
 *
 * Paint order is the scene's flat object array — later is nearer the viewer —
 * and the tree the renderer walks is derived from it. So a restack is a question
 * about that array, and the answer is computed here rather than in a command, a
 * menu handler or a keyboard handler, all three of which would otherwise need
 * their own copy of it.
 *
 * Restacking happens **within a parent**. Sending a group member to the back puts
 * it behind its siblings, never outside the group: an object's place in the
 * hierarchy is what the scene panel is for, and every comparable editor keeps the
 * two operations apart.
 */

export const Z_ORDER_MOVES = ['front', 'forward', 'backward', 'back'] as const;
export type ZOrderMove = typeof Z_ORDER_MOVES[number];

/** Whether a move takes the selection as far as it goes, rather than one step. */
function isJump(move: ZOrderMove): boolean {
    return move === 'front' || move === 'back';
}

/**
 * The selection moved to one end of its siblings, keeping the order it had.
 *
 * Reversing a multi-selection would be its own edit, and one the user did not
 * ask for.
 */
function jumped(siblings: SceneTreeNode[], selected: Set<string>, move: ZOrderMove): SceneTreeNode[] {
    const moving = siblings.filter(node => selected.has(node.obj.id));
    const staying = siblings.filter(node => !selected.has(node.obj.id));
    return move === 'front' ? [...staying, ...moving] : [...moving, ...staying];
}

/**
 * The selection stepped one place past the nearest sibling it is not part of.
 *
 * Walked from the end for a forward step and from the start for a backward one,
 * so a block of adjacent selected objects travels together. Swapping each in
 * index order instead would have the leading one hop over the one behind it,
 * and a three-object block would fold into itself.
 */
function stepped(siblings: SceneTreeNode[], selected: Set<string>, move: ZOrderMove): SceneTreeNode[] {
    const next = [...siblings];
    const forward = move === 'forward';
    const indices = next.map((_, index) => index);
    if (forward) indices.reverse();

    for (const index of indices) {
        const target = forward ? index + 1 : index - 1;
        if (!selected.has(next[index].obj.id)) continue;
        if (target < 0 || target >= next.length) continue;
        if (selected.has(next[target].obj.id)) continue;
        [next[index], next[target]] = [next[target], next[index]];
    }

    return next;
}

/** One level of siblings, restacked. Unchanged when it holds nothing selected. */
function restack(siblings: SceneTreeNode[], selected: Set<string>, move: ZOrderMove): SceneTreeNode[] {
    if (!siblings.some(node => selected.has(node.obj.id))) return siblings;
    return isJump(move) ? jumped(siblings, selected, move) : stepped(siblings, selected, move);
}

/** The same move applied at every level of the tree that has something selected. */
function restackTree(nodes: SceneTreeNode[], selected: Set<string>, move: ZOrderMove): SceneTreeNode[] {
    const deep = nodes.map(node => (
        node.children.length > 0
            ? { ...node, children: restackTree(node.children, selected, move) }
            : node
    ));
    return restack(deep, selected, move);
}

/**
 * The scene's new flat order, or null when the selection is already there.
 *
 * Null rather than the unchanged order because a Bring to Front on something
 * already at the front is not an edit, and putting one on the undo stack would
 * make Ctrl+Z do nothing visible.
 *
 * The result keeps each group as a contiguous block, which is the same shape
 * `normaliseSceneOrder` produces. Audio keeps its own place in the order — it is
 * painted apart from the tree, so it has no stacking to take part in.
 */
export function reorderForZ(
    objects: readonly SceneObject[],
    selectedIds: readonly string[],
    move: ZOrderMove,
): string[] | null {
    const present = new Set(objects.map(obj => obj.id));
    const selected = new Set(selectedIds.filter(id => present.has(id)));
    if (selected.size === 0) return null;

    const tree = buildSceneTree(objects);
    const before = flattenSceneTree(tree).map(obj => obj.id);
    const after = flattenSceneTree(restackTree(tree, selected, move)).map(obj => obj.id);

    // Compared on paint order alone. Comparing whole arrays would call it a
    // change whenever audio was sitting mid-array, since it is collected into a
    // trailing block below — and audio has no stacking to take part in.
    if (after.every((id, index) => id === before[index])) return null;

    const placed = new Set(after);
    return [...after, ...objects.map(obj => obj.id).filter(id => !placed.has(id))];
}
