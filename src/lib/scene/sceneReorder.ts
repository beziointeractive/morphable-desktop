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
import type { PropertyUpdate } from '@/engine/commands/UpdatePropertyCommand';
import { canReparent, getDescendantIds, isDescendantOf } from './objectHierarchy';
import { normaliseSceneOrder } from './sceneTree';

/**
 * Where a dragged row lands, and what that means for the scene.
 *
 * The scene panel used to answer this by doing it: every row the pointer
 * crossed reordered the real document, and Escape put it back. That made the
 * three decisions involved — where in the order, under which parent, and
 * whether it is even legal — impossible to look at on their own. They are one
 * function here, and the panel commits whatever it returns once.
 */

export interface SceneDropTarget {
    /** The row the pointer released over. */
    overId: string;
    /** The group the drop lands in, or undefined for the scene root. */
    parentId?: string;
}

/** One step of nesting, in pixels: the row indent, and the reach of a level. */
export const INDENT_STEP = 24;

/** A row as the panel lays it out, which is all the projection needs. */
export interface DropRow {
    id: string;
    depth: number;
    /** Only a group can hold anything, so only a group can offer a level. */
    isGroup: boolean;
}

/** Where a drag has reached: how deep it is, and under whom. */
export interface DropProjection {
    depth: number;
    parentId?: string;
}

export interface SceneDropResult {
    /** The whole id list, which is what `setObjectsOrder` expects. */
    order: string[];
    /** Only the object whose parent actually changed, if one did. */
    reparents: PropertyUpdate[];
}

/** Everything that travels with a dragged row: itself and all it contains. */
function movingSubtree(objects: readonly SceneObject[], activeId: string): Set<string> {
    return new Set([activeId, ...getDescendantIds(objects, activeId)]);
}

function arrayMove<T>(items: readonly T[], from: number, to: number): T[] {
    const moved = [...items];
    moved.splice(to, 0, ...moved.splice(from, 1));
    return moved;
}

/** The nearest row above the landing slot that sits one level shallower. */
function parentAtDepth(rows: readonly DropRow[], before: number, depth: number): string | undefined {
    if (depth === 0) return undefined;
    for (let index = before - 1; index >= 0; index--) {
        if (rows[index].depth === depth - 1) return rows[index].id;
    }
    return undefined;
}

/**
 * How deep a drag has reached, from how far sideways it went.
 *
 * Dropping *onto* a row can only ever say "next to this", which leaves no way
 * to take something out of a group: every row inside one names that group as
 * its parent, so the only exit was to land on an unrelated loose row, and a
 * scene whose roots are all groups had no exit at all. Sideways is the
 * convention every outliner uses for this — Figma, After Effects, Blender —
 * and it reads the same slot the drop indicator does.
 *
 * The result is clamped to what the neighbours allow: no deeper than one level
 * inside the row above, and no shallower than the row below, which would
 * otherwise be left hanging under a parent that no longer precedes it.
 */
export function projectDrop(
    rows: readonly DropRow[],
    activeId: string,
    overId: string,
    offsetX: number,
): DropProjection | null {
    const activeIndex = rows.findIndex(row => row.id === activeId);
    const overIndex = rows.findIndex(row => row.id === overId);
    if (activeIndex === -1 || overIndex === -1) return null;

    const landed = arrayMove(rows, activeIndex, overIndex);
    const above = landed[overIndex - 1];
    const below = landed[overIndex + 1];

    const ceiling = above ? above.depth + (above.isGroup ? 1 : 0) : 0;
    const floor = below ? below.depth : 0;
    const wanted = rows[activeIndex].depth + Math.round(offsetX / INDENT_STEP);
    const depth = Math.min(Math.max(wanted, floor), ceiling);

    return { depth, parentId: parentAtDepth(landed, overIndex, depth) };
}

/**
 * What a drop would do, or null if it would do nothing or is not allowed.
 *
 * Null covers the cases the caller treats the same way — a move the hierarchy
 * refuses, and a drop that changes neither the order nor the parent — because
 * in both there is nothing to record.
 */
export function resolveSceneDrop(
    objects: readonly SceneObject[],
    activeId: string,
    target: SceneDropTarget,
    rows: readonly DropRow[],
): SceneDropResult | null {
    const active = objects.find(obj => obj.id === activeId);
    if (!active) return null;

    // A row inside what is being dragged is not a place to put it. Landing on
    // the dragged row itself is fine, though: that is a pure change of depth,
    // which is how something leaves a group without moving up or down.
    const onItself = activeId === target.overId;
    if (!onItself && isDescendantOf(objects, target.overId, activeId)) return null;

    const parentId = target.parentId;
    // Asked for every drag, a group's included. The old panel checked only when
    // an object was dragged, so a group could be dropped into its own child.
    if (!canReparent(objects, activeId, parentId).ok) return null;

    const moving = movingSubtree(objects, activeId);
    const carried = objects.filter(obj => moving.has(obj.id));
    const rest = objects.filter(obj => !moving.has(obj.id));

    // Read off the rows the panel is actually showing, not inferred from paint
    // order. The panel reverses each *sibling set*, so a lower paint index does
    // mean lower on screen for two siblings — but not for a group and something
    // it holds, where the header precedes its members in both orders. Deriving
    // the direction from paint indices therefore got every drop involving a
    // group and its own member backwards: dropping a member on its group's
    // header landed it after the group's entire subtree instead of beside it.
    //
    // The rows are also the only thing that knows about collapsed groups, whose
    // contents have no row at all.
    const activeRow = rows.findIndex(row => row.id === activeId);
    const overRow = rows.findIndex(row => row.id === target.overId);
    if (activeRow === -1 || overRow === -1) return null;

    // Rows are listed top to bottom, so a larger index is further down: the
    // dragged row is rising when it sits below the one it was dropped on.
    const risingOnScreen = activeRow > overRow;

    const anchor = rest.findIndex(obj => obj.id === target.overId);
    if (!onItself && anchor === -1) return null;

    // Dropped on itself the row has not travelled, so it keeps its place and
    // only its parent changes; normalising below moves it into the right block.
    const placed = onItself ? [...objects] : [...rest];
    if (!onItself) placed.splice(risingOnScreen ? anchor + 1 : anchor, 0, ...carried);

    // Normalised so each group owns a contiguous block. The old drag never did
    // this, which is how one group's members ended up interleaved with objects
    // that had nothing to do with them.
    const projected = placed.map(obj => obj.id === activeId
        ? { ...obj, props: { ...obj.props, groupId: parentId } }
        : obj);
    const order = normaliseSceneOrder(projected);

    const reparents: PropertyUpdate[] = active.props.groupId === parentId ? [] : [{
        objectId: activeId,
        prevProps: { groupId: active.props.groupId },
        newProps: { groupId: parentId },
    }];

    const unchanged = reparents.length === 0
        && order.length === objects.length
        && order.every((id, index) => objects[index]?.id === id);
    return unchanged ? null : { order, reparents };
}
