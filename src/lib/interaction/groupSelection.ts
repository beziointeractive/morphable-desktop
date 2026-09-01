/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

/**
 * What a click, a drag or a marquee acts on once groups can nest.
 *
 * A group is a real object now, so selecting one means selecting *it* rather
 * than enumerating its members — the transformer then attaches to the single
 * container node and the whole subtree moves as one. Drilling in is a path
 * rather than a single id, because a click has to be able to reach an object
 * several levels down one step at a time.
 */
import {
    getAncestorIds,
    getDescendantIds,
    isGroup,
    isLockedInTree,
    type HierarchyObject,
} from '../scene/objectHierarchy';
import { isVisibleInMode } from '../scene/visibility';

/** A scene object as far as selection is concerned. */
export type GroupMember = HierarchyObject;

/** Shared so an unchanged empty result keeps its identity across renders. */
export const NO_IDS: readonly string[] = Object.freeze([]);

/** Every group above this object, outermost first. */
export function getGroupPath(objects: readonly GroupMember[], id: string): string[] {
    return getAncestorIds(objects, id);
}

/** Every id inside a group, in scene order, excluding the group itself. */
export function collectDescendantIds(
    objects: readonly GroupMember[],
    groupId: string,
): string[] {
    return getDescendantIds(objects, groupId);
}

/**
 * How far down the entered path actually applies to this object.
 *
 * Clicking into a different branch does not keep the old path alive; the part
 * the two share is what survives, and everything below it is left.
 */
function sharedPrefixLength(path: readonly string[], entered: readonly string[]): number {
    let shared = 0;
    while (shared < path.length && shared < entered.length && path[shared] === entered[shared]) {
        shared += 1;
    }
    return shared;
}

/**
 * The group a canvas click on `id` acts on, or null when it reaches the object.
 *
 * The outermost group not yet entered: a click on something three levels deep
 * selects the outer group, and only once that has been drilled into does the
 * next click reach the group inside it.
 */
export function getActiveGroupId(
    objects: readonly GroupMember[],
    id: string,
    enteredPath: readonly string[],
): string | null {
    const path = getGroupPath(objects, id);
    if (path.length === 0) return null;
    return path[sharedPrefixLength(path, enteredPath)] ?? null;
}

/**
 * What a canvas click on `id` selects.
 *
 * One id either way: the group object when the click is absorbed by a group,
 * otherwise the object itself.
 */
export function resolveClickSelection(
    objects: readonly GroupMember[],
    id: string,
    enteredPath: readonly string[],
): string[] {
    return [getActiveGroupId(objects, id, enteredPath) ?? id];
}

/** The entered path that survives a click landing on `id`. */
export function resolveEnteredPath(
    objects: readonly GroupMember[],
    id: string,
    enteredPath: readonly string[],
): string[] {
    if (enteredPath.length === 0) return [];
    const path = getGroupPath(objects, id);
    // A click on the group object itself still counts as being inside it.
    if (isGroup(objects.find(obj => obj.id === id))) path.push(id);
    return enteredPath.slice(0, sharedPrefixLength(path, enteredPath));
}

/**
 * The entered path after a double-click on `id`: exactly one level deeper.
 *
 * One level per gesture rather than jumping straight to the object, so a deep
 * nest stays navigable and the user can stop at any level.
 */
export function resolveDrillPath(
    objects: readonly GroupMember[],
    id: string,
    enteredPath: readonly string[],
): string[] {
    const active = getActiveGroupId(objects, id, enteredPath);
    if (!active) return [...enteredPath];

    const path = getGroupPath(objects, id);
    return path.slice(0, path.indexOf(active) + 1);
}

/**
 * Every id a drag starting on `id` should move.
 *
 * What moves is what is selected. Group membership is only consulted when the
 * drag begins outside the current selection, which is the press-and-drag case:
 * Konva raises dragstart before click, so the rule a click would have applied
 * has to be applied here instead.
 */
export function resolveDragSelection(
    objects: readonly GroupMember[],
    id: string,
    selectedIds: readonly string[],
    enteredPath: readonly string[],
): string[] {
    if (selectedIds.includes(id)) return [...selectedIds];
    return resolveClickSelection(objects, id, enteredPath);
}

/**
 * Widens directly-hit ids to the groups that own them, in scene order.
 *
 * A marquee grazing one member has selected the group for the same reason a
 * click on it would have. Ordering comes from the scene rather than from the
 * hits, so the primary selection does not depend on which corner the marquee
 * was dragged from.
 */
export function expandSelectionToGroups(
    objects: readonly GroupMember[],
    ids: readonly string[],
    enteredPath: readonly string[],
): string[] {
    if (ids.length === 0) return [];

    const resolved = new Set<string>();
    for (const id of ids) {
        resolved.add(getActiveGroupId(objects, id, enteredPath) ?? id);
    }

    return objects.filter(obj => resolved.has(obj.id)).map(obj => obj.id);
}

/**
 * Whether Konva should let this node start a drag.
 *
 * Konva always hands a drag to the innermost draggable node, so a member inside
 * a group that has not been drilled into must refuse it — otherwise dragging
 * what looks like a group would quietly move one of its members instead. Both
 * the object and the group container derive their `draggable` from this, so the
 * two can never disagree.
 */
export function isNodeDraggable(
    objects: readonly GroupMember[],
    id: string,
    enteredPath: readonly string[],
    locked: boolean,
): boolean {
    if (locked) return false;
    return getActiveGroupId(objects, id, enteredPath) === null;
}

/**
 * The objects that should light up when the pointer is over `id`.
 *
 * Hovering a member previews what a click would grab, which for a nested group
 * is the whole outermost subtree rather than the immediate parent.
 */
export function resolveHoverMembers(
    objects: readonly GroupMember[],
    id: string | null,
    enteredPath: readonly string[],
): string[] {
    if (!id) return [];
    const active = getActiveGroupId(objects, id, enteredPath);
    return active ? [active, ...collectDescendantIds(objects, active)] : [];
}

/**
 * What Select All takes, at the level the user is working at.
 *
 * Two things were wrong with enumerating every object and toggling each in.
 *
 * It **toggled**: the additive path flips membership, so Select All with one
 * object already picked deselected that one and took the rest, and pressing it
 * twice inverted the selection twice rather than settling on everything. Select
 * All asserts a selection; it does not vote on each object separately.
 *
 * And it took **groups together with their own members**, which is a selection
 * that cannot be dragged correctly: the group moves its subtree by its own
 * transform while each selected child is also moved in its own right, so every
 * grouped object travels twice as far as the ungrouped ones beside it. A group
 * already stands for everything inside it, which is the whole reason a click on
 * a member selects the group.
 *
 * So: the siblings at the current level, and nothing below them. Outside any
 * group that is the top level; having drilled into a group it is that group's
 * direct children, which is the level every other gesture is already acting on.
 *
 * Locked and hidden objects are left out, because the marquee leaves them out —
 * a band drawn over the whole canvas and Ctrl+A are the same request phrased two
 * ways, and they disagreed: the band respected the padlock and the eye while
 * Select All took everything, so the one gesture that could not see what it was
 * grabbing was the one that grabbed the most.
 */
export function resolveSelectAll(
    objects: readonly GroupMember[],
    enteredPath: readonly string[],
): string[] {
    const level = enteredPath[enteredPath.length - 1];
    return objects
        .filter(obj => (obj.props.groupId ?? undefined) === level)
        // Through the tree rather than the object's own flag, for the reason
        // the marquee gives: a member of a locked group is locked.
        .filter(obj => !isLockedInTree(objects, obj.id))
        .filter(obj => isVisibleInMode(obj.props, 'edit'))
        .map(obj => obj.id);
}
