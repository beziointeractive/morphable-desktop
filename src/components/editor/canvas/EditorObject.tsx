/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { memo, useEffect, useMemo, useRef, useState, useCallback, type RefCallback } from 'react';
import { getDescendantIds, isLockedInTree } from '@/lib/scene/objectHierarchy';
import { Rect, Ellipse, Image, Text, Path } from 'react-konva';
import { AnimationType } from '@/engine/Types';
import type { ObjectProps, SceneObject } from '@/engine/Types';
import { getShapePaths, multiPointsToSVGPath, getCombinedShapeBounds } from '@/lib/shape/shape';
import { useEditorStore } from '@/stores/editorStore';
import { useTimelineStore } from '@/stores/timelineStore';
import { useHistoryStore } from '@/stores/historyStore';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { getActiveScene } from '@/stores/runtimeStore';
import { sceneDimensions } from '@/lib/scene/sceneDimensions';
import { MoveObjectsCommand, moveOps } from '@/engine/commands/MoveObjectsCommand';
import Konva from 'konva';
import useImage from 'use-image';
import { useProjectStore } from '@/stores/projectStore';
import { getSnapResults, getSnapBoxes, getSceneSnapBounds, snapBoundsThrough } from '@/lib/interaction/snapping';
import { pointerPositionOf, snapDraggedBox, snapToGrid, type NodeWrite } from '@/lib/interaction/dragSnap';
import { getObjectExtentFromProps, getObjectSizeFromProps } from '@/lib/spatial/objectSize';
import { liveObjectSpace, liveParentWorldMatrix, placeDraggedMember } from '@/lib/spatial/objectSpace';
import { getFillProps, type ShapeFillBounds } from '@/lib/core/colorHelper';
import { renderedText } from '@/lib/text/textCase';
import { getActiveBackdropBlur, getActiveBlur, getRgbaColor } from '@/lib/core/blurHelper';
import { DEFAULT_SVG_SIZE, rasterizeSvg, type SvgPaintOverrides } from '@/lib/svg/svgHelper';
import { createMissingAssetPlaceholder, reportMissingAsset, clearMissingAssetReport } from '@/lib/media/missingAsset';
import AudioIcon from '@/assets/volume-white.png';
import AudioMissingIcon from '@/assets/volume-white-missing.png';
import { timelineToSourceTime, isMediaActive } from '@/lib/timeline/mediaTiming';
import { registerVideo } from '@/lib/media/videoRegistry';
import { getNativeContext, callBaseSceneFunc, isEchoedDrag, isHitContext, remeasureText, toCompositeOperation } from '@/lib/interaction/konvaHelpers';
import { loadTextFont, onFontLoaded } from '@/lib/text/fontLoader';
import { traceRoundedRect, withBlur, getContextScale, applyBestImageScaling, BLUR_CSS_FACTOR } from '@/lib/shape/canvasPath';
import { isVisibleInMode } from '@/lib/scene/visibility';
import { sameSceneObject } from '@/lib/scene/sceneMemo';
import { getActiveGroupId, isNodeDraggable, resolveDragSelection } from '@/lib/interaction/groupSelection';
import { getEllipseRadii, traceEllipse } from '@/lib/shape/ellipse';
import { useEscapeClaim } from '@/hooks/useEscapeClaim';
import {
    MOTION_SMEAR_ATTR,
    withMotionStreak,
    type DrawPass,
    type ObjectDrawFunc,
} from '@/lib/animation/motionBlurRender';
import { PERSPECTIVE_ATTR, ROTATE_X_ATTR, ROTATE_Y_ATTR, TILT_ANCHOR_ATTR, withPerspective } from '@/lib/spatial/perspectiveRender';
import { tiltAnchorOffset } from '@/lib/spatial/anchorPoint';
import { DEFAULT_PERSPECTIVE } from '@/lib/spatial/perspective3d';

/** Coalescing window for SVG re-rasterization while a slider is being dragged. */
const RASTER_DEBOUNCE_MS = 100;

/**
 * The dragged set, plus everything inside it.
 *
 * A snap target has to be something the gesture is not moving. Excluding only
 * the selected ids left a selected *group*'s own members in the target list —
 * and their node positions do not change during the drag, because the group's
 * transform is what carries them — so the selection snapped to its own contents
 * frozen where they stood before the gesture, and would not pass through them.
 */
function withDescendants(objects: readonly SceneObject[], ids: readonly string[]): string[] {
    return ids.flatMap(id => [id, ...getDescendantIds(objects, id)]);
}

interface EditorObjectProps {
    sceneObject: SceneObject;
    /**
     * The `props` reference this element was built from. Passed rather than
     * read off `sceneObject`, for the reason {@link sameSceneObject} gives.
     */
    objectProps: ObjectProps;
    onSelect: (id: string, multi: boolean) => void;
    onTransform: (shape: Konva.Shape) => void;
    onDragEnd: (shape: Konva.Shape) => void;
    registerShape: (id: string, shape: Konva.Shape) => void;
    onContextMenu?: (e: Konva.KonvaEventObject<PointerEvent>, id: string) => void;
    /** Whether this node can be dragged. Passed from SceneArtwork in O(1) to avoid leaf store subscriptions. */
    draggable?: boolean;
}

/**
 * Props spread onto every Konva element this file renders. ShapeConfig is the
 * config type all react-konva shapes accept; the ref must be a callback typed
 * to the Shape base class so each concrete element (Rect, Path, Image…) takes it.
 */
type CommonKonvaProps = Konva.ShapeConfig & {
    ref?: RefCallback<Konva.Shape>;
    onContextMenu?: (e: Konva.KonvaEventObject<PointerEvent>) => void;
};

/**
 * Region the backdrop blur is confined to: either a callback that traces the
 * current path on the active context, or a ready-made `Path2D` (used for SVG
 * path data, which cannot be appended to the current path).
 */
type BackdropClipRegion = (() => void) | Path2D;

function renderBackdropBlur(
    ctx: Konva.Context,
    shape: Konva.Shape,
    backdropBlurVal: number,
    clipRegion: BackdropClipRegion
) {
    if (backdropBlurVal <= 0) return;
    try {
        const layer = shape.getLayer();
        if (!layer) return;
        const canvasEl = layer.getCanvas()._canvas;
        const rawCtx = getNativeContext(ctx);
        const matrix = rawCtx.getTransform();
        const selfRect = shape.getSelfRect();
        const corners = [
            { x: selfRect.x, y: selfRect.y },
            { x: selfRect.x + selfRect.width, y: selfRect.y },
            { x: selfRect.x + selfRect.width, y: selfRect.y + selfRect.height },
            { x: selfRect.x, y: selfRect.y + selfRect.height },
        ];

        let minPx = Infinity, maxPx = -Infinity, minPy = Infinity, maxPy = -Infinity;
        for (const pt of corners) {
            const px = matrix.a * pt.x + matrix.c * pt.y + matrix.e;
            const py = matrix.b * pt.x + matrix.d * pt.y + matrix.f;
            if (px < minPx) minPx = px;
            if (px > maxPx) maxPx = px;
            if (py < minPy) minPy = py;
            if (py > maxPy) maxPy = py;
        }

        const margin = Math.ceil(backdropBlurVal * 2.5);
        const cropX = Math.max(0, Math.floor(minPx - margin));
        const cropY = Math.max(0, Math.floor(minPy - margin));
        const cropW = Math.min(canvasEl.width - cropX, Math.ceil(maxPx + margin) - cropX);
        const cropH = Math.min(canvasEl.height - cropY, Math.ceil(maxPy + margin) - cropY);

        if (cropW <= 0 || cropH <= 0) return;

        rawCtx.save();
        if (clipRegion instanceof Path2D) {
            rawCtx.clip(clipRegion);
        } else {
            clipRegion();
            rawCtx.clip();
        }

        const cropCanvas = document.createElement('canvas');
        cropCanvas.width = cropW;
        cropCanvas.height = cropH;
        const cropCtx = cropCanvas.getContext('2d');
        if (cropCtx) {
            cropCtx.drawImage(canvasEl, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);

            rawCtx.filter = `blur(${backdropBlurVal * BLUR_CSS_FACTOR}px)`;
            rawCtx.setTransform(1, 0, 0, 1, 0, 0);
            rawCtx.drawImage(cropCanvas, cropX, cropY);
        }
        rawCtx.restore();
        rawCtx.filter = 'none';
    } catch (e) {
        console.warn('Backdrop blur render error:', e);
    }
}

/**
 * The backdrop blur a draw pass should apply.
 *
 * Zero on a motion-blur copy. Sampling and re-blurring everything behind the
 * object costs the same again for every copy in the streak, and the result
 * would be a smear of the background rather than of the object.
 */
function passBackdropBlur(
    ctx: Konva.Context,
    shape: Konva.Shape,
    props: ObjectProps,
    pass: DrawPass,
): number {
    if (pass === 'ghost') return 0;
    // Nothing on the hit pass. `renderBackdropBlur` samples the *scene* canvas
    // and blits it into whatever context it is given — on the hit canvas that
    // fills the shape's silhouette with opaque scene colours, and the colorKey
    // fill that follows composites over them instead of replacing them. The
    // colour Konva reads back is then a blend that matches no shape, so the
    // object cannot be clicked.
    if (isHitContext(ctx)) return 0;
    return shape.getAttr('_backdropBlur') ?? getActiveBackdropBlur(props);
}

/**
 * The object's own blur for this draw — and none of it on the hit pass.
 *
 * `withBlur` sets `ctx.filter`, which knows nothing about which canvas it is
 * on. Konva replays the same scene function onto the hit canvas, so the
 * colorKey fill was drawn through the blur: feathered below full alpha and
 * spread into its neighbours. Hit colours are matched exactly, so a softened
 * colorKey is not a smaller hit region — it is no hit region at all, and an
 * object with blur enabled drew correctly and could not be selected.
 */
function passObjectBlur(ctx: Konva.Context, shape: Konva.Shape, props: ObjectProps): number {
    if (isHitContext(ctx)) return 0;
    return shape.getAttr('_blur') ?? getActiveBlur(props);
}

/** Upper bound on either side of an offscreen shadow buffer, in device pixels. */
const MAX_SHADOW_BUFFER_PX = 4096;

/** Buffer scale for one axis: device resolution, capped so deep zoom cannot blow up memory. */
function clampBufferScale(scale: number, size: number): number {
    if (size <= 0) return 1;
    return Math.min(scale, MAX_SHADOW_BUFFER_PX / size);
}

/**
 * What every drawing type hands Konva: its own drawing, smeared if the frame
 * calls for it, and tilted if the node is in 3D.
 *
 * The perspective goes outside the streak so a moving object tilts as one
 * picture. Inside, each fading copy would be warped on its own and the trail
 * would fan out instead of following the object.
 */
function objectSceneFunc(draw: ObjectDrawFunc): (ctx: Konva.Context, shape: Konva.Shape) => void {
    return withPerspective(withMotionStreak(draw));
}

/**
 * Scene function shared by bitmap-backed objects (image, svg, video). Draws
 * the node's image clipped to a rounded rect, honouring corner radius, blur,
 * backdrop blur and alpha-accurate shadow.
 */
function createBitmapSceneFunc(props: ObjectProps): ObjectDrawFunc {
    return (ctx, shape, pass) => {
        const width = shape.width();
        const height = shape.height();
        const cornerRadius = shape.getAttr('_cornerRadius') ?? props.cornerRadius ?? 0;
        const blur = passObjectBlur(ctx, shape, props);
        const backdropBlur = passBackdropBlur(ctx, shape, props, pass);
        const rawCtx = getNativeContext(ctx);

        const createPath = () => {
            ctx.beginPath();
            traceRoundedRect(rawCtx, 0, 0, width, height, cornerRadius);
            ctx.closePath();
        };

        if (backdropBlur > 0) {
            renderBackdropBlur(ctx, shape, backdropBlur, createPath);
        }

        // These types draw their own shadow rather than letting Konva cast it,
        // so the streak's own suppression cannot reach it — a copy has to be
        // told, or the trail stacks one shadow per tap into a smudge.
        const hasShadow = (props.shadow || false) && pass === 'head';
        const img = (shape as Konva.Image).image();

        applyBestImageScaling(rawCtx);

        if (hasShadow && img) {
            // Render clipped content to offscreen canvas, then draw
            // to main canvas with shadow. This ensures:
            // 1. Shadow follows actual image alpha (transparent PNGs)
            // 2. Shadow renders outside the shape (not clipped away)
            //
            // The buffer is sized in device pixels: at the object's own units it
            // would resample the source twice, once into a buffer of the wrong
            // resolution and again onto the zoomed canvas.
            const scale = getContextScale(rawCtx);
            const bufferScaleX = clampBufferScale(scale.x, width);
            const bufferScaleY = clampBufferScale(scale.y, height);

            const offCanvas = document.createElement('canvas');
            offCanvas.width = Math.max(1, Math.ceil(width * bufferScaleX));
            offCanvas.height = Math.max(1, Math.ceil(height * bufferScaleY));
            const offCtx = offCanvas.getContext('2d');
            if (offCtx) {
                applyBestImageScaling(offCtx);
                offCtx.scale(bufferScaleX, bufferScaleY);
                withBlur(offCtx, blur, () => {
                    offCtx.beginPath();
                    traceRoundedRect(offCtx, 0, 0, width, height, cornerRadius);
                    offCtx.closePath();
                    offCtx.clip();
                    offCtx.drawImage(img, 0, 0, width, height);
                });
            }

            rawCtx.save();
            // Folded into the colour rather than set apart: a raw 2D context
            // has no shadowOpacity of its own, unlike the Konva node below.
            rawCtx.shadowColor = getRgbaColor(props.shadowColor || 'rgba(0,0,0,0.5)', props.shadowOpacity ?? 1);
            rawCtx.shadowBlur = props.shadowBlur !== undefined ? props.shadowBlur : 5;
            rawCtx.shadowOffsetX = props.shadowOffsetX || 0;
            rawCtx.shadowOffsetY = props.shadowOffsetY || 0;
            rawCtx.drawImage(offCanvas, 0, 0, width, height);
            rawCtx.restore();
        } else {
            createPath();
            withBlur(rawCtx, blur, () => {
                ctx.save();
                ctx.clip();
                if (img) {
                    ctx.drawImage(img, 0, 0, width, height);
                }
                ctx.restore();
            });
        }

        // Render stroke (hover highlight or object stroke) without shadow
        createPath();
        ctx.fillStrokeShape(shape);
    };
}

function EditorObjectImpl({
    sceneObject,
    draggable: propsDraggable,
    onSelect,
    onTransform,
    onDragEnd,
    registerShape,
    onContextMenu,
}: EditorObjectProps) {
    const shapeRef = useRef<Konva.Shape | null>(null);
    const dragStartPropsRef = useRef<{ [id: string]: { x: number, y: number } } | null>(null);
    /**
     * The last position snapping wrote onto the grabbed node.
     *
     * Kept so the next frame can tell a pointer move from its own correction —
     * see `pointerPositionOf`, which is where the reason lives.
     */
    const snapWriteRef = useRef<NodeWrite | null>(null);
    /** Set by Escape; makes the rest of the drag a no-op and skips the commit. */
    const cancelDragRef = useRef(false);
    /** Set when this drag is the transformer's echo of another node's gesture. */
    const echoedDragRef = useRef(false);

    // Stable identity so React attaches it once, matching the old object-ref behavior
    const setShapeRef = useCallback((node: Konva.Shape | null) => {
        shapeRef.current = node;
    }, []);
    // A boolean condition: subscribing to whether THIS object is hovered prevents
    // re-rendering when pointer moves over any of the other hundreds of objects.
    const isHovered = useEditorStore(
        s => s.hoveredId === sceneObject.id || s.hoveredMemberIds.has(sceneObject.id),
    );
    const setHoveredId = useEditorStore(s => s.setHoveredId);
    const editorMode = useEditorStore(s => s.editorMode);
    const enteredGroupPath = useEditorStore(s => s.enteredGroupPath);
    const { props, type, id } = sceneObject;
    // When passed from SceneArtwork, draggable is already resolved in O(1).
    // The fallback selector only evaluates if draggable was not provided by the parent.
    const fallbackDraggable = useRuntimeStore(
        s => propsDraggable !== undefined ? propsDraggable : isNodeDraggable(s.objects, id, enteredGroupPath, isLockedInTree(s.objects, id)),
    );
    const draggable = propsDraggable !== undefined ? propsDraggable : fallbackDraggable;

    /**
     * Escape abandons a drag in progress and returns every node it moved.
     *
     * Konva ends the drag itself via `stopDrag`, which fires `dragend` — the
     * commit there checks this flag rather than recording a move the user just
     * said they did not want.
     */
    useEscapeClaim('gesture', () => {
        const startProps = dragStartPropsRef.current;
        const node = shapeRef.current;
        // Every object on the canvas registers a claim, and all but the one
        // being dragged decline here — `isDragging` is a map lookup, so the
        // cost of asking is nothing and the alternative was a listener added
        // and removed around every gesture.
        if (!startProps || !node || !node.isDragging()) return false;

        cancelDragRef.current = true;
        const stage = node.getStage();
        Object.entries(startProps).forEach(([sid, start]) => {
            const target = sid === id ? node : stage?.findOne(`#${sid}`);
            target?.position({ x: start.x, y: start.y });
        });
        node.stopDrag();
        useEditorStore.getState().clearSnapGuides();
        useEditorStore.getState().setDragOffset(null);
        node.getLayer()?.batchDraw();
        return true;
    });
    // Selected rather than destructured off the whole store: every object on the
    // canvas mounts this, and an unselectored subscription wakes all of them for
    // any project-store write, memo or no memo.
    const projectSettings = useProjectStore(s => s.projectSettings);

    // Text is centre-origin, so its offset has to track whatever the node
    // currently measures — which only settles after the font it uses is loaded.
    const updateTextOffset = useCallback(() => {
        const shape = shapeRef.current;
        if (!shape) return;

        remeasureText(shape);
        const w = shape.width();
        const h = shape.height();

        // Only update offset if it's actually different to avoid cycles
        if (Math.abs(shape.offsetX() - w / 2) > 0.1 || Math.abs(shape.offsetY() - h / 2) > 0.1) {
            shape.offsetX(w / 2);
            shape.offsetY(h / 2);
            shape.getLayer()?.batchDraw();
        }
    }, []);

    useEffect(() => {
        if (!shapeRef.current) return;

        registerShape(id, shapeRef.current);

        if (type === 'text') {
            // Canvas text does not pull in a webfont on its own, so ask for the
            // face; the subscription below re-fits the node once it lands.
            loadTextFont(props.fontFamily, props.fontWeight);
            updateTextOffset();

            return onFontLoaded(updateTextOffset);
        }
    }, [id, registerShape, updateTextOffset, type, props.text, props.fontSize, props.fontFamily, props.fontWeight, props.textAlign, props.verticalAlign, props.letterSpacing, props.textTransform, props.lineHeight, props.width, props.height, props.autoResize]);

    const computeFillProps = (w: number, h: number, isCenterOrigin = false, bounds?: ShapeFillBounds) => {
        return getFillProps(props, w, h, isCenterOrigin, type, bounds);
    };

    // Merge object stroke with selection/hover stroke & opacity
    const strokeEnabled = props.stroke || false;
    const strokeOpacity = props.strokeOpacity !== undefined ? props.strokeOpacity : 1;
    const objectStroke = strokeEnabled ? getRgbaColor(props.strokeColor || '#000000', strokeOpacity) : undefined;
    const objectStrokeWidth = strokeEnabled ? (props.strokeWidth !== undefined ? props.strokeWidth : 1) : 0;

    // Bitmap-backed types draw their own shadow inside sceneFunc
    const isBitmapType = type === 'image' || type === 'svg';

    const commonProps = {
        ref: setShapeRef,
        id: id,
        x: props.x,
        y: props.y,
        scaleX: props.scale ?? 1,
        scaleY: props.scale ?? 1,
        rotation: props.rotate || 0,
        skewX: props.skewX ? Math.tan(props.skewX * Math.PI / 180) : 0,
        skewY: props.skewY ? Math.tan(props.skewY * Math.PI / 180) : 0,
        globalCompositeOperation: toCompositeOperation(props.blendMode),
        opacity: props.opacity ?? 1,
        perfectDrawEnabled: false,
        // Konva always gives a drag to the innermost draggable node, so an
        // object inside a group the user has not drilled into must refuse it —
        // otherwise dragging the group would move this member on its own.
        draggable,
        visible: isVisibleInMode(props, editorMode),
        _cornerRadius: props.cornerRadius ?? 0,
        _blur: getActiveBlur(props),
        _backdropBlur: getActiveBackdropBlur(props),
        [MOTION_SMEAR_ATTR]: props.motionSmear,
        // Gated on the switch, not on the angles: turning 3D off returns the
        // object to flat and leaves the angles where the user left them, ready
        // for it being turned back on. `EditorSyncManager` writes the same three
        // attributes on every animation tick, which is the path that runs when
        // React does not.
        [ROTATE_X_ATTR]: props.perspectiveEnabled ? props.rotateX ?? 0 : 0,
        [ROTATE_Y_ATTR]: props.perspectiveEnabled ? props.rotateY ?? 0 : 0,
        [PERSPECTIVE_ATTR]: props.perspective ?? DEFAULT_PERSPECTIVE,
        // Resolved here rather than in the scene function, which has the node
        // but neither the props nor the measure the rest of the app anchors by.
        // The scene function adds the node's own origin, which it can read
        // exactly rather than recompute.
        [TILT_ANCHOR_ATTR]: tiltAnchorOffset(type, props, getObjectSizeFromProps),
        // Use object stroke if defined, otherwise show a hover highlight
        stroke: objectStroke || (isHovered ? '#ffffff' : undefined),
        strokeWidth: strokeEnabled ? objectStrokeWidth : (isHovered ? 1 : 0),
        // Konva's built-in shadows (only for non-media types; image, svg and video render shadow manually in sceneFunc)
        shadowColor: (!isBitmapType && type !== 'video' && props.shadow) ? (props.shadowColor || 'rgba(0,0,0,0.5)') : undefined,
        shadowBlur: (!isBitmapType && type !== 'video' && props.shadow) ? (props.shadowBlur !== undefined ? props.shadowBlur : 5) : 0,
        shadowOffsetX: (!isBitmapType && type !== 'video' && props.shadow) ? (props.shadowOffsetX || 0) : 0,
        shadowOffsetY: (!isBitmapType && type !== 'video' && props.shadow) ? (props.shadowOffsetY || 0) : 0,
        shadowOpacity: (!isBitmapType && type !== 'video' && props.shadow) ? (props.shadowOpacity ?? 1) : 0,
        onContextMenu: (e: Konva.KonvaEventObject<PointerEvent>) => {
            e.cancelBubble = true;
            if (onContextMenu) {
                onContextMenu(e, id);
            }
        },
        onClick: (e: Konva.KonvaEventObject<MouseEvent>) => {
            const editorState = useEditorStore.getState();
            if (editorState.editingShapeId === sceneObject.id || editorState.toolMode === 'edit-shape' || editorState.toolMode === 'draw-shape') {
                return;
            }
            e.cancelBubble = true;
            onSelect(sceneObject.id, e.evt.shiftKey);
        },
        onDblClick: (e: Konva.KonvaEventObject<MouseEvent>) => {
            e.cancelBubble = true;
            const editorState = useEditorStore.getState();

            // Double-click drills into a group before it means anything else:
            // reaching a member is the step the user is asking for, and the
            // shape editor below would otherwise open on the wrong object.
            const runtimeObjects = useRuntimeStore.getState().objects;
            // Not into a locked group. A lock that stops a group being dragged
            // but not opened is not a lock: two double-clicks got past it and
            // its contents were editable as if it had never been set.
            if (isLockedInTree(runtimeObjects, id)) return;

            if (getActiveGroupId(runtimeObjects, id, editorState.enteredGroupPath) !== null) {
                editorState.enterGroup(sceneObject.id);
                return;
            }

            onSelect(sceneObject.id, false);
            if (type === 'shape') {
                editorState.setEditingShapeId(sceneObject.id);
                editorState.setToolMode('edit-shape');
            }
        },
        onDragStart: (e: Konva.KonvaEventObject<DragEvent>) => {
            if (e.target !== shapeRef.current) return;
            const editorState = useEditorStore.getState();
            // The transformer echoes a drag across the whole selection — see
            // `isEchoedDrag`. Only the grabbed node runs the gesture: taking a
            // start snapshot here too would have this node's dragend commit
            // the whole displacement a second time.
            echoedDragRef.current = isEchoedDrag(e.target, id, editorState.selectedIds);
            if (echoedDragRef.current) return;
            cancelDragRef.current = false;
            const runtimeObjects = useRuntimeStore.getState().objects;
            const activeGroupIds = resolveDragSelection(
                runtimeObjects,
                id,
                editorState.selectedIds,
                editorState.enteredGroupPath,
            );

            // A press that starts a drag on something unselected selects it
            // first, so the panels follow what is being moved.
            if (!editorState.selectedIds.includes(id)) {
                editorState.selectFromCanvas(id, false);
            }

            // Where each node stands as the gesture begins, in the space the
            // canvas works in. The drag is measured against this rather than
            // against the document, so it means the same thing whatever the
            // playhead is doing.
            const startProps: { [id: string]: { x: number, y: number } } = {};
            activeGroupIds.forEach(sid => {
                const obj = runtimeObjects.find(o => o.id === sid);
                if (obj) {
                    startProps[sid] = { x: obj.props.x || 0, y: obj.props.y || 0 };
                }
            });

            dragStartPropsRef.current = startProps;
            snapWriteRef.current = null;
        },
        onDragMove: (e: Konva.KonvaEventObject<DragEvent>) => {
            const shape = e.target as Konva.Shape;
            if (cancelDragRef.current) return;
            // Guides and object bounds are quoted in scene coordinates, and
            // a node's own position is quoted in its parent's — which is why
            // this used to refuse to snap anything under a transformed group at
            // all. Both ends now go through `liveObjectSpace`, so the frames
            // agree and there is nothing left to refuse. The test that did the
            // refusing compared matrix entries exactly, so a group turned a full
            // circle — sin(2*pi), not zero — lost snapping permanently.
            //
            // *Live*, not authored: what is being matched here is the picture.
            // `objectSpace` reads the group chain as authored, which is right
            // for an overlay drawn from the document and wrong for a gesture —
            // the two part company the moment a group carries an animation, and
            // the boxes on the other side of this comparison have always been
            // placed by the drawn transform.
            const showSnap = projectSettings.showSnapGuides;
            const stage = shape.getStage();
            const startProps = dragStartPropsRef.current;
            if (!startProps) return;

            const activeGroupIds = Object.keys(startProps);
            const isGroupDrag = activeGroupIds.length > 1;

            const myStartProps = startProps[id];
            if (!myStartProps) return;

            // Raw delta based on the mouse drag. This is in the grabbed node's
            // own parent frame, which is not every member's frame — see
            // `placeDraggedMember`, which every branch below goes through.
            //
            // Measured from where the *pointer* has the node, which is not
            // always what the node holds: a snap correction written here
            // survives whenever Konva decides the pointer has not moved, and
            // measuring that back would fold the correction into the next
            // frame's drag and apply it again. See `pointerPositionOf`.
            const pointerAt = pointerPositionOf(
                { x: shape.x(), y: shape.y() },
                snapWriteRef.current,
            );
            const rawDelta = { x: pointerAt.x - myStartProps.x, y: pointerAt.y - myStartProps.y };
            const rawDx = rawDelta.x;
            const rawDy = rawDelta.y;
            const allObjects = useRuntimeStore.getState().objects;

            /**
             * Moves every member of the selection, plus a scene-space correction.
             *
             * One place, because the four branches below had four copies of this
             * loop and only one of them converted between frames.
             */
            const placeMembers = (sceneShift: { x: number; y: number }): void => {
                activeGroupIds.forEach(sid => {
                    const sStart = startProps[sid];
                    if (!sStart) return;
                    const placed = placeDraggedMember(allObjects, id, sid, sStart, rawDelta, sceneShift);
                    const node = sid === id ? shape : stage?.findOne(`#${sid}`);
                    if (node) {
                        node.x(placed.x);
                        node.y(placed.y);
                    }
                });
            };

            if (showSnap) {
                const { width: stageWidth, height: stageHeight } = sceneDimensions(getActiveScene());

                if (!isGroupDrag) {
                    const object = allObjects.find(o => o.id === id);
                    // Nothing to align if the store has never heard of it. The
                    // zero box that used to stand in here is not a smaller
                    // object, it is an object at the origin — and the snap is
                    // now decided on the box rather than on the node position,
                    // so it would be aligned there.
                    if (!object) return;
                    // The same upright box the other objects are measured by,
                    // so a rotated object snaps against what it actually covers.
                    const bounds = getSceneSnapBounds(allObjects, object);

                    // A Konva node's position is in its parent's frame, and the
                    // guides — and every box being matched against — are in
                    // scene space. Those are the same thing only at the top
                    // level, so a member of a group had to be carried across.
                    const space = liveObjectSpace(allObjects, id);
                    // Through the shared rule, which `EditorGroup` also uses:
                    // the snap is decided on the box and applied to the origin,
                    // so a node positioned by something other than its own
                    // centre — a group, by its pivot — lands correctly too.
                    const { origin, guides } = snapDraggedBox({
                        origin: space.toScene({ x: shape.x(), y: shape.y() }),
                        restOrigin: space.toScene({ x: myStartProps.x, y: myStartProps.y }),
                        bounds,
                        stageWidth,
                        stageHeight,
                        otherBoxes: getSnapBoxes(withDescendants(allObjects, [id])),
                    });

                    const local = space.toLocal(origin);
                    shape.x(local.x);
                    shape.y(local.y);
                    useEditorStore.getState().setSnapGuides(guides);
                } else {
                    let minX = Infinity;
                    let maxX = -Infinity;
                    let minY = Infinity;
                    let maxY = -Infinity;

                    // The union is built in scene space. A selection can span
                    // groups, and each member stores its position in its own
                    // group frame, so measuring the box that way unioned
                    // rectangles that were not in the same coordinate system as
                    // each other, let alone as the guides they are matched to.
                    activeGroupIds.forEach(sid => {
                        const sStart = startProps[sid];
                        const obj = allObjects.find(o => o.id === sid);
                        if (obj && sStart) {
                            const node = stage?.findOne(`#${sid}`);
                            const scaleX = node ? node.scaleX() : (obj.props.scale ?? 1);
                            const scaleY = node ? node.scaleY() : (obj.props.scale ?? 1);
                            // Measured through the shared rule rather than a
                            // second copy of `|| 100`, which answered 100x100
                            // for every shape and every imported drawing.
                            const drawn = getObjectExtentFromProps(obj.type, obj.props);
                            // Where this member is actually carried to, which
                            // is not `sStart + rawDelta` unless it shares the
                            // grabbed node's parent.
                            const carried = placeDraggedMember(allObjects, id, sid, sStart, rawDelta);
                            const memberBounds = snapBoundsThrough(
                                obj.type,
                                {
                                    x: carried.x,
                                    y: carried.y,
                                    rotate: obj.props.rotate,
                                    // One, because the node's own factor is
                                    // already in the extents below and the
                                    // groups above are in the matrix.
                                    scale: 1,
                                    width: Math.abs(drawn.width * scaleX),
                                    height: Math.abs(drawn.height * scaleY),
                                },
                                liveParentWorldMatrix(allObjects, sid),
                            );

                            minX = Math.min(minX, memberBounds.x - memberBounds.width / 2);
                            maxX = Math.max(maxX, memberBounds.x + memberBounds.width / 2);
                            minY = Math.min(minY, memberBounds.y - memberBounds.height / 2);
                            maxY = Math.max(maxY, memberBounds.y + memberBounds.height / 2);
                        }
                    });

                    const groupCenterX = (minX + maxX) / 2;
                    const groupCenterY = (minY + maxY) / 2;
                    const groupW = maxX - minX;
                    const groupH = maxY - minY;

                    const otherBoxes = getSnapBoxes(withDescendants(allObjects, activeGroupIds));

                    const { snappedX, snappedY, guides } = getSnapResults(
                        groupCenterX,
                        groupCenterY,
                        groupW / 2,
                        groupH / 2,
                        stageWidth,
                        stageHeight,
                        [],
                        otherBoxes,
                        true
                    );

                    // The snap correction is a scene-space displacement, and
                    // each member has to receive it in its own frame: a member
                    // of a rotated group moves along different axes from one at
                    // the top level, for the same shift on screen.
                    const shiftX = snappedX - groupCenterX;
                    const shiftY = snappedY - groupCenterY;

                    placeMembers({ x: shiftX, y: shiftY });
                    useEditorStore.getState().setSnapGuides(guides);
                }
            } else if (projectSettings.gridSnap) {
                // Rounded in scene space, because that is where the grid is
                // drawn. Rounding the node's own position put a member of a
                // group on multiples of the grid *plus its group's offset*,
                // which is never a line the user can see.
                const space = liveObjectSpace(allObjects, id);
                const dragged = space.toScene({ x: myStartProps.x + rawDx, y: myStartProps.y + rawDy });
                const landed = snapToGrid(dragged, projectSettings.gridSize);
                const shift = { x: landed.x - dragged.x, y: landed.y - dragged.y };

                placeMembers(shift);
            } else if (isGroupDrag) {
                placeMembers({ x: 0, y: 0 });
            }

            // Recorded after every branch, because each of them may have moved
            // the grabbed node off the pointer to snap it.
            snapWriteRef.current = {
                written: { x: shape.x(), y: shape.y() },
                pointer: pointerAt,
            };

            // Published so overlays drawn from the document — the anchor
            // marker, the animation path — can keep up with a gesture that has
            // not reached it yet. Read back off the node rather than taken from
            // the pointer, so a snap the gesture has just made is included and
            // the overlays sit where the object sits rather than a few pixels
            // off it.
            useEditorStore.getState().setDragOffset({
                nodeId: id,
                // The keys of the start snapshot are exactly what this drag is
                // moving, which the overlays need in order to know whether it
                // is moving *them*.
                movedIds: Object.keys(dragStartPropsRef.current ?? {}),
                delta: {
                    x: shape.x() - myStartProps.x,
                    y: shape.y() - myStartProps.y,
                },
            });
        },
        onDragEnd: (e: Konva.KonvaEventObject<DragEvent>) => {
            // The echoed end of another node's gesture. That gesture commits
            // itself; even the fallback sync below must not run for a node it
            // moved.
            if (echoedDragRef.current) {
                echoedDragRef.current = false;
                return;
            }
            useEditorStore.getState().clearSnapGuides();
            useEditorStore.getState().setDragOffset(null);
            const shape = e.target as Konva.Shape;
            const stage = shape.getStage();
            const startProps = dragStartPropsRef.current;

            // Escape put every node back where the drag started, so there is
            // nothing to record and nothing to sync.
            snapWriteRef.current = null;

            if (cancelDragRef.current) {
                cancelDragRef.current = false;
                dragStartPropsRef.current = null;
                return;
            }

            if (startProps) {
                const activeGroupIds = Object.keys(startProps);
                /**
                 * A drag is a displacement, not a destination.
                 *
                 * Measured against where the node stood when the gesture began,
                 * so nothing that moves the object underneath it — playback, a
                 * scrub — can be mistaken for part of the drag. Nothing here
                 * reads a position off the canvas to write into the document:
                 * the runtime is told how far the object moved and works out
                 * where that leaves it.
                 */
                const moves = activeGroupIds.flatMap(sid => {
                    const sStart = startProps[sid];
                    const node = sid === id ? shape : stage?.findOne(`#${sid}`);
                    if (!sStart || !node) return [];

                    const dx = node.x() - sStart.x;
                    const dy = node.y() - sStart.y;
                    return dx === 0 && dy === 0 ? [] : [{ objectId: sid, ops: moveOps(dx, dy) }];
                });

                if (moves.length > 0) {
                    // A completed drag is one gesture already: coalescing would fold a second
                    // drag made moments later into the same undo step.
                    useHistoryStore.getState().executeCommand(new MoveObjectsCommand(moves));
                }
                dragStartPropsRef.current = null;
            } else {
                onDragEnd(shape);
            }
        },
        onTransformEnd: (e: Konva.KonvaEventObject<Event>) => onTransform(e.target as Konva.Shape),
        onMouseEnter: () => setHoveredId(sceneObject.id),
        onMouseLeave: () => setHoveredId(null),
    };

    switch (type) {
        case 'shape': {
            // While a morph is being edited the object keeps rendering its previous
            // (base) state; the morph target is only shown as the editable outline
            // in ShapePathEditor, so the shape never appears twice.
            const paths = getShapePaths(props);
            const svgPath = multiPointsToSVGPath(paths);
            const bounds = getCombinedShapeBounds(paths);
            const w = props.width || bounds.width || 100;
            const h = props.height || bounds.height || 100;
            return (
                <Path
                    {...commonProps}
                    data={svgPath}
                    offsetX={0}
                    offsetY={0}
                    {...computeFillProps(w, h, true, bounds)}
                    sceneFunc={objectSceneFunc((ctx, shape, pass) => {
                        const blur = passObjectBlur(ctx, shape, props);
                        const backdropBlur = passBackdropBlur(ctx, shape, props, pass);

                        const pathData = (shape as Konva.Path).data();

                        if (backdropBlur > 0 && pathData) {
                            renderBackdropBlur(ctx, shape, backdropBlur, new Path2D(pathData));
                        }

                        withBlur(getNativeContext(ctx), blur, () => {
                            callBaseSceneFunc(Konva.Path, shape, ctx);
                        });
                    })}
                />
            );
        }

        case 'box': {
            const w = props.width || 100;
            const h = props.height || 100;
            return (
                <Rect
                    {...commonProps}
                    width={w}
                    height={h}
                    offsetX={w / 2}
                    offsetY={h / 2}
                    {...computeFillProps(w, h)}
                    cornerRadius={props.cornerRadius || 0}
                    sceneFunc={objectSceneFunc((ctx, shape, pass) => {
                        const width = shape.width();
                        const height = shape.height();
                        const cornerRadius = shape.getAttr('_cornerRadius') ?? props.cornerRadius ?? 0;
                        const blur = passObjectBlur(ctx, shape, props);
                        const backdropBlur = passBackdropBlur(ctx, shape, props, pass);

                        const createPath = () => {
                            ctx.beginPath();
                            traceRoundedRect(getNativeContext(ctx), 0, 0, width, height, cornerRadius);
                            ctx.closePath();
                        };

                        if (backdropBlur > 0) {
                            renderBackdropBlur(ctx, shape, backdropBlur, createPath);
                        }

                        createPath();

                        withBlur(getNativeContext(ctx), blur, () => {
                            ctx.fillStrokeShape(shape);
                        });
                    })}
                />
            );
        }

        case 'circle': {
            // An ellipse, not a circle: a single radius could only ever be
            // driven by one axis, so a side handle sprang back the moment the
            // resize was written home. See getEllipseRadii.
            const { radiusX, radiusY } = getEllipseRadii(props);
            return (
                <Ellipse
                    {...commonProps}
                    radiusX={radiusX}
                    radiusY={radiusY}
                    {...computeFillProps(radiusX * 2, radiusY * 2, true)}
                    sceneFunc={objectSceneFunc((ctx, shape, pass) => {
                        const ellipse = shape as Konva.Ellipse;
                        const radii = { radiusX: ellipse.radiusX(), radiusY: ellipse.radiusY() };
                        const blur = passObjectBlur(ctx, shape, props);
                        const backdropBlur = passBackdropBlur(ctx, shape, props, pass);

                        const createPath = () => {
                            ctx.beginPath();
                            traceEllipse(getNativeContext(ctx), radii);
                            ctx.closePath();
                        };

                        if (backdropBlur > 0) {
                            renderBackdropBlur(ctx, shape, backdropBlur, createPath);
                        }

                        createPath();

                        withBlur(getNativeContext(ctx), blur, () => {
                            ctx.fillStrokeShape(shape);
                        });
                    })}
                />
            );
        }

        case 'text': {
            // A text animation draws per glyph inside the scene func, from the
            // frame list the sync manager writes onto the node, so nothing about
            // it reaches the node's own transform.
            const textProps = { ...commonProps };

            const textW = shapeRef.current ? shapeRef.current.width() : (props.width || 100);
            const textH = shapeRef.current ? shapeRef.current.height() : (props.height || 40);

            return (
                <Text
                    {...textProps}
                    width={props.width}
                    height={props.height}
                    offsetX={textW / 2}
                    offsetY={textH / 2}
                    {...computeFillProps(textW, textH)}
                    text={renderedText(props)}
                    fontSize={props.fontSize}
                    fontFamily={props.fontFamily}
                    fontStyle={String(props.fontWeight || 'normal')}
                    align={props.textAlign || 'left'}
                    verticalAlign={props.verticalAlign || 'top'}
                    letterSpacing={props.letterSpacing}
                    lineHeight={props.lineHeight || 1.2}
                    fillAfterStroke={true}
                    lineJoin="round"
                    strokeScaleEnabled={false}
                    // Without one, hit testing runs the scene func and picks up the
                    // glyphs themselves — so an animated text object would only be
                    // clickable where its letters happen to be on that frame, and not
                    // at all while they are transparent. The box is also what the
                    // transformer draws, so selection now matches what is shown.
                    hitFunc={(ctx, shape) => {
                        ctx.beginPath();
                        ctx.rect(0, 0, shape.width(), shape.height());
                        ctx.closePath();
                        ctx.fillStrokeShape(shape);
                    }}
                    sceneFunc={objectSceneFunc((ctx, shape, pass) => {
                        const width = shape.width();
                        const height = shape.height();
                        const blur = passObjectBlur(ctx, shape, props);
                        const backdropBlur = passBackdropBlur(ctx, shape, props, pass);

                        const createPath = () => {
                            ctx.beginPath();
                            ctx.rect(0, 0, width, height);
                            ctx.closePath();
                        };

                        if (backdropBlur > 0) {
                            renderBackdropBlur(ctx, shape, backdropBlur, createPath);
                        }

                        withBlur(getNativeContext(ctx), blur, () => {
                            callBaseSceneFunc(Konva.Text, shape, ctx);
                        });
                    })}
                />
            );
        }

        case 'image':
            return (
                <ImageObject
                    sceneObject={sceneObject}
                    commonProps={commonProps}
                />
            );
        case 'svg':
            return (
                <SvgObject
                    sceneObject={sceneObject}
                    commonProps={commonProps}
                />
            );
        case 'video':
            return (
                <VideoObject
                    sceneObject={sceneObject}
                    commonProps={commonProps}
                />
            );
        case 'audio':
            return (
                <AudioObject
                    sceneObject={sceneObject}
                    commonProps={commonProps}
                />
            );

        default:
            return null;
    }
}

/**
 * Nothing here may mutate an object's `props` in place without going through
 * `Runtime.update`, which is what {@link sameSceneObject} watches for.
 */
function sameRender(prev: EditorObjectProps, next: EditorObjectProps): boolean {
    return sameSceneObject(prev, next)
        && prev.draggable === next.draggable
        && prev.onSelect === next.onSelect
        && prev.onTransform === next.onTransform
        && prev.onDragEnd === next.onDragEnd
        && prev.registerShape === next.registerShape
        && prev.onContextMenu === next.onContextMenu;
}

/**
 * Memoised because every object on the canvas is a child of one layer: without
 * it, a single object's colour tick re-rendered the whole scene. Its own store
 * subscriptions (hover, editor mode, project settings) still re-render it on
 * their own, which is what they are for — memo only stops the parent's renders
 * from reaching objects that did not change.
 */
export const EditorObject = memo(EditorObjectImpl, sameRender);

/**
 * Alerts the user (once, via the shared dialog window) whenever an object's
 * media file stops resolving, and takes the report back when it loads again so
 * a relinked file can alert afresh if it goes missing later.
 */
function useMissingAssetReport(id: string, type: string, src: string | undefined, missing: boolean) {
    useEffect(() => {
        if (missing) {
            reportMissingAsset(id, type, src);
        } else {
            clearMissingAssetReport(id);
        }
    }, [id, type, src, missing]);
}

interface MediaObjectProps {
    sceneObject: SceneObject;
    commonProps: CommonKonvaProps;
}

/**
 * Renders a bitmap image. When the file behind `props.src` can't be loaded the
 * object falls back to a missing-asset placeholder drawn at its own width and
 * height, so the scene keeps its layout instead of losing the object entirely.
 */
function ImageObject({ sceneObject, commonProps }: MediaObjectProps) {
    const { props, id } = sceneObject;
    const width = props.width || 200;
    const height = props.height || 200;

    // Files picked from disk load over Tauri's asset protocol, which is a foreign
    // origin. Without an explicit CORS request the pixels are opaque to script, and
    // drawing them taints the layer canvas so the export's toDataURL yields nothing.
    // Video already asks for this; images have to as well.
    const [image, status] = useImage(props.src || '', 'anonymous');
    // An object with no src yet (mid-import) gets the placeholder too, but only a
    // src that actually failed to load counts as a missing file worth alerting on.
    const failed = !!props.src && status === 'failed';
    const missing = !props.src || failed;
    useMissingAssetReport(id, 'image', props.src, failed);

    return (
        <Image
            {...commonProps}
            width={width}
            height={height}
            offsetX={width / 2}
            offsetY={height / 2}
            image={missing ? createMissingAssetPlaceholder(width, height) : image}
            sceneFunc={objectSceneFunc(createBitmapSceneFunc(props))}
        />
    );
}

/**
 * Renders an SVG object by rasterizing its markup with canvg into an offscreen
 * canvas, which is then drawn by a Konva.Image. Re-rasterizes whenever the
 * markup or the object's dimensions change; the previous bitmap stays on screen
 * meanwhile so resizing doesn't flicker.
 */
function SvgObject({ sceneObject, commonProps }: MediaObjectProps) {
    const { props } = sceneObject;
    const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);

    const source = props.svgSource || '';
    const width = props.width || DEFAULT_SVG_SIZE;
    const height = props.height || DEFAULT_SVG_SIZE;
    // Rasterize on whole pixels so sub-pixel jitter doesn't retrigger renders
    const rasterWidth = Math.max(1, Math.round(width));
    const rasterHeight = Math.max(1, Math.round(height));

    const overrides: SvgPaintOverrides | undefined = props.svgOverride
        ? {
            fill: props.svgFill,
            fillOpacity: props.svgFillOpacity,
            stroke: props.svgStroke,
            strokeOpacity: props.svgStrokeOpacity,
            strokeWidth: props.svgStrokeWidth,
        }
        : undefined;
    // Stable dependency for the effect below — the object above is rebuilt every render
    const overrideKey = JSON.stringify(overrides ?? null);

    useEffect(() => {
        if (!source) {
            setCanvas(null);
            return;
        }

        let cancelled = false;
        // Slider drags produce a distinct value per frame, and every distinct value is
        // a cache miss costing a parse + canvg render on the main thread. Coalesce them;
        // the previously rendered canvas stays on screen until the new one is ready.
        const timer = setTimeout(() => {
            rasterizeSvg(source, rasterWidth, rasterHeight, overrides)
                .then(result => {
                    if (!cancelled) setCanvas(result);
                })
                .catch(error => {
                    console.error('Failed to rasterize SVG:', error);
                });
        }, RASTER_DEBOUNCE_MS);

        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [source, rasterWidth, rasterHeight, overrideKey]);

    return (
        <Image
            {...commonProps}
            width={width}
            height={height}
            offsetX={width / 2}
            offsetY={height / 2}
            image={canvas ?? undefined}
            sceneFunc={objectSceneFunc(createBitmapSceneFunc(props))}
        />
    );
}

function VideoObject({ sceneObject, commonProps }: MediaObjectProps) {
    const { props, id } = sceneObject;
    const isPlaying = useTimelineStore(s => s.playing);
    // Animations live in one flat list on the runtime, not on the object, so the
    // freeze spans below have to be read from the store to stay current.
    const allAnimations = useRuntimeStore(s => s.animations);
    const objectAnimations = useMemo(
        () => allAnimations.filter(anim => anim.objId === id),
        [allAnimations, id],
    );
    const [videoElement, setVideoElement] = useState<HTMLVideoElement | null>(null);
    const [loadFailed, setLoadFailed] = useState(false);
    const imageRef = useRef<Konva.Image | null>(null);

    const calculateVideoTime = useCallback((timelineTime: number) => {
        let freezeStart: number | null = null;
        let explicitFreezeVal: number | null = null;
        let accumulatedFreeze = 0;

        const animations = [...objectAnimations].sort((a, b) => a.delay - b.delay);

        for (const anim of animations) {
            if (anim.type === AnimationType.VideoFreeze) {
                const explicitFreezeTime = anim.to?.videoFreezeTime;
                const isUnfreeze = explicitFreezeTime === -1;
                const delayInSec = anim.delay / 1000;

                if (delayInSec > timelineTime) {
                    break;
                }

                if (!isUnfreeze) {
                    if (freezeStart === null) {
                        freezeStart = delayInSec;
                        explicitFreezeVal = (explicitFreezeTime != null && explicitFreezeTime > 0) ? explicitFreezeTime : null;
                    }
                } else {
                    if (freezeStart !== null) {
                        if (explicitFreezeVal !== null) {
                            accumulatedFreeze = delayInSec - explicitFreezeVal;
                        } else {
                            accumulatedFreeze += (delayInSec - freezeStart);
                        }
                        freezeStart = null;
                        explicitFreezeVal = null;
                    }
                }
            }
        }

        if (freezeStart !== null) {
            if (explicitFreezeVal !== null) {
                return explicitFreezeVal;
            }
            accumulatedFreeze += (timelineTime - freezeStart);
        }

        // Delegate the delay/offset/stopAt placement to the shared media timing
        // rules so the preview and the exporter agree on this clip's frame.
        return timelineToSourceTime(sceneObject.props, timelineTime, accumulatedFreeze);
    }, [
        objectAnimations,
        sceneObject.props.mediaStartOffset,
        sceneObject.props.mediaDelay,
        sceneObject.props.audioDelay,
        sceneObject.props.mediaStopAt,
        sceneObject.props.audioStopAt,
    ]);

    // Expose this element to the exporter, which cannot find it in the DOM.
    useEffect(() => {
        if (!videoElement) return;
        return registerVideo({
            objectId: id,
            element: videoElement,
            getSourceTime: (timelineMs: number) => {
                // A freeze animation pins the clip to an explicit source time.
                // `videoFreezeTime` carries the whole state on its own: absent is
                // not frozen, -1 is explicitly unfrozen, and the runtime writes it
                // for no other kind of animation.
                const freezeTime = imageRef.current?.getAttr('videoFreezeTime') !== undefined
                    ? imageRef.current?.getAttr('videoFreezeTime')
                    : sceneObject.props.videoFreezeTime;
                if (freezeTime !== undefined && freezeTime !== -1) {
                    return freezeTime;
                }
                return calculateVideoTime(timelineMs / 1000);
            },
        });
    }, [videoElement, id, calculateVideoTime, sceneObject.props.videoFreezeTime]);

    useEffect(() => {
        if (!videoElement) return;

        const initialPlayState = useTimelineStore.getState().playing;
        if (!initialPlayState) {
            const initialTime = useTimelineStore.getState().currentTime;
            const currentFreezeTime = imageRef.current?.getAttr('videoFreezeTime') !== undefined ? imageRef.current?.getAttr('videoFreezeTime') : sceneObject.props.videoFreezeTime;

            if (currentFreezeTime !== undefined && currentFreezeTime !== -1) {
                if (Math.abs(videoElement.currentTime - currentFreezeTime) > 0.1) {
                    videoElement.currentTime = currentFreezeTime;
                }
            } else {
                const targetTime = calculateVideoTime(initialTime / 1000);
                if (Math.abs(videoElement.currentTime - targetTime) > 0.1) {
                    videoElement.currentTime = targetTime;
                }
            }
        }

        let lastSeenTime = useTimelineStore.getState().currentTime;
        const unsubscribe = useTimelineStore.subscribe((state) => {
            if (state.playing || state.isScrubbing) return;
            if (state.currentTime === lastSeenTime) return;
            lastSeenTime = state.currentTime;

            const currentFreezeTime = imageRef.current?.getAttr('videoFreezeTime') !== undefined ? imageRef.current?.getAttr('videoFreezeTime') : sceneObject.props.videoFreezeTime;

            if (currentFreezeTime !== undefined && currentFreezeTime !== -1) {
                if (Math.abs(videoElement.currentTime - currentFreezeTime) > 0.1) {
                    videoElement.currentTime = currentFreezeTime;
                }
                return;
            }

            const targetTime = calculateVideoTime(state.currentTime / 1000);
            // Only seek if drift is significant
            if (Math.abs(videoElement.currentTime - targetTime) > 0.1) {
                videoElement.currentTime = targetTime;
            }
        });

        return unsubscribe;
    }, [videoElement, props.videoFreezeTime, calculateVideoTime]);

    useEffect(() => {
        setLoadFailed(false);
        if (!props.src) return;

        const video = document.createElement('video');
        video.src = props.src;
        video.loop = props.loop ?? false;
        video.muted = props.muted ?? false;
        video.playsInline = true;
        video.crossOrigin = 'anonymous';

        const handleCanPlay = () => {
            // Seek to the media start offset (or a small offset) to ensure a frame is available for display
            if (video.currentTime === 0) {
                const startOffset = props.mediaStartOffset || 0;
                video.currentTime = startOffset > 0 ? startOffset : 0.1;
            }
            setVideoElement(video);
        };

        // Fires when the file is gone or undecodable — fall back to the placeholder
        const handleError = () => {
            setVideoElement(null);
            setLoadFailed(true);
        };

        video.addEventListener('canplay', handleCanPlay);
        video.addEventListener('error', handleError);
        video.load();

        return () => {
            video.removeEventListener('canplay', handleCanPlay);
            video.removeEventListener('error', handleError);
            video.pause();
            video.src = '';
            video.load();
            setVideoElement(null);
        };
    }, [props.src, props.loop]);

    /**
     * Redraw once the element actually has a frame to show.
     *
     * `canplay` asks for a seek and hands the element over in the same breath,
     * so the one-shot draw below — the only thing that paints a paused video —
     * runs while that seek is still in flight and paints an element with
     * nothing decoded in it. The frame lands on `seeked`, and until this
     * listener existed nothing redrew the layer for it, so a freshly loaded
     * clip stayed blank until an unrelated repaint happened along. The same
     * gap left a paused video a frame behind while the playhead was dragged.
     */
    useEffect(() => {
        if (!videoElement) return;

        const drawFrame = () => {
            // The exporter seeks this very element for every frame it captures,
            // and draws to a canvas of its own. Repainting the editor behind it
            // is work nobody sees, and enough of it per frame to take the main
            // thread away from the decoder the seeks are waiting on.
            if (useTimelineStore.getState().isExporting) return;
            imageRef.current?.getLayer()?.batchDraw();
        };
        videoElement.addEventListener('seeked', drawFrame);
        return () => videoElement.removeEventListener('seeked', drawFrame);
    }, [videoElement]);

    useEffect(() => {
        if (videoElement) {
            videoElement.volume = props.volume !== undefined ? Math.max(0, Math.min(1, props.volume)) : 1;
            videoElement.muted = props.muted ?? false;
        }
    }, [videoElement, props.volume, props.muted]);

    useEffect(() => {
        if (!videoElement || !imageRef.current) return;

        const layer = imageRef.current.getLayer();
        if (!layer) return;

        const anim = new Konva.Animation(() => {
            if (!videoElement) return;
            const timeInSeconds = useTimelineStore.getState().currentTime / 1000;

            if (sceneObject.props.volume !== undefined) {
                const currentVol = Math.max(0, Math.min(1, sceneObject.props.volume));
                if (Math.abs(videoElement.volume - currentVol) > 0.01) {
                    videoElement.volume = currentVol;
                }
            }
            const isMuted = sceneObject.props.muted ?? false;
            if (videoElement.muted !== isMuted) {
                videoElement.muted = isMuted;
            }

            const currentFreezeTime = imageRef.current?.getAttr('videoFreezeTime') !== undefined ? imageRef.current?.getAttr('videoFreezeTime') : sceneObject.props.videoFreezeTime;

            if (currentFreezeTime !== undefined && currentFreezeTime !== -1) {
                if (!videoElement.paused) videoElement.pause();

                if (Math.abs(videoElement.currentTime - currentFreezeTime) > 0.1) {
                    videoElement.currentTime = currentFreezeTime;
                }
            } else if (!isMediaActive(sceneObject.props, timeInSeconds)) {
                // Outside the clip's own window: hold the first/last frame.
                if (!videoElement.paused) videoElement.pause();

                const holdTime = calculateVideoTime(timeInSeconds);
                if (Math.abs(videoElement.currentTime - holdTime) > 0.2) {
                    videoElement.currentTime = holdTime;
                }
            } else {
                if (videoElement.paused && useTimelineStore.getState().playing) {
                    videoElement.play().catch(e => console.warn('[VideoObject] Playback resume failed:', e));
                }

                const targetTime = calculateVideoTime(timeInSeconds);
                if (Math.abs(videoElement.currentTime - targetTime) > 0.2) {
                    videoElement.currentTime = targetTime;
                }
            }
        }, layer);

        if (isPlaying) {
            anim.start();
        } else {
            videoElement.pause();
            anim.stop();
            // Ensure we draw the current frame once when pausing
            layer.batchDraw();
        }

        return () => {
            anim.stop();
            videoElement.pause();
        };
    }, [videoElement, isPlaying, calculateVideoTime]);


    const width = props.width || 200;
    const height = props.height || 200;

    const failed = !!props.src && loadFailed;
    useMissingAssetReport(id, 'video', props.src, failed);
    const placeholder = (!props.src || failed) ? createMissingAssetPlaceholder(width, height) : null;

    return (
        <Image
            {...commonProps}
            ref={(node) => {
                imageRef.current = node;
                commonProps.ref?.(node);
            }}
            width={width}
            height={height}
            offsetX={width / 2}
            offsetY={height / 2}
            image={videoElement || placeholder || undefined}
            _cornerRadius={props.cornerRadius ?? 0}
            // Video draws exactly like the other bitmap types
            sceneFunc={objectSceneFunc(createBitmapSceneFunc(props))}
        />
    );
}

function AudioObject({ sceneObject, commonProps }: MediaObjectProps) {
    const { props, id } = sceneObject;
    const isPlaying = useTimelineStore(s => s.playing);
    const { editorMode } = useEditorStore();
    const [audioElement, setAudioElement] = useState<HTMLAudioElement | null>(null);
    const [loadFailed, setLoadFailed] = useState(false);

    // Audio has no artwork to placehold, so its icon carries the state the other
    // media types show in a placeholder. Missing on the same terms as they use:
    // an object with no source yet is mid-import, and only a source that failed
    // to load is worth alerting on.
    const missing = !props.src || loadFailed;
    useMissingAssetReport(id, 'audio', props.src, !!props.src && loadFailed);

    useEffect(() => {
        if (!audioElement) return;

        const syncTime = (timeMs: number) => {
            const timeInSeconds = timeMs / 1000;
            let targetTime = timelineToSourceTime(props, timeInSeconds);
            // A looping clip wraps modulo the file duration.
            const srcDuration = audioElement.duration;
            if (audioElement.loop && isFinite(srcDuration) && srcDuration > 0) {
                targetTime = targetTime % srcDuration;
            }

            if (Math.abs(audioElement.currentTime - targetTime) > 0.1) {
                audioElement.currentTime = targetTime;
            }

            // Sync volume from Runtime mutations while scrubbing
            if (sceneObject.props.volume !== undefined) {
                const currentVol = Math.max(0, Math.min(1, sceneObject.props.volume));
                if (Math.abs(audioElement.volume - currentVol) > 0.01) {
                    audioElement.volume = currentVol;
                }
            }
            const isMuted = sceneObject.props.muted ?? false;
            if (audioElement.muted !== isMuted) {
                audioElement.muted = isMuted;
            }
        };

        const initialPlayState = useTimelineStore.getState().playing;
        if (!initialPlayState) {
            syncTime(useTimelineStore.getState().currentTime);
        }

        let lastSeenTime = useTimelineStore.getState().currentTime;
        const unsubscribe = useTimelineStore.subscribe((state) => {
            if (state.playing || state.isScrubbing) return;
            if (state.currentTime === lastSeenTime) return;
            lastSeenTime = state.currentTime;
            syncTime(state.currentTime);
        });

        return unsubscribe;
    }, [audioElement, props.mediaDelay, props.audioDelay, props.mediaStopAt, props.audioStopAt, props.mediaStartOffset]);

    useEffect(() => {
        setLoadFailed(false);
        if (!props.src) return;

        const audio = document.createElement('audio');
        audio.src = props.src;
        audio.loop = props.loop ?? false;

        const handleCanPlay = () => {
            setAudioElement(audio);
        };

        const handleError = () => {
            setAudioElement(null);
            setLoadFailed(true);
        };

        audio.addEventListener('canplay', handleCanPlay);
        audio.addEventListener('error', handleError);
        audio.load();

        return () => {
            audio.removeEventListener('canplay', handleCanPlay);
            audio.removeEventListener('error', handleError);
            audio.pause();
            audio.src = '';
            audio.load();
            setAudioElement(null);
        };
    }, [props.src, props.loop]); // Do not re-create audio element when volume changes

    // Apply React-triggered volume/mute updates (from Property Panel)
    useEffect(() => {
        if (audioElement) {
            if (props.volume !== undefined) {
                audioElement.volume = Math.max(0, Math.min(1, props.volume));
            }
            audioElement.muted = props.muted ?? false;
        }
    }, [audioElement, props.volume, props.muted]);

    useEffect(() => {
        if (!audioElement) return;

        let frameId: number;

        const checkPlayback = () => {
            if (!useTimelineStore.getState().playing) return;

            const timeInSeconds = useTimelineStore.getState().currentTime / 1000;

            // Map the timeline position into the source file. A looping clip
            // wraps modulo the file duration; a non-looping one is exhausted
            // once the target runs past the end of the file.
            let targetAudioTime = timelineToSourceTime(props, timeInSeconds);
            let sourceExhausted = false;
            const srcDuration = audioElement.duration;
            if (isFinite(srcDuration) && srcDuration > 0) {
                if (audioElement.loop) {
                    targetAudioTime = targetAudioTime % srcDuration;
                } else if (targetAudioTime >= srcDuration) {
                    sourceExhausted = true;
                }
            }

            if (isMediaActive(props, timeInSeconds) && !sourceExhausted) {
                // Drift is circular for a looping clip: element time 0.05 and
                // target 9.95 of a 10s file are 0.1s apart, not 9.9s.
                let drift = Math.abs(audioElement.currentTime - targetAudioTime);
                if (audioElement.loop && isFinite(srcDuration) && srcDuration > 0) {
                    drift = Math.min(drift, srcDuration - drift);
                }
                if (drift > 0.2) {
                    audioElement.currentTime = targetAudioTime;
                }

                // Sync volume from Runtime mutations while playing
                if (sceneObject.props.volume !== undefined) {
                    const currentVol = Math.max(0, Math.min(1, sceneObject.props.volume));
                    if (Math.abs(audioElement.volume - currentVol) > 0.01) {
                        audioElement.volume = currentVol;
                    }
                }
                const isMuted = sceneObject.props.muted ?? false;
                if (audioElement.muted !== isMuted) {
                    audioElement.muted = isMuted;
                }

                // Check the element's real state: it pauses itself when the
                // source ends, so a local flag would go stale on timeline loop.
                if (audioElement.paused) {
                    audioElement.play().catch(e => console.warn('[AudioObject] Playback failed:', e));
                }
            } else {
                if (!audioElement.paused) {
                    audioElement.pause();
                }
            }

            frameId = requestAnimationFrame(checkPlayback);
        };

        if (isPlaying) {
            frameId = requestAnimationFrame(checkPlayback);
        } else {
            audioElement.pause();
        }

        return () => {
            cancelAnimationFrame(frameId);
            audioElement.pause();
        };
    }, [audioElement, isPlaying, props.mediaDelay, props.audioDelay, props.mediaStopAt, props.audioStopAt, props.mediaStartOffset]);

    // Loaded above the early return below: a hook called after it would run in
    // edit mode and not in preview, so toggling modes changes this component's
    // hook count and React throws mid-render.
    //
    // Imported rather than addressed as `/src/assets/…`, which is a route the
    // dev server answers and the bundle has no equivalent for — so the icon was
    // there while developing and missing from every packaged build.
    const [audioIcon] = useImage(missing ? AudioMissingIcon : AudioIcon);

    if (editorMode === 'preview') return null;

    return (
        <Image
            {...commonProps}
            name={`${commonProps.name || ''} editor-audio-icon`.trim()}
            width={100}
            height={100}
            offsetX={100 / 2}
            offsetY={100 / 2}
            image={audioIcon}
            opacity={props.opacity !== undefined ? props.opacity : 1}
        />
    );
}

