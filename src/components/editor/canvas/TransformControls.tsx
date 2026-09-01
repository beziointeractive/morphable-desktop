/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useEffect, useRef, useMemo } from 'react';
import { Transformer } from 'react-konva';
import Konva from 'konva';
import { useEditorStore } from '@/stores/editorStore';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { getActiveScene } from '@/stores/runtimeStore';
import { sceneDimensions } from '@/lib/scene/sceneDimensions';
import { useProjectStore } from '@/stores/projectStore';
import { useHistoryStore } from '@/stores/historyStore';
import { MoveObjectsCommand } from '@/engine/commands/MoveObjectsCommand';
import { describeTransform, stretchKind, transformStartSnapshot } from '@/lib/interaction/describeTransform';
import { applyPathStretch, IDENTITY_STRETCH, pathStretch } from '@/lib/animation/pathStretch';
import { UpdateMultiplePropertiesCommand } from '@/engine/commands/UpdatePropertyCommand';
import { BatchCommand, type Command } from '@/engine/Command';
import { useTimelineStore } from '@/stores/timelineStore';
import { snapEdge, getSnapBoxes, SnapGuide, type SnapBox } from '@/lib/interaction/snapping';
import { SCENE_CONTENT_NAME } from '@/lib/core/constants';
import {
    IDENTITY_MATRIX,
    isIdentityMatrix,
    isWholeTurn,
    TRANSFORM_EPSILON,
    type Matrix2D,
} from '@/lib/spatial/groupTransform';
import { remeasureText } from '@/lib/interaction/konvaHelpers';
import { WARP_ATTR } from '@/lib/spatial/perspectiveRender';
import { onFontLoaded } from '@/lib/text/fontLoader';
import type { ObjectProps } from '@/engine/Types';
import { useEscapeClaim } from '@/hooks/useEscapeClaim';

interface TransformControlsProps {
    /** Konva.Node, not Shape: a selected group is a container. */
    selectedShapes: Konva.Node[];
    onTransform: (shape: Konva.Node) => void;
}

/** Smallest box the transformer will produce, matching `boundBoxFunc` below. */
const MIN_TRANSFORM_SIZE = 5;

interface Rect {
    x: number;
    y: number;
    width: number;
    height: number;
}

/**
 * Whether a node's own coordinates are scene coordinates.
 *
 * True at the top level and inside groups that have not been transformed —
 * which is every group until someone moves one — and false once an ancestor
 * carries a rotation, scale or offset of its own.
 */
function isSceneAligned(node: Konva.Node): boolean {
    for (let parent = node.getParent(); parent; parent = parent.getParent()) {
        if (parent instanceof Konva.Layer || parent instanceof Konva.Stage) return true;
        // A tilted group maps its contents projectively, and nothing below can
        // express that as a matrix. Snapping an edge onto a guide would place it
        // where the group is about to move it, so the answer is no rather than
        // an affine that describes the flat group instead of the drawn one.
        if (parent.getAttr(WARP_ATTR)) return false;
        const m = parent.getTransform().getMatrix();
        if (m.length !== IDENTITY_MATRIX.length) return false;
        if (!isIdentityMatrix(m as unknown as Matrix2D)) return false;
    }
    return true;
}

/** A dimension under a recovered resize, left alone if the object had none. */
function scaleAuthored(value: number | undefined, factor: number): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) ? value * factor : value;
}

/** A snap that would land, expressed as a scale factor about the fixed edge. */
interface EdgeSnap {
    factor: number;
    guide: SnapGuide;
    /** How far the dragged edge has to move, for choosing between two axes. */
    distance: number;
}

/**
 * Works out what snapping one edge would do, without doing it.
 *
 * Kept separate from the application so a proportional resize can look at both
 * axes before committing to either.
 */
function resolveEdgeSnap(
    axis: 'x' | 'y',
    bounds: Rect,
    towardsEnd: boolean,
    stageWidth: number,
    stageHeight: number,
    otherBoxes: SnapBox[],
): EdgeSnap | null {
    const start = axis === 'x' ? bounds.x : bounds.y;
    const length = axis === 'x' ? bounds.width : bounds.height;
    const crossStart = axis === 'x' ? bounds.y : bounds.x;
    const crossEnd = crossStart + (axis === 'x' ? bounds.height : bounds.width);

    // Only the edge under the cursor moves; the opposite one is pinned by the
    // resize itself and must stay exactly where it is.
    const draggedEdge = towardsEnd ? start + length : start;
    const fixedEdge = towardsEnd ? start : start + length;

    const { value, guide } = snapEdge(axis, draggedEdge, crossStart, crossEnd, stageWidth, stageHeight, otherBoxes);
    if (!guide) return null;

    const newLength = Math.abs(value - fixedEdge);
    if (newLength < MIN_TRANSFORM_SIZE || length === 0) return null;

    return { factor: newLength / length, guide, distance: Math.abs(value - draggedEdge) };
}

/**
 * The shape's drawn bounds in canvas coordinates.
 *
 * Node types disagree about where their origin sits — boxes, text and media are
 * centre-origin via `offset`, path shapes keep a (0, 0) origin — so the bounds have to
 * come from Konva rather than from `x`/`width` directly.
 */
function getCanvasRect(shape: Konva.Node): Rect {
    // Relative to the scene, not to the layer. The two differ by wherever the
    // scene has been placed on the workspace, and everything these bounds are
    // matched against — the guides, the snap boxes, the canvas edges — is in
    // scene coordinates. Measuring in layer space put every edge out by the
    // scene's own position the moment it was moved off the origin.
    const sceneContent = shape.findAncestor(`.${SCENE_CONTENT_NAME}`, true);
    return shape.getClientRect({
        skipStroke: true,
        skipShadow: true,
        relativeTo: (sceneContent as Konva.Container | undefined) ?? shape.getLayer() ?? undefined,
    });
}

function unionRects(rects: Rect[]): Rect {
    const minX = Math.min(...rects.map(r => r.x));
    const minY = Math.min(...rects.map(r => r.y));
    const maxX = Math.max(...rects.map(r => r.x + r.width));
    const maxY = Math.max(...rects.map(r => r.y + r.height));
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/**
 * Scales every node by `factor` about the `fixed` line on one axis.
 *
 * Adjusting scale and position — rather than width/height and offset — keeps this
 * correct for every node type: baking the new size into concrete props is left to
 * `EditorSyncManager`, which knows how each type stores its dimensions.
 */
function scaleNodesAbout(shapes: Konva.Node[], axis: 'x' | 'y', factor: number, fixed: number) {
    if (!Number.isFinite(factor) || factor <= 0 || factor === 1) return;

    shapes.forEach(shape => {
        if (axis === 'x') {
            shape.scaleX(shape.scaleX() * factor);
            shape.x(fixed + (shape.x() - fixed) * factor);
        } else {
            shape.scaleY(shape.scaleY() * factor);
            shape.y(fixed + (shape.y() - fixed) * factor);
        }
    });
}

export function TransformControls({ selectedShapes, onTransform }: TransformControlsProps) {
    const transformerRef = useRef<Konva.Transformer>(null);
    const initialPropsRef = useRef<Record<string, Partial<ObjectProps>>>({});
    // Konva fires `transform` on the transformer once per attached node, so a
    // multi-selection would otherwise run the snap + sync pass N times per pointer
    // move and compound its own scaling. The source event identifies one pass.
    const lastTransformEvtRef = useRef<unknown>(null);
    /** Set by Escape; makes the rest of the transform a no-op and skips the commit. */
    const cancelTransformRef = useRef(false);
    const setIsTransforming = useEditorStore(s => s.setIsTransforming);
    const objects = useRuntimeStore(s => s.objects);
    const runtime = useRuntimeStore(s => s.runtime);

    // Filter out audio objects as they are non-visual and should not have transform controls
    const nonAudioSelectedShapes = useMemo(() => {
        return selectedShapes.filter(shape => {
            const obj = objects.find(o => o.id === shape.id());
            return obj?.type !== 'audio';
        });
    }, [selectedShapes, objects]);

    const shapeIdsKey = nonAudioSelectedShapes.map(s => s.id()).join(',');

    useEffect(() => {
        const transformer = transformerRef.current;
        if (!transformer) return;

        // Re-attaching costs a full text re-measure per shape — Konva redoes
        // line breaking and measureText — plus a detach and re-attach of every
        // node and a redraw. None of that is wanted when the selection has not
        // actually changed, and it was running on every frame of a colour drag:
        // nonAudioSelectedShapes is rebuilt from the object list, which is
        // handed out fresh on every property write. Comparing what the
        // transformer already holds is the reliable test, since the same ids
        // can resolve to new nodes after a remount.
        const attached = transformer.nodes();
        const unchanged = attached.length === nonAudioSelectedShapes.length
            && attached.every((node, i) => node === nonAudioSelectedShapes[i]);
        if (unchanged) return;

        nonAudioSelectedShapes.forEach(remeasureText);
        transformer.nodes(nonAudioSelectedShapes);
        transformer.forceUpdate();
        transformer.getLayer()?.batchDraw();
    }, [shapeIdsKey, nonAudioSelectedShapes]);

    const shapesRef = useRef(nonAudioSelectedShapes);
    useEffect(() => {
        shapesRef.current = nonAudioSelectedShapes;
    }, [nonAudioSelectedShapes]);

    // Keep transformer handles smoothly aligned with animated shapes without tearing down nodes
    useEffect(() => {
        if (!runtime) return;

        const unsubUpdated = runtime.onObjectUpdated((data) => {
            const isSelected = shapesRef.current.some(s => s.id() === data.id);
            if (isSelected && transformerRef.current) {
                const { playing, isScrubbing } = useTimelineStore.getState();
                if (!playing && !isScrubbing) {
                    shapesRef.current.forEach(remeasureText);
                    transformerRef.current.forceUpdate();
                    transformerRef.current.getLayer()?.batchDraw();
                }
            }
        });

        return () => {
            unsubUpdated?.();
        };
    }, [runtime]);

    /**
     * Escape abandons a transform in progress and restores what it was changing.
     *
     * The props captured at the start are the authority: the nodes have been
     * rewritten many times over by now, so they are put back by replaying that
     * snapshot through the runtime rather than by reversing anything.
     */
    useEscapeClaim('gesture', () => {
        const transformer = transformerRef.current;
        if (!transformer || !useEditorStore.getState().isTransforming) return false;

        cancelTransformRef.current = true;
        transformer.stopTransform();

        const runtime = useRuntimeStore.getState().runtime;
        Object.entries(initialPropsRef.current).forEach(([id, startProps]) => {
            const obj = runtime?.getObject(id);
            // As a frame, not as an edit. Without the flag this writes
            // the snapshot into `baseProps` and rewrites the earliest
            // animation's `initialProps` with it — so abandoning a transform
            // of an animated object committed the frame that happened to be
            // on screen when the gesture began. Cancelling is the one
            // gesture that must leave the document untouched.
            if (obj) runtime?.update(obj, startProps, true);
        });
        useRuntimeStore.getState().refreshObjects();

        useEditorStore.getState().clearSnapGuides();
        setIsTransforming(false);
        transformer.forceUpdate();
        transformer.getLayer()?.batchDraw();
        return true;
    });

    /**
     * Re-measures the selection when a web font arrives, and re-fits the
     * handles to what it measures.
     *
     * Walks into containers, which `remeasureText` deliberately does not: a
     * group's bounds come from its children, so a text node inside one that is
     * still holding fallback metrics leaves the handles fitted to the wrong
     * box. Selecting the text on its own was fine and selecting the group
     * around it was not, which is the asymmetry this subscription exists for.
     *
     * Safe to recurse here and not in `remeasureText` itself: a face loads once
     * and this runs once for it, where the other callers run per frame.
     */
    useEffect(() => onFontLoaded(() => {
        if (!transformerRef.current) return;

        const remeasureTree = (node: Konva.Node): void => {
            remeasureText(node);
            if (node instanceof Konva.Container) node.getChildren().forEach(remeasureTree);
        };

        shapesRef.current.forEach(remeasureTree);
        transformerRef.current.forceUpdate();
        transformerRef.current.getLayer()?.batchDraw();
    }), []);

    if (nonAudioSelectedShapes.length === 0) {
        return null;
    }

    return (
        <Transformer
            ref={transformerRef}
            boundBoxFunc={(oldBox, newBox) => {
                if (newBox.width < MIN_TRANSFORM_SIZE || newBox.height < MIN_TRANSFORM_SIZE) {
                    return oldBox;
                }
                return newBox;
            }}
            anchorDragBoundFunc={(_oldAbsPos, newAbsPos) => {
                const transformer = transformerRef.current;
                const anchor = transformer?.getActiveAnchor();
                if (!transformer || !anchor || anchor === 'rotater') return newAbsPos;

                // Konva reads a box that has been dragged inside out as a flip and hands
                // the drag to the opposite anchor, so pulling one edge past the other
                // silently switches which edge is being resized. Keeping the anchor on
                // its own side of the box means that never happens.
                //
                // Anchor coordinates live in the transformer's own space, where the box
                // always spans (0,0)…(width,height) whatever its rotation.
                const toLocal = transformer.getTransform().copy().invert();
                const local = toLocal.point(newAbsPos);
                const width = transformer.width();
                const height = transformer.height();

                if (anchor.includes('left')) local.x = Math.min(local.x, width - MIN_TRANSFORM_SIZE);
                if (anchor.includes('right')) local.x = Math.max(local.x, MIN_TRANSFORM_SIZE);
                if (anchor.includes('top')) local.y = Math.min(local.y, height - MIN_TRANSFORM_SIZE);
                if (anchor.includes('bottom')) local.y = Math.max(local.y, MIN_TRANSFORM_SIZE);

                return transformer.getTransform().point(local);
            }}
            onTransformStart={() => {
                setIsTransforming(true);
                cancelTransformRef.current = false;
                lastTransformEvtRef.current = null;
                initialPropsRef.current = {};
                nonAudioSelectedShapes.forEach(shape => {
                    const obj = useRuntimeStore.getState().objects.find(o => o.id === shape.id());
                    if (obj) {
                        // The evaluated frame at both ends of the gesture,
                        // deliberately. `describeTransform` subtracts the two,
                        // so whatever an animation was contributing cancels and
                        // only the user's own change reaches the document. A
                        // shape's outline is the exception — it has no factor to
                        // subtract — and `onTransformEnd` recovers one rather
                        // than committing the frame it read.
                        //
                        // Snapshotted rather than copied: the restore below is a
                        // patch, and a resize resolves properties the object
                        // never carried, which a patch cannot take back.
                        initialPropsRef.current[shape.id()] = transformStartSnapshot(obj.props);
                    }
                });
            }}
            onTransform={(e) => {
                if (cancelTransformRef.current) return;
                if (lastTransformEvtRef.current === e.evt) return;
                lastTransformEvtRef.current = e.evt;

                const shapes = shapesRef.current;
                const showSnap = useProjectStore.getState().projectSettings.showSnapGuides;
                const setSnapGuides = useEditorStore.getState().setSnapGuides;

                const activeAnchor = transformerRef.current?.getActiveAnchor();

                const isLeftHandle = activeAnchor === 'top-left' || activeAnchor === 'middle-left' || activeAnchor === 'bottom-left';
                const isRightHandle = activeAnchor === 'top-right' || activeAnchor === 'middle-right' || activeAnchor === 'bottom-right';
                const isTopHandle = activeAnchor === 'top-left' || activeAnchor === 'top-center' || activeAnchor === 'top-right';
                const isBottomHandle = activeAnchor === 'bottom-left' || activeAnchor === 'bottom-center' || activeAnchor === 'bottom-right';

                // Guides are axis-aligned. A rotated or skewed node resizes along its
                // own axes, so pushing its bounding box onto a guide would shear it.
                const isAxisAligned = shapes.every(s =>
                    isWholeTurn(s.rotation())
                    && Math.abs(s.skewX()) <= TRANSFORM_EPSILON
                    && Math.abs(s.skewY()) <= TRANSFORM_EPSILON
                );

                // The edge being snapped to is a scene coordinate, but the
                // correction below writes each node's position in its own
                // parent's frame. Those only agree while every node hangs off an
                // untransformed ancestor chain; inside a rotated group the two
                // differ and pushing an edge onto a guide would shear the art.
                const sharesSceneFrame = shapes.every(s => isSceneAligned(s));

                // Konva keeps a corner resize proportional while Shift is held,
                // and permanently when keepRatio is set. Middle anchors resize
                // one axis whatever the modifier, so they are never proportional.
                const isCorner = (isLeftHandle || isRightHandle) && (isTopHandle || isBottomHandle);
                const isProportional = isCorner
                    && ((e.evt as MouseEvent).shiftKey || transformerRef.current?.keepRatio() === true);

                const canSnap = showSnap && isAxisAligned && sharesSceneFrame
                    && (isLeftHandle || isRightHandle || isTopHandle || isBottomHandle);

                if (!canSnap) {
                    setSnapGuides([]);
                    shapes.forEach(shape => onTransform(shape));
                    return;
                }

                const { width: stageWidth, height: stageHeight } = sceneDimensions(getActiveScene());

                // Bounds are read once up front: syncing to the runtime rewrites each
                // node's size and resets its scale, which would invalidate them.
                const bounds = unionRects(shapes.map(getCanvasRect));
                const otherBoxes = getSnapBoxes(shapes.map(s => s.id()));
                const guides: SnapGuide[] = [];

                const horizontal = (isLeftHandle || isRightHandle)
                    ? resolveEdgeSnap('x', bounds, isRightHandle, stageWidth, stageHeight, otherBoxes)
                    : null;
                const vertical = (isTopHandle || isBottomHandle)
                    ? resolveEdgeSnap('y', bounds, isBottomHandle, stageWidth, stageHeight, otherBoxes)
                    : null;

                const fixedX = isRightHandle ? bounds.x : bounds.x + bounds.width;
                const fixedY = isBottomHandle ? bounds.y : bounds.y + bounds.height;

                if (isProportional) {
                    // Snapping each axis to its own guide would pull the two
                    // apart, which is the one thing holding Shift asks not to
                    // happen. The nearer guide wins and its factor drives both
                    // axes, so the shape lands on a guide and keeps its ratio.
                    const nearest = [horizontal, vertical]
                        .filter((snap): snap is EdgeSnap => snap !== null)
                        .sort((a, b) => a.distance - b.distance)[0];

                    if (nearest) {
                        scaleNodesAbout(shapes, 'x', nearest.factor, fixedX);
                        scaleNodesAbout(shapes, 'y', nearest.factor, fixedY);
                        guides.push(nearest.guide);
                    }
                } else {
                    if (horizontal) {
                        scaleNodesAbout(shapes, 'x', horizontal.factor, fixedX);
                        guides.push(horizontal.guide);
                    }
                    if (vertical) {
                        scaleNodesAbout(shapes, 'y', vertical.factor, fixedY);
                        guides.push(vertical.guide);
                    }
                }

                setSnapGuides(guides);
                shapes.forEach(shape => onTransform(shape));
            }}
            onTransformEnd={() => {
                useEditorStore.getState().clearSnapGuides();
                setIsTransforming(false);

                // Escape already restored the starting props; recording the
                // transform now would undo that restore.
                if (cancelTransformRef.current) {
                    cancelTransformRef.current = false;
                    return;
                }

                nonAudioSelectedShapes.forEach(shape => {
                    onTransform(shape);
                });

                // What the gesture changed, rather than where it left the node.
                //
                // Both readings are of the frame on screen, so their difference
                // is the user's intent with the animation's contribution
                // cancelled out — which is the only part that belongs in the
                // document. Handing over a destination instead would write that
                // frame into the project, and the object would spring away the
                // moment the next one was evaluated.
                const transforms: { objectId: string; ops: ReturnType<typeof describeTransform> }[] = [];
                /** Shapes resize by moving their outline, which is committed as itself. */
                const geometry: { objectId: string; prevProps: Partial<ObjectProps>; newProps: Partial<ObjectProps> }[] = [];

                nonAudioSelectedShapes.forEach(shape => {
                    const id = shape.id();
                    const obj = useRuntimeStore.getState().objects.find(o => o.id === id);
                    const before = initialPropsRef.current[id];
                    if (!obj || !before) return;

                    const ops = describeTransform(before, obj.props, { stretch: stretchKind(obj.type) });
                    if (ops.length > 0) transforms.push({ objectId: id, ops });

                    if (obj.type === 'shape' && obj.props.paths !== before.paths) {
                        // A shape resizes by having its outline rewritten, so
                        // `describeTransform` has no size op to give — the new
                        // outline is the edit.
                        //
                        // Which is fine while the outline on screen is the
                        // outline in the document. It is not whenever anything
                        // is driving the shape: a morph animates the outline
                        // directly, and a plain `scale` animation reaches
                        // `syncToRuntime` with a node scale that gets baked into
                        // the points. Both ends of the gesture are then frames
                        // of that animation, and committing the second one as a
                        // destination writes a frame of animation in as the
                        // shape's authored form — after which the animation is
                        // applied to it again, so the shape springs to the
                        // square of the factor.
                        //
                        // A resize is a scale about a fixed edge, so the factor
                        // is recoverable from the two outlines and can be
                        // replayed onto the authored one instead, leaving the
                        // animation's contribution where it belongs. A gesture
                        // that was not a resize recovers the identity and so
                        // commits the authored outline unchanged.
                        const authored = obj.baseProps;
                        const animated = !!authored && authored.paths !== before.paths;

                        const stretch = animated
                            ? pathStretch(before.paths, obj.props.paths)
                            : IDENTITY_STRETCH;
                        const committedPaths = animated
                            ? applyPathStretch(authored.paths, stretch)
                            : obj.props.paths;

                        const keys = ['paths', 'pathPoints', 'width', 'height'] as const;
                        const prevProps: Partial<ObjectProps> = {};
                        const newProps: Partial<ObjectProps> = {};
                        for (const key of keys) {
                            (prevProps as Record<string, unknown>)[key] =
                                animated ? authored?.[key] : before[key];
                            (newProps as Record<string, unknown>)[key] = obj.props[key];
                        }
                        if (animated) {
                            newProps.paths = committedPaths;
                            newProps.pathPoints = committedPaths?.[0]?.pathPoints;
                            newProps.width = scaleAuthored(authored?.width, stretch.scaleX);
                            newProps.height = scaleAuthored(authored?.height, stretch.scaleY);
                        }
                        geometry.push({ objectId: id, prevProps, newProps });
                    }
                });

                // One finished transform, one undo step — see EditorObject's drag commit.
                const parts: Command[] = [];
                if (transforms.length > 0) parts.push(new MoveObjectsCommand(transforms, 'Transform'));
                if (geometry.length > 0) parts.push(new UpdateMultiplePropertiesCommand(geometry, { coalesce: false }));

                if (parts.length === 1) {
                    useHistoryStore.getState().executeCommand(parts[0]);
                } else if (parts.length > 1) {
                    useHistoryStore.getState().executeCommand(new BatchCommand('Transform', parts));
                }
            }}
            borderStroke="#3b82f6"
            borderStrokeWidth={2}
            anchorStroke="#ffffff"
            anchorFill="#3b82f6"
            anchorSize={6}
            enabledAnchors={[
                'top-left',
                'top-center',
                'top-right',
                'middle-right',
                'middle-left',
                'bottom-left',
                'bottom-center',
                'bottom-right',
            ]}
            rotationSnaps={[0, 45, 90, 135, 180, 225, 270, 315]}
            // A 30° tolerance around each quarter turn left only a 30° window
            // in every 90° where a free angle could be set at all, so most of
            // the dial simply refused to be dragged to. 5° is enough to catch
            // the cardinal angles without taking the rest of the circle away.
            rotationSnapTolerance={5}
            rotateEnabled={true}
            keepRatio={false}
        />
    );
}
