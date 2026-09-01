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
 * The nesting the flat object list encodes, as an actual tree.
 *
 * The runtime stays flat on purpose — z-order, serialisation and the undo stack
 * all work on one array — so the tree is derived here rather than stored. Every
 * renderer and the scene panel share this builder, because a second one would
 * eventually disagree with the first about which object sits inside what.
 */
import type { SceneObject } from '@/engine/Types';
import { isMaskable } from '../shape/canvasPath';
import { getDescendantIds, getParentId, isGroup } from './objectHierarchy';

export interface SceneTreeNode {
    obj: SceneObject;
    /** Empty for anything that is not a group, in paint order. */
    children: SceneTreeNode[];
    /** The direct child this group clips itself to, if it has one. */
    maskObj: SceneObject | null;
}

/**
 * Builds the forest, in paint order.
 *
 * A group takes the slot of whichever comes first: itself, or its earliest
 * descendant. That second half preserves the stacking of scenes authored before
 * groups were objects, where a group only ever occupied its members' position.
 * Once `normaliseSceneOrder` has run the two coincide.
 */
export function buildSceneTree(objects: readonly SceneObject[]): SceneTreeNode[] {
    // Every object, audio included. The tree is *structure* — what contains
    // what — and audio used to be filtered out of it because it is painted
    // apart from the tree, which conflated the two. The cost was that a track
    // could be put in a group by Ctrl+G, be deleted with that group by the
    // cascade, and never once appear in the panel that would have shown it was
    // in there. Paint is decided by `isRenderable`, where it belongs.
    const members = objects;
    const parentOf = resolveParents(objects, members);
    const nodes = new Map(members.map(obj => [obj.id, { obj, children: [], maskObj: null } as SceneTreeNode]));
    const slots = earliestSlots(members, parentOf);

    const roots: SceneTreeNode[] = [];
    for (const obj of members) {
        const parentId = parentOf.get(obj.id);
        const parentNode = parentId ? nodes.get(parentId) : undefined;
        if (parentNode) parentNode.children.push(nodes.get(obj.id)!);
        else roots.push(nodes.get(obj.id)!);
    }

    const bySlot = (a: SceneTreeNode, b: SceneTreeNode) => slots.get(a.obj.id)! - slots.get(b.obj.id)!;
    for (const node of nodes.values()) {
        node.children.sort(bySlot);
        node.maskObj = node.children.find(child => child.obj.props.mask && isMaskable(child.obj))?.obj ?? null;
    }
    roots.sort(bySlot);

    return roots;
}

/**
 * Each object's real parent, with anything unresolvable promoted to the root.
 *
 * A dangling or cyclic `groupId` produces a slightly wrong scene here rather
 * than a lost object or a walk that never ends.
 */
function resolveParents(
    objects: readonly SceneObject[],
    members: readonly SceneObject[],
): Map<string, string | undefined> {
    const present = new Set(members.map(obj => obj.id));
    const parentOf = new Map<string, string | undefined>();

    for (const obj of members) {
        const parentId = getParentId(objects, obj.id);
        parentOf.set(obj.id, parentId && present.has(parentId) ? parentId : undefined);
    }

    for (const obj of members) {
        if (formsCycle(parentOf, obj.id)) parentOf.set(obj.id, undefined);
    }

    return parentOf;
}

function formsCycle(parentOf: Map<string, string | undefined>, id: string): boolean {
    const seen = new Set<string>([id]);
    let current = parentOf.get(id);
    while (current) {
        if (seen.has(current)) return true;
        seen.add(current);
        current = parentOf.get(current);
    }
    return false;
}

/** The flat index each object sorts by: its own, or its earliest descendant's. */
function earliestSlots(
    members: readonly SceneObject[],
    parentOf: Map<string, string | undefined>,
): Map<string, number> {
    const slots = new Map(members.map((obj, index) => [obj.id, index]));

    members.forEach((obj, index) => {
        let ancestorId = parentOf.get(obj.id);
        const seen = new Set<string>([obj.id]);
        while (ancestorId && !seen.has(ancestorId)) {
            seen.add(ancestorId);
            slots.set(ancestorId, Math.min(slots.get(ancestorId)!, index));
            ancestorId = parentOf.get(ancestorId);
        }
    });

    return slots;
}

/** Depth-first walk, a group immediately followed by everything it holds. */
export function flattenSceneTree(nodes: readonly SceneTreeNode[]): SceneObject[] {
    return nodes.flatMap(node => [node.obj, ...flattenSceneTree(node.children)]);
}

/**
 * The flat order the scene should be stored in: each group followed by a
 * contiguous block of its descendants.
 *
 * Reordering in the scene panel can otherwise interleave one group's members
 * with unrelated objects, which the tree builder tolerates but which makes
 * paint order impossible to reason about.
 *
 * The tail is a no-op now that every object is a tree member, and is kept as
 * defence: an object the tree could not place — one naming a parent that is not
 * there — still reaches the order rather than falling out of the document.
 */
export function normaliseSceneOrder(objects: readonly SceneObject[]): string[] {
    const ordered = flattenSceneTree(buildSceneTree(objects)).map(obj => obj.id);
    const placed = new Set(ordered);
    return [...ordered, ...objects.filter(obj => !placed.has(obj.id)).map(obj => obj.id)];
}

/**
 * The name a scene row goes by, which is the text that row actually shows.
 *
 * The fallback to the id is what an object that has never been renamed is
 * listed as, so it is also what a search for one has to go on.
 */
export function sceneRowLabel(obj: SceneObject): string {
    return obj.props.name || (isGroup(obj) ? 'Group' : obj.id);
}

/**
 * The part of the tree a query keeps.
 *
 * Matched on the name alone. Folding the object's type into the haystack
 * sounded useful — it would find every box without renaming one — but a type
 * is a word every object of that kind shares, so `b` matched every box, `e`
 * matched circles, shapes and images alike, and a panel that answered most
 * queries with most of the scene was not filtering at all. The timeline reads
 * names the same way, and the two panels are read against each other.
 *
 * A matching node keeps its whole subtree — narrowing a group the user just
 * named would hide the members they were looking for — and a node that does
 * not match survives only as the path to a match below it.
 */
export function filterSceneTree(nodes: readonly SceneTreeNode[], query: string): SceneTreeNode[] {
    return nodes.flatMap(node => {
        if (sceneRowLabel(node.obj).toLowerCase().includes(query)) return [node];
        const children = filterSceneTree(node.children, query);
        return children.length > 0 ? [{ ...node, children }] : [];
    });
}

/**
 * Whether turning this object's mask on would change anything.
 *
 * A mask is read in exactly one place: `buildSceneTree` gives each group the
 * *first* maskable child that has the flag set, and clips the group to it. So
 * the switch does nothing at all for an object at the root, for a group, for a
 * type that cannot be a mask — and for a second child, because the first one
 * already holds it. It was offered in every one of those cases, where toggling
 * it wrote an undo entry and changed nothing on screen.
 */
export function canMask(objects: readonly SceneObject[], id: string): boolean {
    const obj = objects.find(candidate => candidate.id === id);
    if (!obj || isGroup(obj) || !isMaskable(obj)) return false;

    const parentId = getParentId(objects, id);
    if (!parentId) return false;

    // Free unless a *different* sibling is already the mask; the object that
    // holds it must keep the switch so it can be turned off again.
    const holder = objects.find(candidate =>
        getParentId(objects, candidate.id) === parentId
        && candidate.props.mask
        && isMaskable(candidate));
    return !holder || holder.id === id;
}

/** Whether an object is a group that currently holds anything. */
export function hasChildren(objects: readonly SceneObject[], id: string): boolean {
    const obj = objects.find(candidate => candidate.id === id);
    if (!isGroup(obj)) return false;
    return objects.some(candidate => getParentId(objects, candidate.id) === id);
}

/**
 * A structural change, described by what it does to parentage.
 *
 * Two kinds, kept apart because they are not interchangeable: a removed object
 * takes its descendants with it, while a moved one takes them along to wherever
 * it lands. Passing a move in as a removal reports the group it moved *into* as
 * emptied — and `Runtime.remove` cascades, so acting on that answer would delete
 * the object that had just been put there.
 */
export interface StructuralChange {
    /** Objects about to be removed, along with everything beneath them. */
    removed?: readonly string[];
    /** Objects changing parent: each to the group it ends up in, or the root. */
    moved?: ReadonlyMap<string, string | undefined>;
}

/**
 * Groups that would be left holding nothing once this change is applied.
 *
 * A group with no members draws no pixels, so it has no hit region: it cannot
 * be clicked, dragged or caught by a marquee. It keeps its scene row, its
 * timeline track and its animations, and it survives save and load — an object
 * that exists everywhere except where you could reach it.
 *
 * Nothing on a group records its membership — parentage is a `groupId` on each
 * child — so a group being emptied is never a state change anyone can observe.
 * It has to be re-derived from the change about to be made, which is what this
 * is for, and it has to be asked on every path that can empty one: deleting the
 * last member, and moving the last member out.
 *
 * Run to a fixed point rather than in one pass: a group whose only member was
 * another group empties as soon as that one does.
 *
 * A group that is *already* empty is left alone. Carrying one off inside an
 * unrelated edit would put a change the user did not ask for into their undo
 * step.
 */
export function emptiedGroupIds(
    objects: readonly SceneObject[],
    change: StructuralChange,
): string[] {
    const gone = new Set((change.removed ?? [])
        .flatMap(id => [id, ...getDescendantIds(objects, id)]));
    const parentAfter = (id: string) =>
        change.moved?.has(id) ? change.moved.get(id) : getParentId(objects, id);

    const emptied: string[] = [];
    let grew = true;
    while (grew) {
        grew = false;
        for (const obj of objects) {
            if (gone.has(obj.id) || !hasChildren(objects, obj.id)) continue;
            if (objects.some(other => !gone.has(other.id) && parentAfter(other.id) === obj.id)) {
                continue;
            }
            gone.add(obj.id);
            emptied.push(obj.id);
            grew = true;
        }
    }

    return emptied;
}
