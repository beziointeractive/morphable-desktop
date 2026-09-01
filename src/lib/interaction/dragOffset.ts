/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { Point, SceneObject } from '@/engine/Types';
import { getAncestorIds } from '../scene/objectHierarchy';
import { objectSpace } from '../spatial/objectSpace';

/**
 * A drag in flight, and who it is moving.
 *
 * It used to be the displacement alone — a bare `Point` with no record of which
 * node produced it — while the overlays that read it resolved their own target
 * from `selectedIds[0]`. Those are only the same object by luck, and a group
 * drag is where the luck runs out: pressing an ungrouped object re-selects it
 * before the drag starts, but pressing a *group* does not, and Konva suppresses
 * the click that would have caught the selection up afterwards.
 *
 * So: select a box, give it a Move animation, then press directly on an
 * unrelated group and drag it 400px. The box does not move — and its motion
 * path, its endpoint handles and its anchor crosshair all slide 400px across
 * the canvas tracking the group, ending over empty space, until the button is
 * released and they snap back.
 */
export interface DragOffset {
    /** The node the user grabbed, whose frame `delta` is measured in. */
    readonly nodeId: string;
    /** Every object this drag is moving, the grabbed one included. */
    readonly movedIds: readonly string[];
    /** How far the grabbed node has travelled, in its own parent's frame. */
    readonly delta: Point;
}

/**
 * Whether this drag is carrying `readerId`.
 *
 * Membership is through the tree, not the list: dragging a group moves
 * everything inside it without naming any of them, which is the whole reason a
 * group has a transform.
 */
export function isCarriedByDrag(
    objects: readonly SceneObject[],
    movedIds: readonly string[],
    readerId: string,
): boolean {
    if (movedIds.includes(readerId)) return true;
    return getAncestorIds(objects, readerId).some(id => movedIds.includes(id));
}

/**
 * How far `readerId` has been carried, in scene coordinates.
 *
 * Converted through the **grabbed** node's frame rather than the reader's,
 * because that is the frame the displacement was measured in. It is also the
 * only form that is right for a group drag, where a member is carried by its
 * group's translation and not by its own.
 */
export function sceneDragDelta(
    objects: readonly SceneObject[],
    drag: DragOffset | null,
    readerId: string | undefined,
): Point {
    if (!drag || !readerId) return { x: 0, y: 0 };
    if (!isCarriedByDrag(objects, drag.movedIds, readerId)) return { x: 0, y: 0 };

    return objectSpace(objects, drag.nodeId).sceneDelta(drag.delta);
}
