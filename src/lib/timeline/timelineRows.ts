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
 * Which rows the timeline shows, and how far each is indented.
 *
 * A group is an animatable object, so it gets a track of its own carrying the
 * animations that move the whole group; its members keep their own tracks
 * underneath it, indented, still carrying their own animations. The order
 * matches the scene panel — topmost object first — so the two lists can be read
 * against each other.
 */
import type { SceneObject } from '@/engine/Types';
import { buildSceneTree, type SceneTreeNode } from '../scene/sceneTree';

export interface TimelineRow {
    obj: SceneObject;
    /** How many groups this row sits inside, for indenting the label. */
    depth: number;
}

/**
 * The visible rows, in display order.
 *
 * `collapsedGroupIds` folds a group away: its own track stays — the group can
 * still be animated while folded — and only its contents are hidden.
 */
export function buildTimelineRows(
    objects: readonly SceneObject[],
    collapsedGroupIds: ReadonlySet<string> = new Set(),
): TimelineRow[] {
    const rows: TimelineRow[] = [];

    const walk = (nodes: readonly SceneTreeNode[], depth: number): void => {
        // Reversed at every level: the scene stores paint order, and both
        // panels list what is in front first.
        for (const node of [...nodes].reverse()) {
            rows.push({ obj: node.obj, depth });
            if (!collapsedGroupIds.has(node.obj.id)) walk(node.children, depth + 1);
        }
    };
    // The walk emits audio at its real depth now that it is a tree member. It
    // used to be appended here instead, flush left at the bottom below every
    // group — so a soundtrack grouped with the artwork it belongs to read as a
    // loose scene-level track, and collapsing that group did not fold it away,
    // because it was not among the group's children to fold.
    walk(buildSceneTree(objects), 0);

    return rows;
}

/**
 * The rows a filter keeps, with the nesting still readable.
 *
 * A row that matched brings the groups it sits inside along with it, because
 * an indent with nothing above it to be indented from reads as a mistake; and
 * when the row is itself a group it brings everything nested under it, since a
 * group named in a search is being asked about as a whole.
 *
 * Depth is what says who holds whom: the rows arrive in display order, so a
 * row's parent is the nearest one above it that is shallower, and its contents
 * are the unbroken run below it that is deeper.
 */
export function filterTimelineRows(
    rows: readonly TimelineRow[],
    matches: (row: TimelineRow) => boolean,
): TimelineRow[] {
    const kept = new Set<number>();

    rows.forEach((row, index) => {
        if (!matches(row)) return;
        kept.add(index);

        let depth = row.depth;
        for (let above = index - 1; above >= 0 && depth > 0; above--) {
            if (rows[above].depth < depth) {
                kept.add(above);
                depth = rows[above].depth;
            }
        }

        for (let below = index + 1; below < rows.length && rows[below].depth > row.depth; below++) {
            kept.add(below);
        }
    });

    return rows.filter((_, index) => kept.has(index));
}
