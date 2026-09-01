/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useRef } from 'react';
import { Group, Line, Circle, Arrow } from 'react-konva';
import type Konva from 'konva';
import { useEditorStore } from '@/stores/editorStore';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { hasTiltedAncestor } from '@/lib/spatial/groupPerspective';
import { useActiveScene } from '@/stores/runtimeStore';
import { sceneDimensions } from '@/lib/scene/sceneDimensions';
import { objectSpace, parentWorldMatrix } from '@/lib/spatial/objectSpace';
import { useProjectStore } from '@/stores/projectStore';
import { useTimelineStore } from '@/stores/timelineStore';
import { useHistoryStore } from '@/stores/historyStore';
import { UpdateAnimationCommand } from '@/engine/commands/DeleteAnimationCommand';
import { cloneAnimationPatch } from '@/engine/commands/animationUtils';
import { getSnapResults, getSnapBoxes, snapBoundsThrough } from '@/lib/interaction/snapping';
import {
    CONTROL_RADIUS_PX,
    CONTROL_STROKE_PX,
    HANDLE_RADIUS_PX,
    HANDLE_STROKE_PX,
    INDICATOR_RADIUS_PX,
    INDICATOR_STROKE_PX,
} from '@/lib/interaction/handleMetrics';
import { useEscapeClaim } from '@/hooks/useEscapeClaim';
import { guideFrames, guidePathPolyline } from '@/lib/animation/objectPathMotion';
import { sceneDragDelta } from '@/lib/interaction/dragOffset';
import { cubicPointCount, toCubic } from '@/lib/animation/pathInterpolation';
import type { Animation, BezierPoints } from '@/engine/Types';

/** The animation field each kind of motion path stores its points in. */
const PATH_FIELD = {
    direct: 'to',
    waypoints: 'waypoints',
    bezier: 'bezier',
} as const;

/**
 * Writes an animation change without recording it.
 *
 * A drag produces a change per pointer move and the whole drag is one edit, so
 * the moves go straight to the runtime and a single command is recorded when
 * the pointer is released.
 */
function applyAnimationLive(animId: string, updates: Partial<Animation>) {
    const runtime = useRuntimeStore.getState().runtime;
    if (!runtime) return;
    runtime.updateAnimation(animId, updates);
    useRuntimeStore.getState().refreshAnimations();
    useTimelineStore.getState().syncAnimations(runtime.getAllAnimations());
}

export const AnimationPathEditor = ({ stageScale = 1 }: { stageScale?: number }) => {
    const animationPanelOpen = useEditorStore(s => s.animationPanelOpen);
    const stagedAnimType = useEditorStore(s => s.stagedAnimType);
    const moveSubType = useEditorStore(s => s.moveSubType);
    const stagedObjectPath = useEditorStore(s => s.stagedObjectPath);
    const stagedPoints = useEditorStore(s => s.stagedPoints);
    const updateStagedPoint = useEditorStore(s => s.updateStagedPoint);
    const selectedIds = useEditorStore(s => s.selectedIds);
    const setSnapGuides = useEditorStore(s => s.setSnapGuides);
    const clearSnapGuides = useEditorStore(s => s.clearSnapGuides);
    const pathEditingAnimId = useEditorStore(s => s.pathEditingAnimId);
    const dragOffset = useEditorStore(s => s.dragOffset);
    const objects = useRuntimeStore(s => s.objects);
    const animations = useRuntimeStore(s => s.animations);
    const projectSettings = useProjectStore(s => s.projectSettings);

    // The animation field, and its value, as they stood when the drag began.
    // Declared before the early returns below so the hook count never changes.
    const gestureRef = useRef<{ animId: string; field: keyof Animation; previous: Partial<Animation> } | null>(null);

    const { width: STAGE_WIDTH, height: STAGE_HEIGHT } = sceneDimensions(useActiveScene());

    /**
     * Escape abandons a drag and puts the animation back.
     *
     * Every pointer move writes the new geometry straight into the runtime, and
     * the undo entry is only recorded on release. A drag interrupted before its
     * release therefore left the runtime holding a path the history knew nothing
     * about — and the next undo restored a state that had never been on screen.
     */
    useEscapeClaim('gesture', () => {
        const gesture = gestureRef.current;
        if (!gesture) return false;
        gestureRef.current = null;

        clearSnapGuides();
        applyAnimationLive(gesture.animId, gesture.previous);
        return true;
    });

    if (!animationPanelOpen || selectedIds.length === 0) return null;

    const selectedObject = objects.find(o => o.id === selectedIds[0]);
    if (!selectedObject) return null;
    if (selectedObject.type === 'audio') return null;
    // Drawn through the affine ancestor chain, which cannot carry a tilt. Under
    // a tilted group the path and its handles would describe a route the object
    // is not going to take.
    if (hasTiltedAncestor(objects, selectedObject.id)) return null;

    // Inverse of the stage zoom: sizes multiplied by this stay constant in screen pixels.
    const hs = 1 / (stageScale || 1);

    /**
     * Everything drawn below is in stage coordinates, and everything stored is
     * in the object's own.
     *
     * They differ the moment the object is inside a group: Konva composes the
     * group's transform for the object itself, but this overlay is a layer
     * above the scene rather than a child of that node, so the composition has
     * to happen here. Drawn without it, a member's path sits at the coordinates
     * it had before the group was last moved.
     */
    const space = objectSpace(objects, selectedObject.id);
    const toStage = (point: { x: number; y: number }) => space.toScene(point);
    const stagePoints = (points: readonly { x: number; y: number }[]) =>
        points.flatMap(point => { const at = toStage(point); return [at.x, at.y]; });

    /**
     * The extents the dragged endpoint is snapped by.
     *
     * Authored rather than evaluated, for the same reason the path itself is
     * drawn from authored props: reading the frame the object is animating
     * through made the snap box grow and shrink as the playhead moved, so where
     * a waypoint landed depended on where the transport happened to be.
     *
     * Through the same measurement every other snap box uses, so the ancestor
     * groups are in it — a member of a group scaled 2x was being snapped with
     * half the extents it covers on screen.
     */
    const authoredProps = selectedObject.baseProps ?? selectedObject.props;
    const objectBounds = snapBoundsThrough(
        selectedObject.type,
        authoredProps,
        parentWorldMatrix(objects, selectedObject.id),
    );
    const halfW = objectBounds.width / 2;
    const halfH = objectBounds.height / 2;

    const objectAnimations = animations.filter(a => a.objId === selectedObject.id);
    const targetAnim = pathEditingAnimId ? objectAnimations.find(a => a.id === pathEditingAnimId) : null;

    let effectiveType = stagedAnimType === 'move' ? moveSubType : stagedAnimType;
    if (targetAnim) {
        const animTypeStr = (targetAnim.type || '').toLowerCase();
        if (animTypeStr === 'move') {
            if (targetAnim.objectPath) {
                effectiveType = 'objectPath';
            } else if (targetAnim.bezier && targetAnim.bezier.length > 0) {
                effectiveType = 'bezier';
            } else if (targetAnim.waypoints && targetAnim.waypoints.length > 0) {
                effectiveType = 'waypoints';
            } else {
                effectiveType = 'direct';
            }
        } else if (animTypeStr === 'direct' || animTypeStr === 'waypoints' || animTypeStr === 'bezier') {
            effectiveType = animTypeStr;
        }
    }

    // The followed outline, drawn as a read-only guide: its points belong to
    // another object and are edited there, so there is nothing here to grab.
    const objectPathSpec = targetAnim
        ? targetAnim.objectPath ?? null
        : effectiveType === 'objectPath' ? stagedObjectPath : null;
    // Through the rider's frame, not the guide's: the engine writes the sampled
    // point straight into the rider's position, so the drawn route has to be
    // read the same way or the overlay and the motion would disagree.
    const objectPathPoints = objectPathSpec
        ? guidePathPolyline(
            objectPathSpec,
            objects.find(o => o.id === objectPathSpec.shapeId),
            guideFrames(objects, objectPathSpec.shapeId, selectedObject.id),
        ).map(toStage)
        : [];

    let startX = selectedObject.baseProps?.x ?? selectedObject.props.x ?? 0;
    let startY = selectedObject.baseProps?.y ?? selectedObject.props.y ?? 0;

    if (targetAnim) {
        // `from` is where the engine actually starts this animation: authored
        // when the user pinned it, and otherwise kept derived off the baseline
        // through every preceding `to`. Drawing from anywhere else made the
        // path disagree with the motion — `initialProps` in particular is a
        // snapshot of the frame the animation was created on, and is refreshed
        // only for the earliest animation on an object.
        if (targetAnim.from?.x !== undefined) {
            startX = targetAnim.from.x;
            startY = targetAnim.from.y ?? startY;
        } else if (targetAnim.initialProps?.x !== undefined) {
            startX = targetAnim.initialProps.x;
            startY = targetAnim.initialProps.y ?? startY;
        } else {
            const animIndex = objectAnimations.findIndex(a => a.id === targetAnim.id);
            if (animIndex > 0) {
                const priorAnims = objectAnimations.slice(0, animIndex);
                const priorWithPos = [...priorAnims].reverse().find(a =>
                    (a.to && (a.to.x !== undefined || a.to.y !== undefined)) ||
                    (a.waypoints && a.waypoints.length > 0) ||
                    (a.bezier && a.bezier.length > 0)
                );
                if (priorWithPos) {
                    if (priorWithPos.to?.x !== undefined) {
                        startX = priorWithPos.to.x;
                        startY = priorWithPos.to.y ?? startY;
                    } else if (priorWithPos.waypoints && priorWithPos.waypoints.length > 0) {
                        const last = priorWithPos.waypoints[priorWithPos.waypoints.length - 1];
                        startX = last.x;
                        startY = last.y;
                    } else if (priorWithPos.bezier && priorWithPos.bezier.length >= 4) {
                        const last = priorWithPos.bezier[3];
                        startX = last.x;
                        startY = last.y;
                    }
                }
            }
        }
    } else {
        const animsSortedByEnd = [...objectAnimations].sort((a, b) => {
            const aEnd = (a.delay || 0) + (a.duration || 0);
            const bEnd = (b.delay || 0) + (b.duration || 0);
            return bEnd - aEnd;
        });
        const animWithTargetPos = animsSortedByEnd.find(a =>
            (a.to && (a.to.x !== undefined || a.to.y !== undefined)) ||
            (a.waypoints && a.waypoints.length > 0) ||
            (a.bezier && a.bezier.length > 0)
        );

        if (animWithTargetPos) {
            if (animWithTargetPos.to && animWithTargetPos.to.x !== undefined) {
                startX = animWithTargetPos.to.x;
                startY = animWithTargetPos.to.y ?? startY;
            } else if (animWithTargetPos.waypoints && animWithTargetPos.waypoints.length > 0) {
                const last = animWithTargetPos.waypoints[animWithTargetPos.waypoints.length - 1];
                startX = last.x;
                startY = last.y;
            } else if (animWithTargetPos.bezier && animWithTargetPos.bezier.length >= 4) {
                const last = animWithTargetPos.bezier[3];
                startX = last.x;
                startY = last.y;
            }
        }
    }

    let activePoints: { x: number; y: number }[] = [];
    if (targetAnim) {
        if (effectiveType === 'direct') {
            activePoints = [{ x: targetAnim.to?.x ?? startX, y: targetAnim.to?.y ?? startY }];
        } else if (effectiveType === 'waypoints') {
            activePoints = targetAnim.waypoints ?? [];
        } else if (effectiveType === 'bezier') {
            activePoints = targetAnim.bezier ?? [];
        }
    } else {
        activePoints = stagedPoints;
    }

    /**
     * How far the object has been dragged since the document last heard about
     * it, which the path has to add to keep up.
     *
     * A drag moves Konva nodes and only reaches the document when it ends, so
     * a path drawn from the document alone sits still until the user lets go.
     * The whole path travels with the object because that is what completing
     * the move does to it: every animation target the object owns is carried
     * along by the same displacement.
     *
     * Staged points are the exception. They are a draft the move does not
     * touch, so they stay where the user put them and the path stretches to
     * reach them — which is exactly where it will be once the drag lands.
     */
    // Nothing at all unless this drag is carrying *this* object. It used to
    // take whatever displacement was published and apply it to whatever
    // `selectedIds[0]` named, which are two different objects the moment a
    // group is grabbed from outside the selection.
    const drag = sceneDragDelta(objects, dragOffset, selectedObject.id);
    const dragX = drag.x;
    const dragY = drag.y;

    const start = toStage({ x: startX, y: startY });
    startX = start.x + dragX;
    startY = start.y + dragY;

    activePoints = activePoints.map(p => {
        const at = toStage(p);
        return targetAnim
            ? { ...p, x: at.x + dragX, y: at.y + dragY }
            : { ...p, x: at.x, y: at.y };
    });

    /**
     * Records where the path stood before this drag.
     *
     * Without it every pointer move was its own history entry, kept tolerable
     * only by a timing heuristic in the store — which split a gesture in two
     * whenever the user paused mid-drag, and merged two gestures into one
     * whenever they did not.
     */
    const handleDragStart = () => {
        if (!targetAnim) {
            // Staged points are a draft that has not become an animation yet;
            // there is nothing on the timeline to revert to.
            gestureRef.current = null;
            return;
        }
        const field = PATH_FIELD[effectiveType as keyof typeof PATH_FIELD] ?? 'to';
        gestureRef.current = {
            animId: targetAnim.id,
            field,
            previous: cloneAnimationPatch({ [field]: targetAnim[field] } as Partial<Animation>),
        };
    };

    const handleDragMove = (index: number, e: Konva.KonvaEventObject<DragEvent>) => {
        const { x, y } = e.target.position();
        const otherPts = activePoints.filter((_, i) => i !== index);
        const isEndPt = index === activePoints.length - 1 || effectiveType === 'direct';

        const { snappedX, snappedY, guides } = getSnapResults(
            x,
            y,
            halfW,
            halfH,
            STAGE_WIDTH,
            STAGE_HEIGHT,
            [{ x: startX, y: startY }, ...otherPts],
            getSnapBoxes([selectedObject.id]),
            isEndPt
        );

        e.target.x(snappedX);
        e.target.y(snappedY);

        // Back into the object's own frame: the handle was dragged across the
        // stage, and an animation target is stored the way the object's
        // position is.
        const stored = space.toLocal({ x: snappedX, y: snappedY });

        if (targetAnim) {
            if (effectiveType === 'direct') {
                applyAnimationLive(targetAnim.id, {
                    to: { ...(targetAnim.to || {}), x: stored.x, y: stored.y }
                });
            } else if (effectiveType === 'waypoints') {
                const newWp = [...(targetAnim.waypoints || [])];
                newWp[index] = { ...newWp[index], x: stored.x, y: stored.y };
                applyAnimationLive(targetAnim.id, { waypoints: newWp });
            } else if (effectiveType === 'bezier') {
                const newBez = [...(targetAnim.bezier || [])];
                newBez[index] = { ...newBez[index], x: stored.x, y: stored.y };
                applyAnimationLive(targetAnim.id, { bezier: newBez as BezierPoints });
            }
        } else {
            updateStagedPoint(index, stored.x, stored.y);
        }

        if (projectSettings.showSnapGuides) {
            setSnapGuides(guides);
        }
    };

    /** Turns the whole drag into the one undo step the user expects. */
    const handleDragEnd = () => {
        clearSnapGuides();

        const gesture = gestureRef.current;
        gestureRef.current = null;
        if (!gesture) return;

        const runtime = useRuntimeStore.getState().runtime;
        const anim = runtime?.getAllAnimations().find(a => a.id === gesture.animId);
        if (!anim) return;

        const landed = { [gesture.field]: anim[gesture.field] } as Partial<Animation>;
        if (JSON.stringify(landed) === JSON.stringify(gesture.previous)) return;

        useHistoryStore.getState().executeCommand(
            new UpdateAnimationCommand(gesture.animId, landed, {
                coalesce: false,
                previousState: gesture.previous,
            })
        );
    };

    const historyAnimations = objectAnimations
        .filter(anim => !targetAnim || anim.id !== targetAnim.id)
        .map(anim => {
            // Kept in the object's own frame until both ends are known: an
            // axis the animation does not set falls back to the start, and
            // mixing a stored value with a stage one would land nowhere.
            const fromX = anim.from?.x ?? anim.initialProps?.x ?? 0;
            const fromY = anim.from?.y ?? anim.initialProps?.y ?? 0;

            // Before the bezier and arrow branches, because an object-path move
            // also stores a target position — a snapshot for chaining, not the
            // journey — and would otherwise be drawn as a straight line to it.
            if (anim.objectPath) {
                const followed = guidePathPolyline(
                    anim.objectPath,
                    objects.find(o => o.id === anim.objectPath?.shapeId),
                    guideFrames(objects, anim.objectPath.shapeId, anim.objId),
                );
                if (followed.length < 2) return null;
                return (
                    <Line
                        key={anim.id}
                        points={stagePoints(followed)}
                        // Cancels the drag displacement the history layer is
                        // wrapped in: the geometry belongs to the guide shape,
                        // so dragging the object being animated does not move it.
                        x={-dragX}
                        y={-dragY}
                        stroke="#64748b"
                        strokeWidth={2.5 * hs}
                        opacity={0.4}
                        lineJoin="round"
                        listening={false}
                    />
                );
            }

            if (anim.bezier) {
                return (
                    <Line
                        key={anim.id}
                        points={stagePoints(anim.bezier)}
                        stroke="#64748b"
                        strokeWidth={2.5 * hs}
                        opacity={0.4}
                        bezier
                        listening={false}
                    />
                );
            } else if (anim.waypoints) {
                return (
                    <Line
                        key={anim.id}
                        points={stagePoints(anim.waypoints)}
                        stroke="#64748b"
                        strokeWidth={2.5 * hs}
                        opacity={0.4}
                        lineJoin="round"
                        listening={false}
                    />
                );
            } else if (anim.to && (anim.to.x !== undefined || anim.to.y !== undefined)) {
                return (
                    <Arrow
                        key={anim.id}
                        points={stagePoints([
                            { x: fromX, y: fromY },
                            { x: anim.to.x ?? fromX, y: anim.to.y ?? fromY },
                        ])}
                        stroke="#64748b"
                        strokeWidth={2.5 * hs}
                        opacity={0.4}
                        pointerLength={10 * hs}
                        pointerWidth={10 * hs}
                        listening={false}
                    />
                );
            }
            return null;
        });

    return (
        // Drawn in authored coordinates, which is what the path is.
        //
        // Shifting it onto the object is tempting and wrong: the gap between
        // where an object is drawn and where it is authored changes on every
        // frame — an animation moving the object is most of it — so an overlay
        // offset by that gap slides around instead of describing a fixed path.
        //
        // The drag displacement added above is a different thing and not that
        // gap: it is an edit the user has already made and the document has
        // not been told about yet, so adding it draws the path where it is
        // about to be rather than where it briefly still is.
        <Group>
            <Group x={dragX} y={dragY}>
                {historyAnimations}
            </Group>

            {(effectiveType === 'direct' || effectiveType === 'waypoints' || effectiveType === 'bezier') && (
                <Circle
                    x={startX}
                    y={startY}
                    radius={INDICATOR_RADIUS_PX * hs}
                    fill="#3b82f6"
                    stroke="#ffffff"
                    strokeWidth={INDICATOR_STROKE_PX * hs}
                    listening={false}
                />
            )}

            {effectiveType === 'objectPath' && objectPathPoints.length > 1 && (
                <>
                    <Line
                        points={objectPathPoints.flatMap(p => [p.x, p.y])}
                        stroke="#8b5cf6"
                        strokeWidth={2.5 * hs}
                        lineJoin="round"
                        lineCap="round"
                        listening={false}
                    />
                    <Circle
                        x={objectPathPoints[0].x}
                        y={objectPathPoints[0].y}
                        radius={INDICATOR_RADIUS_PX * hs}
                        fill="#8b5cf6"
                        stroke="#ffffff"
                        strokeWidth={INDICATOR_STROKE_PX * hs}
                        listening={false}
                    />
                </>
            )}

            {effectiveType === 'direct' && activePoints[0] && (
                <>
                    <Arrow
                        points={[startX, startY, activePoints[0].x, activePoints[0].y]}
                        stroke="#3b82f6"
                        strokeWidth={2.5 * hs}
                        pointerLength={10 * hs}
                        pointerWidth={10 * hs}
                        fill="#3b82f6"
                    />
                    <Circle
                        x={activePoints[0].x}
                        y={activePoints[0].y}
                        radius={HANDLE_RADIUS_PX * hs}
                        fill="#3b82f6"
                        stroke="#ffffff"
                        strokeWidth={HANDLE_STROKE_PX * hs}
                        draggable
                        onDragStart={handleDragStart}
                            onDragMove={(e) => handleDragMove(0, e)}
                        onDragEnd={handleDragEnd}
                        onMouseEnter={(e) => {
                            const container = e.target.getStage()?.container();
                            if (container) container.style.cursor = 'move';
                        }}
                        onMouseLeave={(e) => {
                            const container = e.target.getStage()?.container();
                            if (container) container.style.cursor = 'default';
                        }}
                    />
                </>
            )}

            {effectiveType === 'waypoints' && activePoints.length > 0 && (
                <>
                    <Line
                        points={[...activePoints.flatMap(p => [p.x, p.y])]}
                        stroke="#10b981"
                        strokeWidth={3 * hs}
                        lineJoin="round"
                    />
                    {activePoints.map((p, i) => (
                        <Circle
                            key={i}
                            x={p.x}
                            y={p.y}
                            radius={HANDLE_RADIUS_PX * hs}
                            fill="#10b981"
                            stroke="#ffffff"
                            strokeWidth={HANDLE_STROKE_PX * hs}
                            draggable
                            onDragStart={handleDragStart}
                            onDragMove={(e) => handleDragMove(i, e)}
                            onDragEnd={handleDragEnd}
                            onMouseEnter={(e) => {
                                const container = e.target.getStage()?.container();
                                if (container) container.style.cursor = 'move';
                            }}
                            onMouseLeave={(e) => {
                                const container = e.target.getStage()?.container();
                                if (container) container.style.cursor = 'default';
                            }}
                        />
                    ))}
                </>
            )}

            {effectiveType === 'bezier' && activePoints.length >= 2 && (
                <>
                    <Line
                        // Through the same function the commit uses. Drawn on
                        // its own terms, the three-point case promised a curve
                        // that the commit then threw away.
                        points={(toCubic(activePoints) ?? []).flatMap(p => [p.x, p.y])}
                        stroke="#f59e0b"
                        strokeWidth={3 * hs}
                        bezier
                    />
                    {/* Only the points the curve is built from. Switching a
                        five-point waypoint path to bezier used to leave the
                        last handle drawn as the endpoint and inert, aiming the
                        ghost somewhere the commit would not go. */}
                    {activePoints.slice(0, cubicPointCount(activePoints)).map((p, i, drawn) => {
                        const isEndpoint = i === 0 || i === drawn.length - 1;
                        return (
                            <Circle
                                key={i}
                                x={p.x}
                                y={p.y}
                                radius={(isEndpoint ? HANDLE_RADIUS_PX : CONTROL_RADIUS_PX) * hs}
                                fill={isEndpoint ? "#f59e0b" : "white"}
                                stroke="#f59e0b"
                                strokeWidth={(isEndpoint ? HANDLE_STROKE_PX : CONTROL_STROKE_PX) * hs}
                                draggable
                                onDragStart={handleDragStart}
                                onDragMove={(e) => handleDragMove(i, e)}
                                onDragEnd={handleDragEnd}
                                onMouseEnter={(e) => {
                                    const container = e.target.getStage()?.container();
                                    if (container) container.style.cursor = 'move';
                                }}
                                onMouseLeave={(e) => {
                                    const container = e.target.getStage()?.container();
                                    if (container) container.style.cursor = 'default';
                                }}
                            />
                        );
                    })}
                </>
            )}
        </Group>
    );
};

