/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

/** A group about to be dissolved, and what cannot survive it. */
export interface DissolvingGroup {
    readonly name: string;
    /** Whether the group itself carries animation. */
    readonly animated: boolean;
    /** Whether the group's own scale differs between the two axes. */
    readonly unevenlyScaled: boolean;
    /** Whether the group carries a 3D tilt, which no member can be given. */
    readonly tilted: boolean;
}

function quoted(names: readonly string[]): string {
    if (names.length === 1) return `"${names[0]}"`;
    const quotedNames = names.map(name => `"${name}"`);
    return `${quotedNames.slice(0, -1).join(', ')} and ${quotedNames[quotedNames.length - 1]}`;
}

/**
 * What to tell the user before a group is dissolved, or nothing.
 *
 * Ungrouping keeps the picture: a static group transform maps exactly onto each
 * member and onto every keyframe those members hold, which is nearly every
 * document and is what the rebase in `ungroupRebase` is for. Two cases cannot be
 * kept, and both used to pass in silence.
 *
 * **An animated group.** A group animation applies one motion to every member
 * about a shared pivot, and no rewriting of the members' own targets can
 * reproduce that once each member also has animation of its own. After Effects
 * loses it the same way when a parent is removed — the pose is kept and the
 * parent's contribution is dropped. Morphable does the same; what it owes the
 * user is the sentence saying so, because the only feedback was an undo entry
 * reading "Ungroup 1 objects" while a motion disappeared from the timeline.
 *
 * **A group in 3D.** A tilt is a projective map of the group's whole plane, and
 * there is no per-member transform that reproduces one: two tilts about
 * different pivots do not compose into a tilt, so handing each member its own
 * share is exact only for a member of no size at all. The members are released
 * flat, which is the same bargain as the animated case — keep the pose, drop the
 * parent's contribution — and it earns the same sentence.
 *
 * **A group scaled unevenly.** A member carries one scale factor and would need
 * a shear to express the difference between the two axes, so `bakeGroupTransform`
 * reconciles them to the factor that preserves area and the members end up close
 * rather than equal. Silent divergence again, of the same kind and worth the
 * same sentence.
 *
 * Returned rather than shown, so the message is settled here where it can be
 * read back, and the store decides whether a dialog is the right way to say it.
 */
export function ungroupWarning(groups: readonly DissolvingGroup[]): string | null {
    const animated = groups.filter(group => group.animated).map(group => group.name);
    const stretched = groups.filter(group => group.unevenlyScaled).map(group => group.name);
    const tilted = groups.filter(group => group.tilted).map(group => group.name);
    if (animated.length === 0 && stretched.length === 0 && tilted.length === 0) return null;

    const parts: string[] = [];
    if (animated.length > 0) {
        const subject = animated.length === 1 ? 'its own animation' : 'their own animations';
        parts.push(`${quoted(animated)} will lose ${subject}. The members keep the pose they have now.`);
    }
    if (tilted.length > 0) {
        const subject = tilted.length === 1 ? 'its 3D tilt' : 'their 3D tilts';
        parts.push(
            `${quoted(tilted)} will lose ${subject}, which belongs to the group and`
            + ' cannot be carried onto its contents. The members will be released flat.',
        );
    }
    if (stretched.length > 0) {
        const subject = stretched.length === 1 ? 'is stretched' : 'are stretched';
        parts.push(
            `${quoted(stretched)} ${subject} unevenly, which a member cannot carry exactly,`
            + ' so the members will end up close rather than identical.',
        );
    }
    return parts.join(' ');
}
