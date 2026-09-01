/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type Runtime from './Runtime';
import type { ObjectProps, SceneObject } from './Types';
import Konva from 'konva';
import { getShapePaths, multiPointsToSVGPath, getCombinedShapeBounds } from '@/lib/shape/shape';
import { authoredDimension, getObjectSizeFromProps } from '@/lib/spatial/objectSize';

/** The box a node is given when the object declares no size and has none to measure. */
const DEFAULT_NODE_SIZE = 100;
import { getMorphTargetPaths } from '@/lib/shape/morphHelper';
import { useEditorStore } from '@/stores/editorStore';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { getActiveBackdropBlur, getActiveBlur } from '@/lib/core/blurHelper';
import { getFillProps } from '@/lib/core/colorHelper';
import { invalidateSelfRect, remeasureText, toCompositeOperation } from '@/lib/interaction/konvaHelpers';
import { renderedText } from '@/lib/text/textCase';
import {
    EMPTY_TEXT_ANIMATIONS,
    TEXT_ANIM_ATTR,
    clearCharRenderFunc,
    createCharRenderFunc,
} from '@/lib/text/textCharRender';
import { loadTextFont } from '@/lib/text/fontLoader';
import { isVisibleInMode } from '@/lib/scene/visibility';
import { MOTION_SMEAR_ATTR } from '@/lib/animation/motionBlurRender';
import { PERSPECTIVE_ATTR, ROTATE_X_ATTR, ROTATE_Y_ATTR, TILT_ANCHOR_ATTR, WARP_ATTR } from '@/lib/spatial/perspectiveRender';
import { tiltAnchorOffset } from '@/lib/spatial/anchorPoint';
import { groupWarp } from '@/lib/spatial/groupPerspective';
import { DEFAULT_PERSPECTIVE } from '@/lib/spatial/perspective3d';
import { getEllipseRadii } from '@/lib/shape/ellipse';
import { groupScaleX, groupScaleY } from '@/lib/spatial/groupTransform';

/** Payload of Runtime's `object:updated` event. */
interface ObjectUpdatedPayload {
    id: string;
    object: SceneObject;
    changes: Partial<ObjectProps>;
}

/** Smallest dimension a transform may bake in, matching TransformControls. */
const MIN_BAKED_SIZE = 1;

/**
 * A node scale that is safe to bake into a concrete dimension.
 *
 * Konva hands back a negative scale for a flipped node and can briefly produce
 * a non-finite one when a transform passes through zero extent. Either value
 * written into a size prop corrupts the object permanently — a NaN width never
 * recovers, because every later measurement derives from it.
 */
function safeScale(scale: number): number {
    if (!Number.isFinite(scale) || scale === 0) return 1;
    return Math.abs(scale);
}

/** A baked dimension that will not poison every later measurement of the object. */
function safeSize(size: number): number {
    if (!Number.isFinite(size)) return MIN_BAKED_SIZE;
    return Math.max(MIN_BAKED_SIZE, size);
}

/**
 * A number the renderer can use, or the fallback.
 *
 * `safeScale` and `safeSize` above guard the outbound direction — what a
 * gesture writes back into the document. The inbound direction guarded nothing,
 * so a non-finite value already in the document went straight onto the node.
 *
 * That is not a wrong position but an absent one: Konva stores it, and
 * `getClientRect` then returns NaN, which marquee selection, snapping and the
 * transformer all read. The object becomes unselectable — so the user who would
 * fix the value cannot reach it.
 *
 * The fallback rather than skipping the write, so the object stays on screen and
 * stays selectable. The next evaluation overwrites it either way, so a value
 * repaired in the properties panel takes effect on the following frame.
 */
function finiteOr(value: number | undefined, fallback: number): number {
    return Number.isFinite(value) ? (value as number) : fallback;
}

/**
 * EditorSyncManager
 * Handles bidirectional synchronization between Konva shapes and Runtime objects
 */
export class EditorSyncManager {
    private runtime: Runtime;
    /**
     * Whatever holds the scene's nodes.
     *
     * A `Container` rather than a `Layer`: a scene is drawn inside a group that
     * places it on the workspace, so the nodes this manager mutates hang off
     * that group and not off the layer directly.
     */
    private konvaContainer: Konva.Container;
    /** Konva.Node, not Shape: a group is a container, and it registers here too. */
    private shapeMap: Map<string, Konva.Node>;

    constructor(runtime: Runtime, konvaContainer: Konva.Container) {
        this.runtime = runtime;
        this.konvaContainer = konvaContainer;
        this.shapeMap = new Map();
    }

    registerShape(id: string, shape: Konva.Node): void {
        this.shapeMap.set(id, shape);
    }

    getShape(id: string): Konva.Node | undefined {
        return this.shapeMap.get(id);
    }

    /**
     * Unregister a shape by ID (called when its object is removed)
     */
    unregisterShape(id: string): void {
        this.shapeMap.delete(id);
    }

    /**
     * Sync from Konva shape to Runtime object
     * Called when user transforms a shape in the editor
     * Note: Konva uses center-based positioning (with offset), Runtime uses top-left
     */
    syncToRuntime(node: Konva.Node, refresh: boolean = true): void {
        const id = node.id();
        const sceneObject = this.runtime.getObject(id);

        if (!sceneObject) {
            console.warn('[EditorSyncManager] Object not found:', id);
            return;
        }

        if (sceneObject.type === 'group') {
            this.syncGroupToRuntime(sceneObject, node);
            return;
        }

        // Everything past this point reads geometry only a Shape has, and the
        // one container kind that can reach here was handled above.
        const konvaShape = node as Konva.Shape;

        const x = konvaShape.x();
        const y = konvaShape.y();
        const rotation = konvaShape.rotation();
        const scaleX = safeScale(konvaShape.scaleX());
        const scaleY = safeScale(konvaShape.scaleY());
        const opacity = konvaShape.opacity();

        // A node whose position went non-finite cannot be written back: doing so
        // would move the object somewhere it can never be selected from again.
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
            console.warn('[EditorSyncManager] Ignoring non-finite position for', id);
            return;
        }

        // Not rounded. A skew arrives as a stream of small increments, and
        // rounding each one to a whole degree swallows anything below half a
        // degree — the same thing that used to tear a shape's outline while it
        // was being resized. Rounding is for values a person types.
        const skewX = Math.atan(konvaShape.skewX()) * 180 / Math.PI;
        const skewY = Math.atan(konvaShape.skewY()) * 180 / Math.PI;

        // Konva x,y already sit at the object's center because of the offset, so they map across directly.
        //
        // A drag never reaches here: it is a displacement, and it goes through
        // `Runtime.translateObject` so that the animation moves with the object
        // instead of a frame of it being written into the document. What is
        // left is the transform gesture, where the transformer expresses a
        // rotation as a rotation plus a compensating position and both have to
        // arrive together.
        const updates: Partial<ObjectProps> = {
            x,
            y,
            rotate: rotation,
            opacity,
            skewX,
            skewY,
        };

        // Transform scale is baked into concrete dimensions and then reset, so the
        // stored props stay in real units rather than accumulating a scale factor.
        // The node's scale already includes `props.scale`, so the baked dimension is
        // the full effective one and `scale` has to be reset alongside it — leaving it
        // in place would re-apply the old factor on the next sync and compound the
        // size on every pointer move.
        if (sceneObject.type === 'box') {
            const baseWidth = konvaShape.width();
            const baseHeight = konvaShape.height();

            updates.width = safeSize(baseWidth * scaleX);
            updates.height = safeSize(baseHeight * scaleY);
            updates.scale = 1;

            konvaShape.scaleX(1);
            konvaShape.scaleY(1);

            konvaShape.offsetX(updates.width / 2);
            konvaShape.offsetY(updates.height / 2);
        } else if (sceneObject.type === 'circle') {
            const ellipse = konvaShape as Konva.Ellipse;

            // Each axis is baked independently. Deriving a single diameter from
            // scaleX alone is what made a side handle spring back: the vertical
            // half of the resize had nowhere to be stored.
            updates.width = safeSize(ellipse.radiusX() * 2 * scaleX);
            updates.height = safeSize(ellipse.radiusY() * 2 * scaleY);
            // Kept in step for anything still reading the legacy single size.
            updates.size = updates.width;
            updates.scale = 1;

            konvaShape.scaleX(1);
            konvaShape.scaleY(1);
        } else if (sceneObject.type === 'text' || sceneObject.type === 'image' || sceneObject.type === 'svg' || sceneObject.type === 'video') {
            const baseWidth = konvaShape.width();
            const baseHeight = konvaShape.height();

            updates.width = safeSize(baseWidth * scaleX);
            updates.height = safeSize(baseHeight * scaleY);
            updates.scale = 1;

            konvaShape.scaleX(1);
            konvaShape.scaleY(1);

            // Manually resizing text breaks auto-layout, matching Figma/Canva behaviour.
            if (sceneObject.type === 'text' && (scaleX !== 1 || scaleY !== 1)) {
                updates.autoResize = 'none';
            }

            konvaShape.offsetX(updates.width / 2);
            konvaShape.offsetY(updates.height / 2);
        } else if (sceneObject.type === 'shape') {
            // Scale path points non-uniformly so shapes resize like boxes:
            // dragging a side handle stretches only that axis.
            //
            // Points stay fractional here. A resize arrives as many small scale factors,
            // and rounding each one swallows sub-pixel growth on small coordinates while
            // keeping it on large ones, which tears the outline and makes the handles
            // stick and then jump. Rounding happens when a point is edited by hand.
            if (scaleX !== 1 || scaleY !== 1) {
                const paths = getShapePaths(sceneObject.props);
                const scaledPaths = paths.map(p => ({
                    ...p,
                    pathPoints: (p.pathPoints || []).map(pt => ({
                        ...pt,
                        x: pt.x * scaleX,
                        y: pt.y * scaleY,
                        cp1: pt.cp1 ? { x: pt.cp1.x * scaleX, y: pt.cp1.y * scaleY } : undefined,
                        cp2: pt.cp2 ? { x: pt.cp2.x * scaleX, y: pt.cp2.y * scaleY } : undefined,
                    })),
                }));
                const newBounds = getCombinedShapeBounds(scaledPaths);
                updates.paths = scaledPaths;
                updates.pathPoints = scaledPaths[0]?.pathPoints || [];
                updates.width = newBounds.width;
                updates.height = newBounds.height;
                updates.scale = 1;
                konvaShape.scaleX(1);
                konvaShape.scaleY(1);
            } else {
                const paths = getShapePaths(sceneObject.props);
                const bounds = getCombinedShapeBounds(paths);
                updates.width = bounds.width;
                updates.height = bounds.height;
            }

            konvaShape.offsetX(0);
            konvaShape.offsetY(0);
        } else if (scaleX !== 1 || scaleY !== 1) {
            updates.scale = (scaleX + scaleY) / 2;
        }

        // Written to the frame alone, never to the document.
        //
        // A gesture reads its values off the Konva node, and while an animation
        // is running those are that animation's output rather than the object
        // as authored — so committing them here would write a frame of
        // animation into the project. What the gesture *changed* is worked out
        // when it ends, by comparing against where it began, and applied
        // through `Runtime.transformObject`, which carries the change into the
        // animation as well so the object stays under the pointer.
        this.runtime.update(sceneObject, updates, true);
        if (refresh) {
            useRuntimeStore.getState().refreshObjects();
        }
    }

    /**
     * Folds a transformed group node back into its object.
     *
     * Nothing is baked. Every other type resets the node's scale and bakes the
     * factor into concrete dimensions, because a stored scale would compound on
     * the next sync; a group has no dimensions to bake into, so it keeps the
     * scale and the node keeps it too.
     *
     * The pivot is recentred at the same time. A transformer expresses a
     * rotation as rotation plus a compensating position and never touches the
     * offset, so afterwards the stored pivot no longer describes the point the
     * group visibly turns about — and a later rotation animation would swing
     * around somewhere the user never chose.
     */
    private syncGroupToRuntime(sceneObject: SceneObject, node: Konva.Node): void {
        const x = node.x();
        const y = node.y();
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
            console.warn('[EditorSyncManager] Ignoring non-finite group position for', sceneObject.id);
            return;
        }

        const scaleX = safeScale(node.scaleX());
        const scaleY = safeScale(node.scaleY());
        // The frame only, for the reason given in `syncToRuntime`.
        this.runtime.update(sceneObject, {
            x,
            y,
            pivotX: node.offsetX(),
            pivotY: node.offsetY(),
            rotate: node.rotation(),
            scaleX,
            scaleY,
            scale: scaleX === scaleY ? scaleX : sceneObject.props.scale ?? 1,
            opacity: node.opacity(),
        }, true);
    }

    /**
     * Keeps the per-glyph renderer, and this frame's animations, on a text node.
     *
     * Attached for as long as the object owns a text animation, not only while
     * one is in flight. Konva's per-character path advances by summed per-glyph
     * widths where the whole-line path lets the browser shape the run with
     * kerning, and the two differ by fractions of a pixel per pair — so toggling
     * between them mid-timeline would shift every glyph at the instant an
     * animation starts and again when it ends. A text object with no text
     * animation is left on the stock path and renders exactly as it always did.
     */
    private syncCharRenderer(sceneObject: SceneObject, node: Konva.Text): void {
        const animated = this.runtime
            .getObjectAnimations(sceneObject.id)
            .some(anim => !!anim.textAnim);

        if (!animated) {
            if (node.charRenderFunc()) clearCharRenderFunc(node);
            return;
        }

        // Only when absent: a fresh closure per sync would throw away the
        // memoised unit map sixty times a second.
        if (!node.charRenderFunc()) node.charRenderFunc(createCharRenderFunc(node));
        node.setAttr(TEXT_ANIM_ATTR, sceneObject.props.textAnimations ?? EMPTY_TEXT_ANIMATIONS);
    }

    /** Projects a group's transform onto its container node. */
    private syncGroupFromRuntime(sceneObject: SceneObject, node: Konva.Node): void {
        const { props } = sceneObject;

        node.x(finiteOr(props.x, 0));
        node.y(finiteOr(props.y, 0));
        node.offsetX(finiteOr(props.pivotX ?? props.x, 0));
        node.offsetY(finiteOr(props.pivotY ?? props.y, 0));
        node.rotation(finiteOr(props.rotate, 0));
        node.scaleX(finiteOr(groupScaleX(props), 1));
        node.scaleY(finiteOr(groupScaleY(props), 1));
        // Set here too: this branch returns before the shared sync below, so a
        // group left out of it kept whatever mode it was first rendered with and
        // never followed an edit or an animation.
        node.globalCompositeOperation(toCompositeOperation(props.blendMode));
        node.opacity(finiteOr(props.opacity, 1));
        node.visible(isVisibleInMode(props, useEditorStore.getState().editorMode));
        // A group has no drawing of its own to smear, so the members read this
        // off their ancestors and each draws its own streak.
        node.setAttr(MOTION_SMEAR_ATTR, props.motionSmear);
        // And it has no drawing of its own to tilt either, so the tilt goes out
        // as a matrix its descendants fold into their own draws. Written here as
        // well as from React because this is the path that runs while an
        // animation drives the angles and React does not re-render.
        //
        // The pivot is measured from members' resting coordinates, so an
        // animation moving a member cannot drag the vanishing point after it.
        node.setAttr(
            WARP_ATTR,
            groupWarp(useRuntimeStore.getState().objects, sceneObject) ?? undefined,
        );
        node.getLayer()?.batchDraw();
    }

    /**
     * Sync from Runtime object to Konva shape
     * Called when Runtime updates an object (e.g., during animation)
     * Note: Runtime uses top-left positioning, Konva uses center-based (with offset)
     */
    syncFromRuntime(target: SceneObject | ObjectUpdatedPayload, redraw: boolean = true): void {
            const sceneObject: SceneObject | null = 'object' in target ? target.object : target;
            if (!sceneObject || !sceneObject.id || !sceneObject.props) {
                return;
            }

            const node = this.shapeMap.get(sceneObject.id);

            if (!node) {
                return; // Shape not registered yet
            }

            if (sceneObject.type === 'group') {
                this.syncGroupFromRuntime(sceneObject, node);
                return;
            }

            // A Konva.Group has no fill, stroke or shadow accessors, so the
            // branch above must return before any of them are reached.
            const konvaShape = node as Konva.Shape;
            const { props } = sceneObject;

            konvaShape.x(finiteOr(props.x, 0));
            konvaShape.y(finiteOr(props.y, 0));

            if (props.rotate !== undefined) {
                konvaShape.rotation(finiteOr(props.rotate, 0));
            }

            // Skew is authored in degrees; `Math.tan` of a non-finite angle is
            // NaN, so the guard has to sit on the value rather than on the result.
            if (props.skewX !== undefined) konvaShape.skewX(Math.tan(finiteOr(props.skewX, 0) * Math.PI / 180));
            if (props.skewY !== undefined) konvaShape.skewY(Math.tan(finiteOr(props.skewY, 0) * Math.PI / 180));
            konvaShape.globalCompositeOperation(toCompositeOperation(props.blendMode));

            konvaShape.opacity(finiteOr(props.opacity, 1));

            // Both switches, every time. `display` is effectively always set, so
            // keying off it alone used to re-show anything the scene panel's eye had
            // hidden the moment an animation ticked an update through here.
            konvaShape.visible(isVisibleInMode(props, useEditorStore.getState().editorMode));

            const objectStroke = props.stroke ? props.strokeColor || '#000000' : undefined;
            const objectStrokeWidth = props.stroke ? (props.strokeWidth !== undefined ? props.strokeWidth : 1) : 0;
            konvaShape.stroke(objectStroke);
            konvaShape.strokeWidth(objectStrokeWidth);

            // Image, svg and video draw their own shadow in sceneFunc so it can follow the media's alpha.
            const isMedia = sceneObject.type === 'image' || sceneObject.type === 'svg' || sceneObject.type === 'video';
            konvaShape.shadowColor((!isMedia && props.shadow) ? (props.shadowColor || 'rgba(0,0,0,0.5)') : undefined);
            konvaShape.shadowBlur((!isMedia && props.shadow) ? (props.shadowBlur !== undefined ? props.shadowBlur : 5) : 0);
            konvaShape.shadowOffsetX((!isMedia && props.shadow) ? (props.shadowOffsetX || 0) : 0);
            konvaShape.shadowOffsetY((!isMedia && props.shadow) ? (props.shadowOffsetY || 0) : 0);
            konvaShape.shadowOpacity((!isMedia && props.shadow) ? (props.shadowOpacity ?? 1) : 0);

            const blurVal = getActiveBlur(props);
            const backdropBlurVal = getActiveBackdropBlur(props);
            const isCenterOrigin = sceneObject.type === 'shape' || sceneObject.type === 'circle';
            let w = authoredDimension(props.width, props.size, DEFAULT_NODE_SIZE);
            let h = authoredDimension(props.height, props.size, DEFAULT_NODE_SIZE);
            let shapeBounds = undefined;
            if (sceneObject.type === 'shape') {
                const morphEditingAnimId = useEditorStore.getState().morphEditingAnimId;
                const stagedPaths = useEditorStore.getState().stagedProps.paths;
                const animations = useRuntimeStore.getState().animations;
                let paths = getShapePaths(props);
                if (morphEditingAnimId) {
                    paths = getMorphTargetPaths(sceneObject, morphEditingAnimId, stagedPaths, animations);
                }
                shapeBounds = getCombinedShapeBounds(paths);
                w = authoredDimension(props.width, shapeBounds.width, DEFAULT_NODE_SIZE);
                h = authoredDimension(props.height, shapeBounds.height, DEFAULT_NODE_SIZE);
            }
            const fillProps = getFillProps(props, w, h, isCenterOrigin, sceneObject.type, shapeBounds);
            konvaShape.setAttrs(fillProps);

            konvaShape.setAttr('_cornerRadius', props.cornerRadius || 0);
            konvaShape.setAttr('_blur', blurVal);
            konvaShape.setAttr('_backdropBlur', backdropBlurVal);
            konvaShape.setAttr(MOTION_SMEAR_ATTR, props.motionSmear);

            // The 3D tilt reaches the scene function as node attributes, the way
            // the blurs and the smear do, because this is the path that runs
            // when React does not: playback, scrubbing and export all drive the
            // node from here and never re-render the component that owns it.
            //
            // Gated on the switch rather than on the angles, so turning 3D off
            // returns the object to flat while the angles wait where they were.
            const tilted = props.perspectiveEnabled === true;
            konvaShape.setAttr(ROTATE_X_ATTR, tilted ? finiteOr(props.rotateX, 0) : 0);
            konvaShape.setAttr(ROTATE_Y_ATTR, tilted ? finiteOr(props.rotateY, 0) : 0);
            konvaShape.setAttr(PERSPECTIVE_ATTR, finiteOr(props.perspective, DEFAULT_PERSPECTIVE));
            // Must agree with the React write in `EditorObject`: both reach the
            // same node, and whichever ran last is what the next draw uses.
            konvaShape.setAttr(
                TILT_ANCHOR_ATTR,
                tiltAnchorOffset(sceneObject.type, props, getObjectSizeFromProps),
            );

            if (sceneObject.type === 'box') {
                const rect = konvaShape as Konva.Rect;
                // Finite rather than truthy: a box resized to exactly zero read
                // as an absent width, and the node kept the previous frame's
                // size — while the truthiness test was also the only thing
                // keeping a NaN width off the node, so it has to stay a test.
                if (Number.isFinite(props.width)) {
                    const width = props.width as number;
                    rect.width(width);
                    rect.offsetX(width / 2);
                }
                if (Number.isFinite(props.height)) {
                    const height = props.height as number;
                    rect.height(height);
                    rect.offsetY(height / 2);
                }

                // Always written, so a scale left on the node by a transform cannot
                // survive into the next sync and multiply the baked size again.
                rect.scaleX(props.scale ?? 1);
                rect.scaleY(props.scale ?? 1);

                rect.cornerRadius(props.cornerRadius || 0);
            } else if (sceneObject.type === 'circle') {
                const ellipse = konvaShape as Konva.Ellipse;
                const radii = getEllipseRadii(props);
                ellipse.radiusX(radii.radiusX);
                ellipse.radiusY(radii.radiusY);
                ellipse.scaleX(props.scale ?? 1);
                ellipse.scaleY(props.scale ?? 1);
            } else if (sceneObject.type === 'text' || sceneObject.type === 'image' || sceneObject.type === 'svg' || sceneObject.type === 'video' || sceneObject.type === 'shape') {
                // Konva.Text is the widest of the node classes reaching this branch;
                // only the text()/font members are used behind `type === 'text'` guards.
                const rect = konvaShape as Konva.Text;

                if (sceneObject.type === 'text') {
                    loadTextFont(props.fontFamily, props.fontWeight);
                    rect.text(renderedText(props));
                    this.syncCharRenderer(sceneObject, rect);
                    if (props.fontSize) rect.fontSize(props.fontSize);
                    if (props.fontFamily) rect.fontFamily(props.fontFamily);
                    rect.fontStyle(String(props.fontWeight || '400'));
                    rect.align(props.textAlign || 'left');
                    rect.verticalAlign(props.verticalAlign || 'top');
                    rect.letterSpacing(props.letterSpacing || 0);
                    rect.lineHeight(props.lineHeight || 1.2);

                    rect.fillAfterStrokeEnabled(true);
                    rect.lineJoin('round');
                    rect.strokeScaleEnabled(false);
                    // Always set a fill, otherwise fillAfterStroke has nothing to draw on top
                    rect.fill(props.textColor || props.color || '#ffffff');
                }

                const autoResize = props.autoResize || 'both';
                if (sceneObject.type === 'text') {
                    // setAttr('width', undefined) clears the fixed dimension so Konva
                    // re-measures from content; width(undefined) is not typed.
                    if (autoResize === 'both') {
                        rect.setAttr('width', undefined);
                        rect.setAttr('height', undefined);
                        rect.wrap('none');
                    } else if (autoResize === 'horizontal') {
                        rect.setAttr('width', undefined);
                        rect.height(props.height || 50);
                        rect.wrap('none');
                    } else if (autoResize === 'vertical') {
                        rect.width(props.width || 200);
                        rect.setAttr('height', undefined);
                        rect.wrap('word');
                    } else {
                        rect.width(props.width || 200);
                        rect.height(props.height || 50);
                        rect.wrap('word');
                    }

                    // The font in use may have finished loading since the last layout
                    // pass, so remeasure before the offsets are taken from width/height.
                    remeasureText(rect);
                } else {
                    if (sceneObject.type !== 'shape') {
                        // Finite rather than truthy, for the reason the box branch gives.
                        if (Number.isFinite(props.width)) rect.width(props.width as number);
                        if (Number.isFinite(props.height)) rect.height(props.height as number);
                    }

                    // Store cornerRadius and blur as Konva node attrs so sceneFunc can read latest values
                    konvaShape.setAttr('_cornerRadius', props.cornerRadius || 0);
                    konvaShape.setAttr('_blur', getActiveBlur(props));

                    if (sceneObject.type === 'shape') {
                        const morphEditingAnimId = useEditorStore.getState().morphEditingAnimId;
                        const stagedPaths = useEditorStore.getState().stagedProps.paths;
                        const animations = useRuntimeStore.getState().animations;
                        let paths = getShapePaths(props);
                        if (morphEditingAnimId) {
                            paths = getMorphTargetPaths(sceneObject, morphEditingAnimId, stagedPaths, animations);
                        }
                        const svgPath = multiPointsToSVGPath(paths);
                        if (svgPath) {
                            invalidateSelfRect(konvaShape);
                            (konvaShape as Konva.Path).data(svgPath);
                            invalidateSelfRect(konvaShape);
                        }
                    }
                }

                // Shapes keep a (0, 0) origin; every other node type is centre-origin.
                if (sceneObject.type === 'shape') {
                    rect.offsetX(0);
                    rect.offsetY(0);
                } else {
                    rect.offsetX(rect.width() / 2);
                    rect.offsetY(rect.height() / 2);
                }

                const baseScale = props.scale ?? 1;
                rect.scaleX(baseScale);
                rect.scaleY(baseScale);
            } else if (props.scale !== undefined) {
                konvaShape.scaleX(props.scale);
                konvaShape.scaleY(props.scale);
            }

            // Reached through the node rather than held directly: the
            // container is a group, and only the layer above it can redraw.
            if (redraw) {
                this.redrawLayer();
            }
    }

    private redrawLayer(): void {
        const layer = typeof this.konvaContainer?.getLayer === 'function'
            ? this.konvaContainer.getLayer()
            : null;
        if (layer?.batchDraw) {
            layer.batchDraw();
        } else {
            (this.konvaContainer as unknown as { batchDraw?: () => void })?.batchDraw?.();
        }
    }

    /**
     * Syncs every object of the active scene onto its Konva node, and forgets
     * the nodes of whatever scene was showing before.
     *
     * Leaving a scene removes no object, so nothing announces that its nodes
     * are gone — `object:removed` is the only thing that evicts a registration,
     * and a scene switch emits none. The registration then outlives the React
     * unmount that destroyed the node, pinning the node and the decoded bitmap
     * its `image` attribute holds for the life of this manager, which is the
     * life of the window. Pruning here is what gives that memory back.
     *
     * Safe to prune on this exact call: it runs on `scene:load`, before React
     * has mounted the incoming scene's nodes, so what it drops is the outgoing
     * scene and the incoming registrations arrive after it.
     */
    syncAllFromRuntime(): void {
        const objects = this.runtime.getAllObjects();

        const live = new Set(objects.map(obj => obj.id));
        for (const id of this.shapeMap.keys()) {
            if (!live.has(id)) this.shapeMap.delete(id);
        }

        objects.forEach(obj => this.syncFromRuntime(obj, false));
        this.redrawLayer();
    }

    destroy(): void {
        this.shapeMap.clear();
    }
}
