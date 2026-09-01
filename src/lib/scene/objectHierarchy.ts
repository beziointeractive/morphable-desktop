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
 * Walking the group hierarchy the scene's flat object list encodes.
 *
 * `props.groupId` names a parent, so the flat list is a forest. Every walk here
 * is cycle-safe and depth-bounded rather than trusting the data: a `groupId`
 * can be written by drag-and-drop in the scene panel and can arrive from a file
 * anyone may have edited, and a parent chain that loops would otherwise hang
 * the renderer instead of showing a slightly wrong scene.
 */
import { MAX_GROUP_DEPTH } from '@/lib/core/constants';
import type { ObjectProps, ObjectType } from '@/engine/Types';

/**
 * The part of a scene object the hierarchy needs.
 *
 * Structural rather than `SceneObject` so these rules can be exercised without
 * building whole objects, the way the selection rules already are.
 */
export interface HierarchyObject {
    id: string;
    type: ObjectType;
    // The whole bag rather than the two fields the ancestry walk reads: the
    // rules built on top of ancestry ask about visibility and the rest, and a
    // type that promised only two fields let `display` be read as `undefined`
    // on an object that had it set.
    props: Partial<ObjectProps>;
}

/** Why a reparent was refused, so the caller can say something useful. */
export type ReparentRejection =
    | 'self'
    | 'cycle'
    | 'depth'
    | 'missing-parent'
    | 'not-a-group';

export type ReparentCheck =
    | { ok: true }
    | { ok: false; reason: ReparentRejection };

export function isGroup(obj: HierarchyObject | undefined): boolean {
    return obj?.type === 'group';
}

/**
 * Whether an object draws pixels of its own.
 *
 * Groups contribute only a transform and audio contributes only sound, so
 * neither belongs in a bounding box, a snap target, or a hit test.
 */
export function isRenderable(obj: Pick<HierarchyObject, 'type'>): boolean {
    return obj.type !== 'group' && obj.type !== 'audio';
}

/**
 * Cached per object list, because these walks are on the editor's hot path.
 *
 * Every query below needs the id index, and building it is O(n) — so a render
 * that asks one question per object, or a snap pass that measures every object
 * against the rest, was quadratic in the size of the scene. A resize gesture
 * does both on every pointer move, which is where it was felt: at a few hundred
 * objects the indexing alone cost more than the frame it was for.
 *
 * Keyed on the array's identity, and safe to be: the store hands out a freshly
 * built array on every refresh, and nothing mutates one in place. Objects
 * themselves are mutated in place, but the map holds references rather than
 * copies, so a props change is visible through a cached index. Weak, so an
 * array from a superseded refresh is collected with its index.
 */
const indexCache = new WeakMap<readonly HierarchyObject[], Map<string, HierarchyObject>>();

function indexById(objects: readonly HierarchyObject[]): Map<string, HierarchyObject> {
    const cached = indexCache.get(objects);
    if (cached) return cached;

    const index = new Map(objects.map(obj => [obj.id, obj]));
    indexCache.set(objects, index);
    return index;
}

/** One object by id, through the shared index rather than a linear scan. */
export function objectById<T extends HierarchyObject>(
    objects: readonly T[],
    id: string,
): T | undefined {
    return indexById(objects).get(id) as T | undefined;
}

/**
 * The parent this object actually has, as opposed to the one it claims.
 *
 * A `groupId` pointing at something missing, at itself, or at a non-group is
 * reported as no parent at all — see the invariant on `ObjectProps.groupId`.
 */
export function getParentId(
    objects: readonly HierarchyObject[],
    id: string,
): string | undefined {
    return resolveParentId(indexById(objects), id);
}

function resolveParentId(
    index: Map<string, HierarchyObject>,
    id: string,
): string | undefined {
    const claimed = index.get(id)?.props.groupId;
    if (!claimed || claimed === id) return undefined;
    return isGroup(index.get(claimed)) ? claimed : undefined;
}

/**
 * Direct children of a group, in scene order.
 *
 * Generic so a caller holding full scene objects gets them back, rather than
 * the structural subset these rules are written against.
 */
export function getChildren<T extends HierarchyObject>(
    objects: readonly T[],
    parentId: string,
): T[] {
    const index = indexById(objects);
    return objects.filter(obj => resolveParentId(index, obj.id) === parentId);
}

/**
 * Every group above this object, outermost first.
 *
 * Bounded by the depth ceiling, so a chain that loops back on itself stops
 * rather than running forever.
 */
export function getAncestorIds(
    objects: readonly HierarchyObject[],
    id: string,
): string[] {
    const index = indexById(objects);
    const chain: string[] = [];
    const seen = new Set<string>([id]);

    let current = resolveParentId(index, id);
    while (current && !seen.has(current) && chain.length <= MAX_GROUP_DEPTH) {
        chain.push(current);
        seen.add(current);
        current = resolveParentId(index, current);
    }

    return chain.reverse();
}

/**
 * Whether an object is locked, by its own flag or by any group above it.
 *
 * Resolved here rather than written down the subtree. A lock copied onto the
 * members is only true of the members that existed when it was copied — one
 * dragged in afterwards is not locked — and unlocking cannot tell a member the
 * group locked from one the user locked by hand, so it frees both. Locking a
 * group also reached its direct children only, so two double-clicks put you
 * inside a locked group with a freely draggable grandchild.
 */
export function isLockedInTree(objects: readonly HierarchyObject[], id: string): boolean {
    const byId = indexById(objects);
    if (byId.get(id)?.props.locked === true) return true;
    return getAncestorIds(objects, id)
        .some(ancestorId => byId.get(ancestorId)?.props.locked === true);
}

/** Everything below this object, in scene order, excluding the object itself. */
export function getDescendantIds(
    objects: readonly HierarchyObject[],
    id: string,
): string[] {
    const index = indexById(objects);
    const inside = new Set<string>([id]);
    const found: string[] = [];

    // One pass in scene order is enough because a parent always resolves before
    // its children are tested only when the list is already depth-ordered, so
    // the loop repeats until it stops finding anything new instead.
    let grew = true;
    while (grew) {
        grew = false;
        for (const obj of objects) {
            if (inside.has(obj.id)) continue;
            const parent = resolveParentId(index, obj.id);
            if (parent && inside.has(parent)) {
                inside.add(obj.id);
                found.push(obj.id);
                grew = true;
            }
        }
    }

    return found;
}

export function isDescendantOf(
    objects: readonly HierarchyObject[],
    candidateId: string,
    ancestorId: string,
): boolean {
    return getAncestorIds(objects, candidateId).includes(ancestorId);
}

/** How many groups this object sits inside. Zero at the scene root. */
export function getDepth(objects: readonly HierarchyObject[], id: string): number {
    return getAncestorIds(objects, id).length;
}

/** How many levels of nesting sit below this object. Zero for a leaf. */
export function getSubtreeHeight(
    objects: readonly HierarchyObject[],
    id: string,
): number {
    const base = getDepth(objects, id);
    return getDescendantIds(objects, id)
        .reduce((deepest, childId) => Math.max(deepest, getDepth(objects, childId) - base), 0);
}

/**
 * Drops any id that is already covered by another id in the set.
 *
 * Grouping a group together with one of its own children would otherwise tear
 * that child out of the very group being moved wholesale.
 */
export function topLevelSelection(
    objects: readonly HierarchyObject[],
    ids: readonly string[],
): string[] {
    const selected = new Set(ids);
    return ids.filter(id =>
        !getAncestorIds(objects, id).some(ancestorId => selected.has(ancestorId)));
}

/**
 * The deepest group that contains all of these objects, or undefined for the
 * scene root. Used to decide where a newly created group belongs.
 */
export function findCommonAncestor(
    objects: readonly HierarchyObject[],
    ids: readonly string[],
): string | undefined {
    if (ids.length === 0) return undefined;

    let common = getAncestorIds(objects, ids[0]);
    for (const id of ids.slice(1)) {
        const chain = getAncestorIds(objects, id);
        let shared = 0;
        while (shared < common.length && common[shared] === chain[shared]) shared++;
        common = common.slice(0, shared);
    }

    return common[common.length - 1];
}

/**
 * Whether wrapping these objects in a new group would fit inside the ceiling.
 *
 * `canReparent` cannot answer this: it needs a parent that already exists, and
 * the group being asked about has not been made yet. The arithmetic is the
 * same — the new group lands one level below whatever ancestor the members
 * share, and the deepest member's subtree lands one below that.
 *
 * Without this check `Ctrl+G` accepted any nesting depth, and the *loader* was
 * the one that enforced the ceiling — by clearing `groupId` on whatever sat too
 * deep, which drops that artwork at the scene root and leaves the now-empty
 * groups behind. The session that built the hierarchy saw nothing wrong;
 * reopening the file was where the work went missing.
 */
export function canGroup(
    objects: readonly HierarchyObject[],
    memberIds: readonly string[],
): boolean {
    if (memberIds.length === 0) return false;

    const parentId = findCommonAncestor(objects, memberIds);
    const groupDepth = parentId === undefined ? 0 : getDepth(objects, parentId) + 1;
    const tallest = memberIds.reduce(
        (deepest, id) => Math.max(deepest, getSubtreeHeight(objects, id)),
        0,
    );

    return groupDepth + 1 + tallest <= MAX_GROUP_DEPTH;
}

/**
 * Whether an object may be moved under a new parent.
 *
 * The depth test measures the moving object's whole subtree, not just the
 * object: dropping a three-deep branch into a six-deep group would otherwise
 * pass the check and then breach the ceiling.
 */
export function canReparent(
    objects: readonly HierarchyObject[],
    movingId: string,
    newParentId: string | undefined,
): ReparentCheck {
    if (newParentId === undefined) return { ok: true };
    if (newParentId === movingId) return { ok: false, reason: 'self' };

    const parent = objects.find(obj => obj.id === newParentId);
    if (!parent) return { ok: false, reason: 'missing-parent' };
    if (!isGroup(parent)) return { ok: false, reason: 'not-a-group' };
    if (isDescendantOf(objects, newParentId, movingId)) return { ok: false, reason: 'cycle' };

    const landing = getDepth(objects, newParentId) + 1 + getSubtreeHeight(objects, movingId);
    if (landing > MAX_GROUP_DEPTH) return { ok: false, reason: 'depth' };

    return { ok: true };
}
