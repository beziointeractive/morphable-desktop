/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { ObjectProps, SceneObject } from '@/engine/Types';
import { bakedChildProps, isIdentityGroupTransform, unbakedChildProps } from '../spatial/groupTransform';
import { getAncestorIds } from './objectHierarchy';
import { getObjectSizeFromProps } from '../spatial/objectSize';

/**
 * Keeping an object where it is when it changes parents.
 *
 * A member stores its position in its group's frame, so a reparent that writes
 * nothing but `groupId` leaves the same numbers being read against a different
 * transform — and the object jumps to wherever its raw coordinates land in the
 * new one. Dragging something out of a moved group put it back where it had
 * been *before* it was grouped, discarding every change made to it while it was
 * inside; and the mirror case, dragging something into a moved group, threw it
 * across the canvas by the group's displacement.
 *
 * Ungrouping never had this: `UngroupObjectsCommand` bakes the group's
 * transform into each child on the way out. Reparenting is the same operation
 * reached by a different gesture, and it did nothing at all. These are the two
 * halves of one rule, and this is the rule.
 *
 * Destructive on purpose. An object taken out of a group keeps the position,
 * rotation, scale and opacity it had *inside* it, exactly as every design tool
 * does — its state in the group is its state, not a costume it takes off at the
 * door.
 */

/** The ancestors of an object, outermost first, as they were authored. */
function ancestorChain(objects: readonly SceneObject[], id: string): SceneObject[] {
    return getAncestorIds(objects, id)
        .map(ancestorId => objects.find(obj => obj.id === ancestorId))
        .filter((obj): obj is SceneObject => obj !== undefined);
}

/** The chain an object hangs off once it has been dropped on `parentId`. */
function chainUnder(objects: readonly SceneObject[], parentId: string | undefined): SceneObject[] {
    if (!parentId) return [];
    const parent = objects.find(obj => obj.id === parentId);
    if (!parent) return [];
    return [...ancestorChain(objects, parentId), parent];
}

/** Authored rather than evaluated, for the reason `ancestorGroupProps` gives. */
function authoredOf(obj: SceneObject): Partial<ObjectProps> {
    return (obj.baseProps ?? obj.props) as Partial<ObjectProps>;
}

/**
 * What an object must store to stay put through a change of parent.
 *
 * Leaves every group it is coming out of, innermost first, then enters every
 * group it is going into, outermost first — which is the order the transforms
 * compose in. Levels shared by both chains are skipped: they applied before and
 * apply after, so folding them in and straight back out would only accumulate
 * floating-point drift.
 *
 * Empty when there is nothing to say — the two chains are the same, or the
 * object is one the group's transform never reached, which `bakedChildProps`
 * decides rather than this.
 */
export function reparentedProps(
    objects: readonly SceneObject[],
    objectId: string,
    newParentId: string | undefined,
): Partial<ObjectProps> {
    const object = objects.find(obj => obj.id === objectId);
    if (!object) return {};

    const from = ancestorChain(objects, objectId);
    const to = chainUnder(objects, newParentId);

    let shared = 0;
    while (shared < from.length && shared < to.length && from[shared].id === to[shared].id) {
        shared += 1;
    }

    const leaving = from.slice(shared);
    const entering = to.slice(shared);
    if (leaving.length === 0 && entering.length === 0) return {};

    // A group that transforms nothing has nothing to hand over, and saying so
    // here rather than letting the arithmetic work it out matters: the bake
    // resolves a size for objects that store none — a circle carries `size`,
    // most objects carry neither — so an identity group would come back with a
    // measured width and height the object never had, as a patch that changes
    // how it is written down without changing anything about it.
    const transforms = [...leaving, ...entering]
        .some(groupObj => !isIdentityGroupTransform(authoredOf(groupObj)));
    if (!transforms) return {};

    let carried = authoredOf(object);
    for (const group of [...leaving].reverse()) {
        carried = { ...carried, ...bakedChildProps(authoredOf(group), object, carried) };
    }
    for (const group of entering) {
        carried = { ...carried, ...unbakedChildProps(authoredOf(group), object, carried) };
    }

    // The size an object already effectively has, so a bake that resolves one
    // for an object storing none does not report it as a change. Most objects
    // store no `width` at all, and comparing against nothing would write the
    // measured size into every reparent that never touched it.
    const wasSized = getObjectSizeFromProps(object.type, authoredOf(object));
    return onlyChanged(authoredOf(object), carried, wasSized);
}

/**
 * What an object is taken to hold for a field it does not name.
 *
 * The bake fills every field in, so without this an identity group — which is
 * every group until one is moved — would report `rotate: undefined -> 0` as a
 * change and write a patch that says nothing. The reparent would then be an
 * edit with an undo step and no effect.
 */
const REBASE_DEFAULTS: Partial<Record<keyof ObjectProps, number>> = {
    x: 0, y: 0, rotate: 0, scale: 1, scaleX: 1, scaleY: 1, opacity: 1,
    // The exact bake puts a group's stretch into the size and its shear into
    // `skewX`. Left out of this list they would be computed and then dropped
    // here, and the drag-out would stay exactly as wrong as it was.
    width: 0, height: 0, skewX: 0, skewY: 0,
};

/** Below this the bake landed on the value the object already had. */
const REBASE_EPSILON = 1e-9;

/** The fields a rebase actually moved, so an undo has the smallest patch to put back. */
function onlyChanged(
    before: Partial<ObjectProps>,
    after: Partial<ObjectProps>,
    wasSized: { width: number; height: number },
): Partial<ObjectProps> {
    const patch: Partial<ObjectProps> = {};

    for (const key of Object.keys(REBASE_DEFAULTS) as (keyof ObjectProps)[]) {
        const value = after[key];
        if (typeof value !== 'number' || !Number.isFinite(value)) continue;

        const current = before[key];
        const measured = key === 'width' ? wasSized.width : key === 'height' ? wasSized.height : undefined;
        const effective = typeof current === 'number'
            ? current
            : measured ?? REBASE_DEFAULTS[key] ?? 0;
        // Compared with a tolerance: composing a matrix and taking it apart
        // again lands on 1.0000000000000002 rather than 1, and a patch of those
        // is a document rewritten by a drag that moved nothing.
        if (Math.abs(effective - value) < REBASE_EPSILON) continue;

        (patch as Record<string, unknown>)[key] = value;
    }

    return patch;
}

/** The values a rebase is about to overwrite, for the undo half of the edit. */
export function reparentedPrevProps(
    objects: readonly SceneObject[],
    objectId: string,
    patch: Partial<ObjectProps>,
): Partial<ObjectProps> {
    const object = objects.find(obj => obj.id === objectId);
    if (!object) return {};

    const authored = authoredOf(object);
    const prev: Partial<ObjectProps> = {};
    for (const key of Object.keys(patch) as (keyof ObjectProps)[]) {
        (prev as Record<string, unknown>)[key] = authored[key];
    }
    return prev;
}
