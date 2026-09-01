/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { ObjectProps } from '@/engine/Types';

/**
 * What a staged animation actually asks for, as opposed to what the form holds.
 *
 * The staging form is seeded with the object's current transform on every open,
 * so `stagedProps` names all eight of those keys before the user has touched
 * anything — and the commit spread the whole bag. A user who changed only the
 * rotation therefore committed a `to` naming rotation, scale, opacity, width,
 * height, both skews and the corner radius, and the engine takes every named
 * key as one the animation owns: it drives them all, holds them at their
 * committed values for the animation's whole span, and re-derives `from` for
 * each. Editing the object's width afterwards then appeared to do nothing for
 * as long as that animation was eligible.
 *
 * The answer is not a value diff. A user who deliberately retypes the value the
 * object already has means it, and a diff cannot tell that apart from never
 * having touched the field. What the commit needs is the set of keys the user
 * actually edited, which the store records as they are edited.
 */

/**
 * The keys the Target Transform block owns.
 *
 * Declared here so the form that renders them and the commit that reads them
 * cannot drift. Deliberately not every key `stagedProps` can hold: `paths`,
 * `pathPoints`, `videoFreezeTime` and `display` travel through the same bag and
 * are named explicitly by the branches that mean them, so they must not be
 * swept up by a generic spread.
 */
export const STAGED_TARGET_KEYS: readonly (keyof ObjectProps)[] = [
    'rotate', 'scale', 'opacity', 'width', 'height', 'skewX', 'skewY', 'cornerRadius',
];

/** Only the target keys the user edited, and only those that hold a value. */
export function stagedTargetChanges(
    staged: Partial<ObjectProps>,
    touched: ReadonlySet<keyof ObjectProps>,
): Partial<ObjectProps> {
    const changes = {} as Record<string, unknown>;

    for (const key of STAGED_TARGET_KEYS) {
        if (!touched.has(key)) continue;
        if (staged[key] === undefined) continue;
        changes[key] = staged[key];
    }

    return changes as Partial<ObjectProps>;
}

/**
 * The starting values an animation needs, and no others.
 *
 * The other half of the same fault, and the one that is easier to miss. `from`
 * was built with twelve keys regardless — the eight above plus x, y, blur and
 * volume — and the engine unions `from` with `to` when deciding what an
 * animation drives. So a plain move pinned a video's volume and an image's blur
 * for its whole span, because they were named in a bag nobody looked at.
 *
 * `travels` keeps x and y for the animations that move the object, which name
 * their destination in `to` by another route and so would otherwise lose their
 * origin.
 */
export function narrowFrom(
    fromProps: Partial<ObjectProps>,
    target: Partial<ObjectProps>,
    travels: boolean,
): Partial<ObjectProps> {
    const narrowed = {} as Record<string, unknown>;

    if (travels) {
        narrowed.x = fromProps.x;
        narrowed.y = fromProps.y;
    }

    for (const key of Object.keys(target) as (keyof ObjectProps)[]) {
        if (fromProps[key] === undefined) continue;
        narrowed[key] = fromProps[key];
    }

    return narrowed as Partial<ObjectProps>;
}
