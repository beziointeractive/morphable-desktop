/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { Point } from '@/engine/Types';
import { getSnapResults, type SnapBox, type SnapGuide } from './snapping';

/**
 * Snapping a thing that is being dragged, whatever kind of thing it is.
 *
 * There are three of these in the editor — one object, a multi-selection, and a
 * group — and the third had none at all: `EditorGroup` renders its own Konva
 * node with its own drag handlers, and the snapping lived inside
 * `EditorObject`. Dragging a group is not routed through `EditorObject` (a
 * member of a group the user has not entered is not draggable, so the group
 * itself is the drag element), so a group simply never snapped and drew no
 * guides.
 *
 * The rule is stated once here rather than copied a third time, because the two
 * copies that did exist had already parted: one converted the drag into scene
 * space and back, the other did not.
 */

/** What is being dragged, in scene coordinates. */
export interface DragSnapInput {
    /**
     * Where the node's origin sits right now, mid-gesture, in scene space.
     *
     * Kept separate from the box because they are not the same point for
     * everything: a group turns about its pivot, so its origin can sit well
     * outside the box its contents cover, while every ordinary object is
     * centre-origin and the two coincide.
     */
    origin: Point;
    /**
     * Where that origin sits according to the document, in scene space.
     *
     * The document does not hear about a drag until it ends, so `bounds` below
     * is measured at the position the object *stored*, not the one it is being
     * shown at. The difference between these two is how far the gesture has
     * carried it, and it is what moves the box up to the cursor. Without it the
     * snap is decided against the box's resting place and every drag is offered
     * the alignments it had before it started.
     */
    restOrigin: Point;
    /** The box to align, in scene space, as measured from the document. */
    bounds: SnapBox;
    stageWidth: number;
    stageHeight: number;
    /** Everything the drag may align to. Must already exclude what is moving. */
    otherBoxes: readonly SnapBox[];
}

export interface DragSnapResult {
    /** Where the node's origin should go, in scene space. */
    origin: Point;
    guides: SnapGuide[];
}

/**
 * Where a drag should land, and the guides to draw for it.
 *
 * Expressed as a displacement of the box rather than as a destination for the
 * origin, which is what makes it work for a group: the snap is decided on the
 * box the user can see, and the same shift is then applied to whatever point
 * the node is positioned by.
 */
export function snapDraggedBox(input: DragSnapInput): DragSnapResult {
    const { origin, restOrigin, bounds, stageWidth, stageHeight, otherBoxes } = input;

    // The box carried up to where the gesture has taken it.
    const centreX = bounds.x + (origin.x - restOrigin.x);
    const centreY = bounds.y + (origin.y - restOrigin.y);

    const { snappedX, snappedY, guides } = getSnapResults(
        centreX,
        centreY,
        bounds.width / 2,
        bounds.height / 2,
        stageWidth,
        stageHeight,
        [],
        [...otherBoxes],
        true,
    );

    return {
        origin: {
            x: origin.x + (snappedX - centreX),
            y: origin.y + (snappedY - centreY),
        },
        guides,
    };
}

/**
 * A point held to the grid, which is drawn in scene coordinates.
 *
 * Rounding a node's own position instead rounds it in its parent's frame: a
 * member of a group offset 37px landed on multiples of the grid *plus 37* and
 * never touched a drawn line, and under a scaled group the effective spacing on
 * screen changed with the scale. The grid runs from the scene origin to the
 * stage edge (`EditorLayer`), so scene space is the only frame it means
 * anything in.
 */
export function snapToGrid(point: Point, gridSize: number): Point {
    if (!Number.isFinite(gridSize) || gridSize <= 0) return point;
    return {
        x: Math.round(point.x / gridSize) * gridSize,
        y: Math.round(point.y / gridSize) * gridSize,
    };
}

/** What was last written to a dragged node, and where the pointer had it first. */
export interface NodeWrite {
    /** The value written to the node, so a later read can recognise it. */
    written: Point;
    /** Where the pointer had put the node before that write. */
    pointer: Point;
}

/**
 * Where the pointer has actually taken a dragged node.
 *
 * Snapping works by writing a corrected position onto the node, and the drag
 * displacement is then measured from that same node — which is only safe while
 * Konva overwrites it again on the next frame. It does not always:
 * `Node._setDragPosition` compares the pointer-derived position against
 * `_lastPos`, which is what Konva last *intended* rather than where the node
 * now is, and skips `setAbsolutePosition` entirely when the two match.
 *
 * So the moment the pointer holds still — which is what anyone does just before
 * releasing — the correction survives into the next frame, gets measured as
 * part of the drag, and is applied again on top of itself. The selection creeps
 * away from the cursor and lands somewhere it was never dropped.
 *
 * Recognising our own write is enough to undo the confusion: if the node still
 * holds exactly what was put there, the pointer has not moved it since, and the
 * position it had before that write is the one the drag should be measured
 * from.
 */
export function pointerPositionOf(nodePosition: Point, lastWrite: NodeWrite | null): Point {
    if (!lastWrite) return nodePosition;

    const untouched = nodePosition.x === lastWrite.written.x
        && nodePosition.y === lastWrite.written.y;

    return untouched ? lastWrite.pointer : nodePosition;
}
