/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { Group, Line, Rect, Text } from 'react-konva';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { useEditorStore } from '@/stores/editorStore';
import type { ObjectProps, ObjectType, SceneObject } from '@/engine/Types';
import { getObjectExtentFromProps } from '../spatial/objectSize';
import { getDescendantIds, isRenderable } from '@/lib/scene/objectHierarchy';
import { getShapePlacement } from '@/lib/shape/shapeTransform';
import { applyMatrix, IDENTITY_MATRIX, type Matrix2D } from '@/lib/spatial/groupTransform';
import { liveParentWorldMatrix } from '@/lib/spatial/objectSpace';

export interface GapRect {
    x: number;
    y: number;
    width: number;
    height: number;
    label: string;
    axis: 'x' | 'y';
}

export interface SnapGuide {
    id: string;
    points?: number[];
    markers?: { x: number; y: number }[];
    gapRects?: GapRect[];
}

export interface SnapBox {
    x: number;       // center x
    y: number;       // center y
    width: number;   // full width
    height: number;  // full height
}

export interface SnapPoint {
    x: number;
    y: number;
}

/** How close, in screen pixels, an edge must come before a guide takes it. */
const SNAP_THRESHOLD_PX = 8;

/**
 * The narrowest space between two boxes that counts as a gap at all.
 *
 * Below this the two are touching as far as distribution is concerned, and
 * offering to place a third object in the slot would be noise.
 */
const MIN_GAP = 2;

/**
 * Zoom currently applied to the stage.
 *
 * Snapping is measured in scene units, but what the user is aiming with is a
 * cursor on screen. Holding the threshold at a fixed number of scene units made
 * snapping unreachable when zoomed out and inescapably sticky when zoomed in,
 * so the scale is tracked and the threshold converted per call.
 */
let snapStageScale = 1;

/** Called by the editor whenever the stage zoom changes. */
export function setSnapStageScale(scale: number): void {
    snapStageScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
}

/** The snap distance in scene units at the current zoom. */
export function getSnapThreshold(): number {
    return SNAP_THRESHOLD_PX / snapStageScale;
}

/**
 * The axis-aligned box an object actually occupies on the canvas.
 *
 * Guides are axis-aligned, so a rotated object still has to be matched by the
 * upright box that contains it. Using its unrotated width and height instead
 * drew guides that visibly missed the artwork they claimed to align with — the
 * further from square the rotation, the wider the gap.
 *
 * Every snappable type is centre-origin, so the rotation only changes the
 * extent, never the centre.
 */
export function getSnapBounds(type: ObjectType, props: Partial<ObjectProps>): SnapBox {
    return snapBoundsThrough(type, props, IDENTITY_MATRIX);
}

/**
 * The same box, placed where the object is actually drawn.
 *
 * `getSnapBounds` reads the position and scale an object *stores*, which is its
 * parent's frame — scene space only while it sits at the top level. Guides are
 * drawn in scene space and matched against coordinates in scene space, so a
 * member of a group that has been moved was offered as a target at the position
 * it held before the group was created.
 */
export function getSceneSnapBounds(
    objects: readonly SceneObject[],
    object: SceneObject,
): SnapBox {
    if (object.type === 'group') {
        const contents = groupContentsBounds(objects, object.id);
        if (contents) return contents;
    }
    return snapBoundsThrough(object.type, object.props, liveParentWorldMatrix(objects, object.id));
}

/**
 * The box a group actually covers: the one its contents cover.
 *
 * A group carries no `width`, `height` or `size` of its own, so measuring one
 * the way everything else is measured fell through to the default and answered
 * **100x100 at its pivot** — a rectangle the group invented, unrelated to
 * anything on screen. Nothing noticed while groups were only ever excluded from
 * the target list; it mattered the moment a group had to be measured as the
 * thing *being* dragged.
 *
 * Every descendant is taken, not just the immediate children, and each is
 * placed by its own full chain — so a group inside a group needs no special
 * case and no matrix is composed twice. Groups and audio contribute nothing,
 * for the reason `isRenderable` gives: neither draws anything to align to.
 *
 * Null for a group with nothing drawable in it, which has no box rather than
 * an empty one at the origin.
 */
function groupContentsBounds(objects: readonly SceneObject[], id: string): SnapBox | null {
    const boxes = getDescendantIds(objects, id)
        .map(descendantId => objects.find(obj => obj.id === descendantId))
        .filter((obj): obj is SceneObject => obj !== undefined && isRenderable(obj))
        .map(obj => snapBoundsThrough(obj.type, obj.props, liveParentWorldMatrix(objects, obj.id)));

    if (boxes.length === 0) return null;

    const minX = Math.min(...boxes.map(b => b.x - b.width / 2));
    const maxX = Math.max(...boxes.map(b => b.x + b.width / 2));
    const minY = Math.min(...boxes.map(b => b.y - b.height / 2));
    const maxY = Math.max(...boxes.map(b => b.y + b.height / 2));

    return {
        x: (minX + maxX) / 2,
        y: (minY + maxY) / 2,
        width: maxX - minX,
        height: maxY - minY,
    };
}

/**
 * The upright box an object covers, once a group chain has been applied to it.
 *
 * The four corners are carried across individually rather than the box being
 * resized by a single factor. A group scaled unevenly is not a similarity, so
 * no single factor describes it: collapsing to one made the axis that had been
 * exact wrong instead, by half the difference between the two scales — for a
 * 1x/4x group, many times the snap threshold. Mapping corners through the
 * matrix is exact for any affine transform, uneven scale and mirroring
 * included, and for a chain of them.
 *
 * Extents come from `getObjectExtentFromProps`, which is where the rule lives:
 * a shape's are measured from its path, because a shape carries no width until
 * a transform handle writes one and the `|| 100` this used to spell out offered
 * every drawing as a 100x100 box it was not. The multi-select drag passes its
 * own, measured from the live Konva nodes, which mid-gesture carry a scale the
 * stored props do not yet have.
 */
export function snapBoundsThrough(
    type: ObjectType,
    props: Partial<ObjectProps>,
    world: Matrix2D,
): SnapBox {
    const own = getShapePlacement(props);
    const extent = getObjectExtentFromProps(type, props);
    const halfWidth = Math.abs(extent.width * own.scale) / 2;
    const halfHeight = Math.abs(extent.height * own.scale) / 2;
    // A shape's drawn box need not straddle its own origin; everything else
    // does, and answers zero here.
    const centreX = own.x + extent.offsetX * own.scale;
    const centreY = own.y + extent.offsetY * own.scale;

    const theta = (own.rotate * Math.PI) / 180;
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [signX, signY] of CORNER_SIGNS) {
        const localX = signX * halfWidth;
        const localY = signY * halfHeight;
        const corner = applyMatrix(world, {
            x: centreX + localX * cos - localY * sin,
            y: centreY + localX * sin + localY * cos,
        });
        minX = Math.min(minX, corner.x);
        maxX = Math.max(maxX, corner.x);
        minY = Math.min(minY, corner.y);
        maxY = Math.max(maxY, corner.y);
    }

    // The centre is mapped rather than averaged out of the corners. An affine
    // map preserves midpoints, so the two agree mathematically — but averaging
    // four rotated corners does not land on exactly the same float, and an
    // unrotated object's box has to come back with the coordinates it went in
    // with rather than with a rounding error on the end.
    const centre = applyMatrix(world, { x: centreX, y: centreY });

    return {
        x: centre.x,
        y: centre.y,
        width: maxX - minX,
        height: maxY - minY,
    };
}

const CORNER_SIGNS: readonly (readonly [number, number])[] = [
    [-1, -1], [1, -1], [1, 1], [-1, 1],
];

let cachedBoxesVersion: readonly SceneObject[] | null = null;
let cachedBoxesMap = new Map<string, SnapBox>();

function getOrComputeSnapBoxesMap(objects: readonly SceneObject[]): Map<string, SnapBox> {
    if (cachedBoxesVersion === objects) {
        return cachedBoxesMap;
    }
    const map = new Map<string, SnapBox>();
    for (const o of objects) {
        if (
            isRenderable(o) &&
            o.props.visible !== false &&
            o.props.display !== false
        ) {
            map.set(o.id, getSceneSnapBounds(objects, o));
        }
    }
    cachedBoxesVersion = objects;
    cachedBoxesMap = map;
    return map;
}

/**
 * Boxes of every scene object that can be snapped against, minus the ones
 * currently being dragged.
 *
 * Three rules, and each one is a thing a user would notice going wrong: an
 * object being dragged must not snap to itself, a group has no geometry of its
 * own so members would snap to a rectangle their parent invented, and something
 * the eye or the display switch has taken off the canvas must not go on
 * attracting what is left.
 */
export function snapBoxesFrom(
    objects: readonly SceneObject[],
    excludeIds: readonly string[] = [],
): SnapBox[] {
    const map = getOrComputeSnapBoxesMap(objects);
    if (excludeIds.length === 0) {
        return Array.from(map.values());
    }
    const excludeSet = new Set(excludeIds);
    const result: SnapBox[] = [];
    for (const [id, box] of map) {
        if (!excludeSet.has(id)) {
            result.push(box);
        }
    }
    return result;
}

/** The same, for the scene the store is holding. */
export function getSnapBoxes(excludeIds: string[] = []): SnapBox[] {
    return snapBoxesFrom(useRuntimeStore.getState().objects, excludeIds);
}

interface EdgeCandidate {
    /** Position of the guide line on the snapping axis. */
    pos: number;
    /** Extent of the guide line along the other axis. */
    from: number;
    to: number;
}

export interface EdgeSnapResult {
    value: number;
    guide: SnapGuide | null;
}

/**
 * Snaps a single box edge that is actively being dragged (a resize handle) to the
 * nearest canvas or object guide.
 *
 * Unlike `getSnapResults`, which matches a whole box against candidate centres, this
 * only looks at the one edge under the cursor. That is what makes the guide engage the
 * instant that edge reaches a line, instead of waiting for the rest of the box — whose
 * opposite side is pinned during a resize — to happen to line up as well.
 */
export function snapEdge(
    axis: 'x' | 'y',
    rawEdge: number,
    crossStart: number,
    crossEnd: number,
    stageWidth: number,
    stageHeight: number,
    otherBoxes: SnapBox[] = []
): EdgeSnapResult {
    const isX = axis === 'x';
    const stageLen = isX ? stageWidth : stageHeight;
    const crossLen = isX ? stageHeight : stageWidth;

    // Canvas edges and the centre line always span the full canvas
    const candidates: EdgeCandidate[] = [
        { pos: 0, from: 0, to: crossLen },
        { pos: stageLen / 2, from: 0, to: crossLen },
        { pos: stageLen, from: 0, to: crossLen },
    ];

    otherBoxes.forEach(b => {
        const center = isX ? b.x : b.y;
        const half = (isX ? b.width : b.height) / 2;
        const crossCenter = isX ? b.y : b.x;
        const crossHalf = (isX ? b.height : b.width) / 2;

        // The guide is drawn long enough to touch both the dragged box and its partner
        const from = Math.min(crossStart, crossCenter - crossHalf);
        const to = Math.max(crossEnd, crossCenter + crossHalf);

        candidates.push({ pos: center - half, from, to });
        candidates.push({ pos: center, from, to });
        candidates.push({ pos: center + half, from, to });
    });

    let best: EdgeCandidate | null = null;
    let bestDist = getSnapThreshold();

    for (const candidate of candidates) {
        const dist = Math.abs(rawEdge - candidate.pos);
        if (dist < bestDist) {
            bestDist = dist;
            best = candidate;
        }
    }

    if (!best) {
        return { value: rawEdge, guide: null };
    }

    return {
        value: best.pos,
        guide: {
            id: `${isX ? 'v' : 'h'}-${best.pos}`,
            points: isX
                ? [best.pos, best.from, best.pos, best.to]
                : [best.from, best.pos, best.to, best.pos],
        },
    };
}

interface XGuideCandidate {
    lineX: number;
    startY: number;
    endY: number;
    rawMarkerYs: number[];
}

interface YGuideCandidate {
    lineY: number;
    startX: number;
    endX: number;
    rawMarkerXs: number[];
}

interface GapCandidateX {
    candidateX: number;
    gapSize: number;
}

interface GapCandidateY {
    candidateY: number;
    gapSize: number;
}

export function getXGapCandidates(
    rawY: number,
    halfW: number,
    halfH: number,
    otherBoxes: SnapBox[]
): GapCandidateX[] {
    const candidates: GapCandidateX[] = [];
    if (otherBoxes.length === 0) return candidates;

    const myTop = rawY - halfH;
    const myBottom = rawY + halfH;

    const nearbyBoxes = otherBoxes.filter(b => {
        const bTop = b.y - b.height / 2;
        const bBottom = b.y + b.height / 2;
        const verticalOverlap = Math.min(myBottom, bBottom) - Math.max(myTop, bTop);
        return verticalOverlap > -150;
    });

    if (nearbyBoxes.length === 0) return candidates;

    const sorted = [...nearbyBoxes].map(b => ({
        left: b.x - b.width / 2,
        right: b.x + b.width / 2,
        top: b.y - b.height / 2,
        bottom: b.y + b.height / 2,
        box: b
    })).sort((a, b) => a.left - b.left);

    // Neighbours only, never a pair with something between them. Every pair
    // was enumerated once — so a gap was measured straight through whatever
    // box happened to sit inside it, and the object was offered a position
    // that could land it *on top of* that box. The guide finder has always
    // walked neighbours, so the two also disagreed about which arrangement
    // was being measured, and a snap taken from one was invisible to the other.
    for (let i = 0; i < sorted.length - 1; i++) {
        const A = sorted[i];
        const B = sorted[i + 1];

        // Scenario 1: the dragged box fits BETWEEN A and B.
        if (A.right < B.left) {
            const gap = (B.left - A.right - 2 * halfW) / 2;
            if (gap >= MIN_GAP) {
                candidates.push({ candidateX: (A.right + B.left) / 2, gapSize: gap });
            }
        }

        // Scenario 2: the dragged box goes OUTSIDE a pair that already has a gap.
        const between = B.left - A.right;
        if (between < MIN_GAP) continue;
        candidates.push({ candidateX: B.right + between + halfW, gapSize: between });
        candidates.push({ candidateX: A.left - between - halfW, gapSize: between });
    }

    return candidates;
}

export function getYGapCandidates(
    rawX: number,
    halfW: number,
    halfH: number,
    otherBoxes: SnapBox[]
): GapCandidateY[] {
    const candidates: GapCandidateY[] = [];
    if (otherBoxes.length === 0) return candidates;

    const myLeft = rawX - halfW;
    const myRight = rawX + halfW;

    const nearbyBoxes = otherBoxes.filter(b => {
        const bLeft = b.x - b.width / 2;
        const bRight = b.x + b.width / 2;
        const horizOverlap = Math.min(myRight, bRight) - Math.max(myLeft, bLeft);
        return horizOverlap > -150;
    });

    if (nearbyBoxes.length === 0) return candidates;

    const sorted = [...nearbyBoxes].map(b => ({
        left: b.x - b.width / 2,
        right: b.x + b.width / 2,
        top: b.y - b.height / 2,
        bottom: b.y + b.height / 2,
        box: b
    })).sort((a, b) => a.top - b.top);

    // Neighbours only, for the reason `getXGapCandidates` gives.
    for (let i = 0; i < sorted.length - 1; i++) {
        const A = sorted[i];
        const B = sorted[i + 1];

        // Scenario 1: D between A and B vertically.
        if (A.bottom < B.top) {
            const gap = (B.top - A.bottom - 2 * halfH) / 2;
            if (gap >= MIN_GAP) {
                candidates.push({ candidateY: (A.bottom + B.top) / 2, gapSize: gap });
            }
        }

        // Scenario 2: D outside A and B vertically.
        const between = B.top - A.bottom;
        if (between < MIN_GAP) continue;
        candidates.push({ candidateY: B.bottom + between + halfH, gapSize: between });
        candidates.push({ candidateY: A.top - between - halfH, gapSize: between });
    }

    return candidates;
}

export function findXGapRects(
    snappedX: number,
    snappedY: number,
    halfW: number,
    halfH: number,
    otherBoxes: SnapBox[],
    /**
     * The gap the snap was actually taken on, when one was.
     *
     * Without it this measured against `draggedGaps[0]` — the dragged object's
     * *leftmost* gap, whichever that happens to be — so an object placed to
     * make two gaps of 50 was checked against an unrelated gap of 100, matched
     * nothing, and drew no guide at all. The object jumped and the canvas said
     * nothing about why. Left undefined for the incidental case, where the
     * object was snapped by an edge and the gaps happen to come out equal.
     */
    takenGap?: number,
): GapRect[] {
    if (otherBoxes.length === 0) return [];

    const myLeft = snappedX - halfW;
    const myRight = snappedX + halfW;
    const myTop = snappedY - halfH;
    const myBottom = snappedY + halfH;

    const items = [
        { id: 'dragged', left: myLeft, right: myRight, top: myTop, bottom: myBottom },
        ...otherBoxes.map((b, idx) => ({
            id: `box-${idx}`,
            left: b.x - b.width / 2,
            right: b.x + b.width / 2,
            top: b.y - b.height / 2,
            bottom: b.y + b.height / 2
        }))
    ];

    const relevantItems = items.filter(it => {
        if (it.id === 'dragged') return true;
        const verticalOverlap = Math.min(myBottom, it.bottom) - Math.max(myTop, it.top);
        return verticalOverlap > -150;
    }).sort((a, b) => a.left - b.left);

    interface GapInfo {
        leftItem: typeof items[0];
        rightItem: typeof items[0];
        x1: number;
        x2: number;
        size: number;
        hasDragged: boolean;
    }

    const gaps: GapInfo[] = [];
    for (let i = 0; i < relevantItems.length - 1; i++) {
        const itemA = relevantItems[i];
        const itemB = relevantItems[i + 1];
        const gapSize = itemB.left - itemA.right;
        if (gapSize >= 2) {
            gaps.push({
                leftItem: itemA,
                rightItem: itemB,
                x1: itemA.right,
                x2: itemB.left,
                size: gapSize,
                hasDragged: itemA.id === 'dragged' || itemB.id === 'dragged'
            });
        }
    }

    if (gaps.length === 0) return [];

    const draggedGaps = gaps.filter(g => g.hasDragged);
    if (draggedGaps.length === 0) return [];

    const targetSize = takenGap ?? draggedGaps[0].size;
    // Scaled with the zoom, like every other tolerance here. A fixed scene-unit
    // figure meant the guide grew stricter as the user zoomed out, which is the
    // opposite of what the snap it describes was doing.
    const equalGaps = gaps.filter(g => Math.abs(g.size - targetSize) < getSnapThreshold());

    if (equalGaps.length < 2) return [];

    const involvedItems = new Set<typeof items[0]>();
    equalGaps.forEach(g => {
        involvedItems.add(g.leftItem);
        involvedItems.add(g.rightItem);
    });

    let minY = Infinity;
    let maxY = -Infinity;
    involvedItems.forEach(it => {
        minY = Math.min(minY, it.top);
        maxY = Math.max(maxY, it.bottom);
    });

    const roundedSize = Math.round(targetSize);
    const matchedGapRects: GapRect[] = [];

    equalGaps.forEach(g => {
        matchedGapRects.push({
            x: g.x1,
            y: minY,
            width: g.x2 - g.x1,
            height: maxY - minY,
            label: `${roundedSize}`,
            axis: 'x'
        });
    });

    return matchedGapRects;
}

export function findYGapRects(
    snappedX: number,
    snappedY: number,
    halfW: number,
    halfH: number,
    otherBoxes: SnapBox[],
    /** The gap the snap was taken on; see `findXGapRects`. */
    takenGap?: number,
): GapRect[] {
    if (otherBoxes.length === 0) return [];

    const myLeft = snappedX - halfW;
    const myRight = snappedX + halfW;
    const myTop = snappedY - halfH;
    const myBottom = snappedY + halfH;

    const items = [
        { id: 'dragged', left: myLeft, right: myRight, top: myTop, bottom: myBottom },
        ...otherBoxes.map((b, idx) => ({
            id: `box-${idx}`,
            left: b.x - b.width / 2,
            right: b.x + b.width / 2,
            top: b.y - b.height / 2,
            bottom: b.y + b.height / 2
        }))
    ];

    const relevantItems = items.filter(it => {
        if (it.id === 'dragged') return true;
        const horizOverlap = Math.min(myRight, it.right) - Math.max(myLeft, it.left);
        return horizOverlap > -150;
    }).sort((a, b) => a.top - b.top);

    interface GapInfo {
        topItem: typeof items[0];
        bottomItem: typeof items[0];
        y1: number;
        y2: number;
        size: number;
        hasDragged: boolean;
    }

    const gaps: GapInfo[] = [];
    for (let i = 0; i < relevantItems.length - 1; i++) {
        const itemA = relevantItems[i];
        const itemB = relevantItems[i + 1];
        const gapSize = itemB.top - itemA.bottom;
        if (gapSize >= 2) {
            gaps.push({
                topItem: itemA,
                bottomItem: itemB,
                y1: itemA.bottom,
                y2: itemB.top,
                size: gapSize,
                hasDragged: itemA.id === 'dragged' || itemB.id === 'dragged'
            });
        }
    }

    if (gaps.length === 0) return [];

    const draggedGaps = gaps.filter(g => g.hasDragged);
    if (draggedGaps.length === 0) return [];

    const targetSize = takenGap ?? draggedGaps[0].size;
    // Scaled with the zoom, like every other tolerance here. A fixed scene-unit
    // figure meant the guide grew stricter as the user zoomed out, which is the
    // opposite of what the snap it describes was doing.
    const equalGaps = gaps.filter(g => Math.abs(g.size - targetSize) < getSnapThreshold());

    if (equalGaps.length < 2) return [];

    const involvedItems = new Set<typeof items[0]>();
    equalGaps.forEach(g => {
        involvedItems.add(g.topItem);
        involvedItems.add(g.bottomItem);
    });

    let minX = Infinity;
    let maxX = -Infinity;
    involvedItems.forEach(it => {
        minX = Math.min(minX, it.left);
        maxX = Math.max(maxX, it.right);
    });

    const roundedSize = Math.round(targetSize);
    const matchedGapRects: GapRect[] = [];

    equalGaps.forEach(g => {
        matchedGapRects.push({
            x: minX,
            y: g.y1,
            width: maxX - minX,
            height: g.y2 - g.y1,
            label: `${roundedSize}`,
            axis: 'y'
        });
    });

    return matchedGapRects;
}

export function getSnapResults(
    rawX: number,
    rawY: number,
    halfW: number,
    halfH: number,
    stageWidth: number,
    stageHeight: number,
    referencePoints: SnapPoint[] = [],
    otherBoxes: SnapBox[] = [],
    isEndPoint: boolean = true
) {
    let snappedX = rawX;
    let snappedY = rawY;
    const guides: SnapGuide[] = [];

    const canvasCenterX = stageWidth / 2;
    const canvasCenterY = stageHeight / 2;

    // --- X Snapping Candidates ---
    let bestXDist = getSnapThreshold();
    // The gap an equal-gap candidate was measured on, once one wins. Undefined
    // until then, and undefined again for a snap taken by an edge instead.
    let takenXGap: number | undefined;
    let bestXGuide: XGuideCandidate | null = null;

    const addXCandidate = (candidateX: number, lineX: number, minY: number, maxY: number, rawMarkerYs: number[]) => {
        const dist = Math.abs(rawX - candidateX);
        if (dist < bestXDist) {
            bestXDist = dist;
            snappedX = candidateX;
            bestXGuide = {
                lineX,
                startY: minY,
                endY: maxY,
                rawMarkerYs
            };
        }
    };

    // 1. Canvas Center X
    if (isEndPoint) {
        addXCandidate(canvasCenterX, canvasCenterX, 0, stageHeight, [0, rawY - halfH, rawY, rawY + halfH, stageHeight]);
        addXCandidate(canvasCenterX + halfW, canvasCenterX, 0, stageHeight, [0, rawY - halfH, rawY + halfH, stageHeight]);
        addXCandidate(canvasCenterX - halfW, canvasCenterX, 0, stageHeight, [0, rawY - halfH, rawY + halfH, stageHeight]);
    } else {
        addXCandidate(canvasCenterX, canvasCenterX, 0, stageHeight, [0, rawY, stageHeight]);
    }

    // 2. Canvas Left Edge (x = 0)
    if (isEndPoint) {
        addXCandidate(halfW, 0, 0, stageHeight, [0, rawY - halfH, rawY + halfH, stageHeight]);
    } else {
        addXCandidate(0, 0, 0, stageHeight, [0, rawY, stageHeight]);
    }

    // 3. Canvas Right Edge (x = stageWidth)
    if (isEndPoint) {
        addXCandidate(stageWidth - halfW, stageWidth, 0, stageHeight, [0, rawY - halfH, rawY + halfH, stageHeight]);
    } else {
        addXCandidate(stageWidth, stageWidth, 0, stageHeight, [0, rawY, stageHeight]);
    }

    // 4. Reference Points (Start point, keypoints)
    referencePoints.forEach(pt => {
        const minY = Math.min(pt.y, rawY - (isEndPoint ? halfH : 0));
        const maxY = Math.max(pt.y, rawY + (isEndPoint ? halfH : 0));
        addXCandidate(pt.x, pt.x, minY, maxY, [pt.y, rawY]);
        if (isEndPoint) {
            addXCandidate(pt.x + halfW, pt.x, minY, maxY, [pt.y, rawY - halfH, rawY + halfH]);
            addXCandidate(pt.x - halfW, pt.x, minY, maxY, [pt.y, rawY - halfH, rawY + halfH]);
        }
    });

    // 5. Other Objects on Stage (Edge / Center alignments)
    otherBoxes.forEach(b => {
        const bHalfW = b.width / 2;
        const bHalfH = b.height / 2;
        const bMinY = b.y - bHalfH;
        const bMaxY = b.y + bHalfH;
        const minY = Math.min(bMinY, rawY - (isEndPoint ? halfH : 0));
        const maxY = Math.max(bMaxY, rawY + (isEndPoint ? halfH : 0));

        // Center to Center
        addXCandidate(b.x, b.x, minY, maxY, [b.y, rawY]);
        // Left / Right edges
        addXCandidate(b.x - bHalfW, b.x - bHalfW, minY, maxY, [b.y, rawY]);
        addXCandidate(b.x + bHalfW, b.x + bHalfW, minY, maxY, [b.y, rawY]);

        if (!isEndPoint) return;

        // Center to Left / Right
        addXCandidate(b.x + halfW, b.x, minY, maxY, [b.y, rawY - halfH, rawY + halfH]);
        addXCandidate(b.x - halfW, b.x, minY, maxY, [b.y, rawY - halfH, rawY + halfH]);

        addXCandidate(b.x - bHalfW + halfW, b.x - bHalfW, minY, maxY, [b.y, rawY - halfH, rawY + halfH]);
        addXCandidate(b.x + bHalfW - halfW, b.x + bHalfW, minY, maxY, [b.y, rawY - halfH, rawY + halfH]);
    });

    // 6. X Equal Gap Snapping Candidates
    if (isEndPoint && otherBoxes.length > 0) {
        const xGapCandidates = getXGapCandidates(rawY, halfW, halfH, otherBoxes);
        xGapCandidates.forEach(cand => {
            const dist = Math.abs(rawX - cand.candidateX);
            if (dist < bestXDist) {
                bestXDist = dist;
                snappedX = cand.candidateX;
                bestXGuide = null;
                // Kept, so the guide can be drawn around the arrangement this
                // candidate was measured on rather than around whichever gap
                // the finder happened to reach first.
                takenXGap = cand.gapSize;
            }
        });
    }

    // --- Y Snapping Candidates ---
    let bestYDist = getSnapThreshold();
    let takenYGap: number | undefined;
    let bestYGuide: YGuideCandidate | null = null;

    const addYCandidate = (candidateY: number, lineY: number, minX: number, maxX: number, rawMarkerXs: number[]) => {
        const dist = Math.abs(rawY - candidateY);
        if (dist < bestYDist) {
            bestYDist = dist;
            snappedY = candidateY;
            bestYGuide = {
                lineY,
                startX: minX,
                endX: maxX,
                rawMarkerXs
            };
        }
    };

    // 1. Canvas Center Y
    if (isEndPoint) {
        addYCandidate(canvasCenterY, canvasCenterY, 0, stageWidth, [0, snappedX - halfW, snappedX, snappedX + halfW, stageWidth]);
        addYCandidate(canvasCenterY + halfH, canvasCenterY, 0, stageWidth, [0, snappedX - halfW, snappedX + halfW, stageWidth]);
        addYCandidate(canvasCenterY - halfH, canvasCenterY, 0, stageWidth, [0, snappedX - halfW, snappedX + halfW, stageWidth]);
    } else {
        addYCandidate(canvasCenterY, canvasCenterY, 0, stageWidth, [0, snappedX, stageWidth]);
    }

    // 2. Canvas Top Edge (y = 0)
    if (isEndPoint) {
        addYCandidate(halfH, 0, 0, stageWidth, [0, snappedX - halfW, snappedX + halfW, stageWidth]);
    } else {
        addYCandidate(0, 0, 0, stageWidth, [0, snappedX, stageWidth]);
    }

    // 3. Canvas Bottom Edge (y = stageHeight)
    if (isEndPoint) {
        addYCandidate(stageHeight - halfH, stageHeight, 0, stageWidth, [0, snappedX - halfW, snappedX + halfW, stageWidth]);
    } else {
        addYCandidate(stageHeight, stageHeight, 0, stageWidth, [0, snappedX, stageWidth]);
    }

    // 4. Reference Points (Start point, keypoints)
    referencePoints.forEach(pt => {
        const minX = Math.min(pt.x, snappedX - (isEndPoint ? halfW : 0));
        const maxX = Math.max(pt.x, snappedX + (isEndPoint ? halfW : 0));
        addYCandidate(pt.y, pt.y, minX, maxX, [pt.x, snappedX]);
        if (isEndPoint) {
            addYCandidate(pt.y + halfH, pt.y, minX, maxX, [pt.x, snappedX - halfW, snappedX + halfW]);
            addYCandidate(pt.y - halfH, pt.y, minX, maxX, [pt.x, snappedX - halfW, snappedX + halfW]);
        }
    });

    // 5. Other Objects on Stage (Edge / Center alignments)
    otherBoxes.forEach(b => {
        const bHalfW = b.width / 2;
        const bHalfH = b.height / 2;
        const bMinX = b.x - bHalfW;
        const bMaxX = b.x + bHalfW;
        const minX = Math.min(bMinX, snappedX - (isEndPoint ? halfW : 0));
        const maxX = Math.max(bMaxX, snappedX + (isEndPoint ? halfW : 0));

        // Center to Center
        addYCandidate(b.y, b.y, minX, maxX, [b.x, snappedX]);
        // Top / Bottom edges
        addYCandidate(b.y - bHalfH, b.y - bHalfH, minX, maxX, [b.x, snappedX]);
        addYCandidate(b.y + bHalfH, b.y + bHalfH, minX, maxX, [b.x, snappedX]);

        if (!isEndPoint) return;

        // Center to Top / Bottom
        addYCandidate(b.y + halfH, b.y, minX, maxX, [b.x, snappedX - halfW, snappedX + halfW]);
        addYCandidate(b.y - halfH, b.y, minX, maxX, [b.x, snappedX - halfW, snappedX + halfW]);

        addYCandidate(b.y - bHalfH + halfH, b.y - bHalfH, minX, maxX, [b.x, snappedX - halfW, snappedX + halfW]);
        addYCandidate(b.y + bHalfH - halfH, b.y + bHalfH, minX, maxX, [b.x, snappedX - halfW, snappedX + halfW]);
    });

    // 6. Y Equal Gap Snapping Candidates
    if (isEndPoint && otherBoxes.length > 0) {
        const yGapCandidates = getYGapCandidates(snappedX, halfW, halfH, otherBoxes);
        yGapCandidates.forEach(cand => {
            const dist = Math.abs(rawY - cand.candidateY);
            if (dist < bestYDist) {
                bestYDist = dist;
                snappedY = cand.candidateY;
                bestYGuide = null;
                takenYGap = cand.gapSize;
            }
        });
    }

    // Finalize X guide with updated snappedY marker positions
    if (bestXGuide) {
        const xGuide = bestXGuide as XGuideCandidate;
        const finalMarkerYs = xGuide.rawMarkerYs.map((y: number) => {
            if (isEndPoint) {
                if (Math.abs(y - (rawY - halfH)) < 0.1) return snappedY - halfH;
                if (Math.abs(y - rawY) < 0.1) return snappedY;
                if (Math.abs(y - (rawY + halfH)) < 0.1) return snappedY + halfH;
            } else if (Math.abs(y - rawY) < 0.1) {
                return snappedY;
            }
            return y;
        });

        const minY_final = Math.min(...finalMarkerYs, xGuide.startY);
        const maxY_final = Math.max(...finalMarkerYs, xGuide.endY);

        guides.push({
            id: `v-${xGuide.lineX}`,
            points: [xGuide.lineX, minY_final, xGuide.lineX, maxY_final],
            markers: finalMarkerYs.map((y: number) => ({ x: xGuide.lineX, y }))
        });
    }

    // Finalize Y guide
    if (bestYGuide) {
        const yGuide = bestYGuide as YGuideCandidate;
        guides.push({
            id: `h-${yGuide.lineY}`,
            points: [yGuide.startX, yGuide.lineY, yGuide.endX, yGuide.lineY],
            markers: yGuide.rawMarkerXs.map((x: number) => ({ x, y: yGuide.lineY }))
        });
    }

    // Append Equal Gap / Distribution Guides for X and Y if present
    if (isEndPoint && otherBoxes.length > 0) {
        const xGapRects = findXGapRects(snappedX, snappedY, halfW, halfH, otherBoxes, takenXGap);
        if (xGapRects.length > 0) {
            guides.push({
                id: `gap-x-${Math.round(snappedX)}`,
                gapRects: xGapRects
            });
        }

        const yGapRects = findYGapRects(snappedX, snappedY, halfW, halfH, otherBoxes, takenYGap);
        if (yGapRects.length > 0) {
            guides.push({
                id: `gap-y-${Math.round(snappedY)}`,
                gapRects: yGapRects
            });
        }
    }

    return { snappedX, snappedY, guides };
}

export function SnapGuideOverlay({ guides: propGuides, stageScale = 1 }: { guides?: SnapGuide[], stageScale?: number }) {
    const storeGuides = useEditorStore(s => s.snapGuides);
    const guides = propGuides ?? storeGuides;
    if (!guides || guides.length === 0) return null;

    const strokeWidth = 1.5 / stageScale;
    const markerOffset = 4 / stageScale;

    return (
        <Group listening={false}>
            {guides.map((guide) => (
                <Group key={guide.id} listening={false}>
                    {guide.points && (
                        <Line
                            points={guide.points}
                            stroke="#ef4444"
                            strokeWidth={strokeWidth}
                            listening={false}
                        />
                    )}
                    {guide.markers?.map((m, idx) => (
                        <Group key={`marker-${guide.id}-${idx}-${m.x}-${m.y}`} listening={false}>
                            <Line
                                points={[m.x - markerOffset, m.y - markerOffset, m.x + markerOffset, m.y + markerOffset]}
                                stroke="#ef4444"
                                strokeWidth={strokeWidth}
                                listening={false}
                            />
                            <Line
                                points={[m.x - markerOffset, m.y + markerOffset, m.x + markerOffset, m.y - markerOffset]}
                                stroke="#ef4444"
                                strokeWidth={strokeWidth}
                                listening={false}
                            />
                        </Group>
                    ))}
                    {guide.gapRects?.map((rect, idx) => {
                        const isHorizontalGap = rect.axis === 'x';
                        const badgeX = isHorizontalGap 
                            ? rect.x + rect.width / 2 
                            : rect.x + rect.width;
                        const badgeY = isHorizontalGap 
                            ? rect.y + rect.height 
                            : rect.y + rect.height / 2;

                        const fontSize = Math.max(9, 11 / stageScale);
                        const textLen = rect.label.length;
                        const badgeWidth = Math.max(26 / stageScale, (textLen * 7 + 12) / stageScale);
                        const badgeHeight = 18 / stageScale;
                        const cornerRadius = badgeHeight / 2;

                        return (
                            <Group key={`gap-${guide.id}-${idx}-${rect.x}-${rect.y}`} listening={false}>
                                <Rect
                                    x={rect.x}
                                    y={rect.y}
                                    width={rect.width}
                                    height={rect.height}
                                    fill="rgba(244, 63, 94, 0.2)"
                                    stroke="rgba(244, 63, 94, 0.4)"
                                    strokeWidth={1 / stageScale}
                                    listening={false}
                                />
                                <Rect
                                    x={badgeX - badgeWidth / 2}
                                    y={badgeY - badgeHeight / 2}
                                    width={badgeWidth}
                                    height={badgeHeight}
                                    fill="#f43f5e"
                                    cornerRadius={cornerRadius}
                                    shadowColor="rgba(0, 0, 0, 0.2)"
                                    shadowBlur={4 / stageScale}
                                    shadowOffsetY={1 / stageScale}
                                    listening={false}
                                />
                                <Text
                                    x={badgeX - badgeWidth / 2}
                                    y={badgeY - badgeHeight / 2 + (badgeHeight - fontSize) / 2}
                                    width={badgeWidth}
                                    text={rect.label}
                                    fontSize={fontSize}
                                    fontStyle="bold"
                                    fontFamily="Inter, system-ui, -apple-system, sans-serif"
                                    fill="#ffffff"
                                    align="center"
                                    verticalAlign="middle"
                                    listening={false}
                                />
                            </Group>
                        );
                    })}
                </Group>
            ))}
        </Group>
    );
}

