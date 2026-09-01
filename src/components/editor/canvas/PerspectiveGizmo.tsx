/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useEffect, useRef, useState } from 'react';
import { Circle, Group, Line } from 'react-konva';
import type Konva from 'konva';
import { useEditorStore } from '@/stores/editorStore';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { useHistoryStore } from '@/stores/historyStore';
import { UpdatePropertyCommand } from '@/engine/commands/UpdatePropertyCommand';
import { objectSpace, ancestorGroupProps } from '@/lib/spatial/objectSpace';
import { applyMatrix, composeGroupMatrix, composeLinearTransform } from '@/lib/spatial/groupTransform';
import { tiltAnchorOffset } from '@/lib/spatial/anchorPoint';
import { getObjectSizeFromProps } from '@/lib/spatial/objectSize';
import { groupTiltPivot } from '@/lib/spatial/groupPerspective';
import { sceneDragDelta } from '@/lib/interaction/dragOffset';
import { useEscapeClaim } from '@/hooks/useEscapeClaim';
import {
    GIZMO_AXES,
    axisProperty,
    edgeOnDelta,
    intoRingFrame,
    ringAngleAt,
    ringBasis,
    ringPoints,
    snapAngle,
    unwrapDelta,
    type GizmoAxis,
    type RingBasis,
} from '@/lib/spatial/perspectiveGizmo';
import { AXIS_COLOUR } from '../property/RotationAxisIcon';
import type { ObjectProps, Point, SceneObject } from '@/engine/Types';

/**
 * The three rings that turn an object in 3D, drawn at its centre.
 *
 * Modelled on `GradientDirectionOverlay`, which is this editor's shape for a
 * draggable canvas control: preview the drag by writing the frame directly, and
 * commit the whole gesture as one command when the pointer comes up. What is
 * different here is the pointer handling. A gradient handle is a Konva node that
 * can be `draggable`, because dragging it *is* moving it; a ring is not moved by
 * its own drag, so the gesture is tracked on the stage instead.
 *
 * Shown only when the object has 3D switched on, so ordinary 2D editing is
 * exactly as it was — the rings would otherwise sit on top of the transformer's
 * handles on every selection.
 */

/** Ring radius and stroke, in screen pixels — editor furniture, not artwork. */
const RADIUS_PX = 46;
const RING_STROKE_PX = 1.6;
const HOVER_STROKE_PX = 2.6;
/** Generous, because a ring is a thin ellipse and its far side is thinner still. */
const RING_GRAB_PX = 11;
const CENTRE_RADIUS_PX = 7;

/** Enough that a ring reads as a curve rather than as a polygon at any zoom. */
const RING_SEGMENTS = 72;

/** Degrees per screen pixel for the centre handle's free turn. */
const TRACKBALL_RATE = 0.45;

/** Namespace for the stage listeners a drag installs, so removing them is exact. */
const EVENT_NS = '.perspectiveGizmo';

/**
 * How far the handles that are not being dragged fade back.
 *
 * They are inert for the length of the gesture — see `listening` below — and a
 * control that cannot be used should not look as though it can.
 */
const IDLE_OPACITY = 0.25;

interface PerspectiveGizmoProps {
    /** Stage scale times zoom — what a screen pixel is worth in scene units. */
    stageScale: number;
}

/** The properties one gesture may write, and what they were when it started. */
type Snapshot = Partial<ObjectProps>;

interface Gesture {
    /** Null for the centre handle, which turns two axes at once. */
    axis: GizmoAxis | null;
    basis: RingBasis | null;
    /** The gizmo's own turn at the grab, frozen — see `intoRingFrame`. */
    frameRotation: number;
    /** Where the pointer was last seen, in the ring frame. */
    last: Point;
    /** The ring angle last seen, or null while the ring is edge-on. */
    lastAngle: number | null;
    /** Degrees turned since the grab, which may pass a whole turn. */
    turned: number;
    start: Snapshot;
    moved: boolean;
    /** Held so the gesture can be taken down from anywhere, an unmount included. */
    stage: Konva.Stage;
    /** The window-level release, which has to be removed by identity. */
    finish: () => void;
}

/**
 * Takes back the stage listeners, the window listener and the cursor.
 *
 * Module level, and handed the gesture rather than reading a ref, so it still
 * works from an unmount — after the component's own nodes have gone and there is
 * no stage left to look up through them. A gesture that outlived its component
 * would leave the canvas listening for moves that no longer mean anything, and
 * the pointer stuck showing a closed hand.
 */
function releaseGesture(gesture: Gesture | null): void {
    if (!gesture) return;
    gesture.stage.off(EVENT_NS);
    gesture.stage.container().style.removeProperty('cursor');
    window.removeEventListener('mouseup', gesture.finish);
}

/** Every rotation between the scene and this object, which the gizmo is drawn through. */
function frameRotationOf(objects: readonly SceneObject[], id: string, own: number): number {
    return ancestorGroupProps(objects, id)
        .reduce((total, group) => total + (group.rotate ?? 0), own);
}

export function PerspectiveGizmo({ stageScale }: PerspectiveGizmoProps) {
    const selectedIds = useEditorStore(s => s.selectedIds);
    const objects = useRuntimeStore(s => s.objects);
    const dragOffset = useEditorStore(s => s.dragOffset);
    const frameRef = useRef<Konva.Group | null>(null);
    const gestureRef = useRef<Gesture | null>(null);
    const [hovered, setHovered] = useState<GizmoAxis | 'centre' | null>(null);
    /** The handle a gesture currently owns, which is then the only live one. */
    const [active, setActive] = useState<GizmoAxis | 'centre' | null>(null);

    /**
     * Escape abandons the turn and puts the object back where it was.
     *
     * Written back the same way the drag wrote it, which restores the object
     * outright: what a drag withholds until release is not the write but the
     * *command*, so an abandoned gesture leaves nothing on the undo stack to
     * step back through. Returning false when nothing is being dragged lets the
     * key fall through to whatever else has claimed it.
     */
    useEscapeClaim('gesture', () => {
        const gesture = gestureRef.current;
        if (!gesture) return false;
        const target = objects.find(o => o.id === selectedIds[0]);
        if (target) useRuntimeStore.getState().updateObject(target, gesture.start);
        endGesture();
        return true;
    });

    // A selection change, an undo or a scene switch can unmount this in the
    // middle of a drag, and the listeners are on the stage rather than on
    // anything React is about to take away.
    useEffect(() => () => releaseGesture(gestureRef.current), []);

    const target = selectedIds.length === 1
        ? objects.find(o => o.id === selectedIds[0])
        : undefined;

    if (!target || !target.props.perspectiveEnabled) return null;

    const props = target.props;
    const rotateX = props.rotateX ?? 0;
    const frameRotation = frameRotationOf(objects, target.id, props.rotate ?? 0);

    // Where the object is drawn, through any groups above it, plus however far a
    // drag in progress has carried it — the placement `AnchorMarker` works out
    // for the same reason: an overlay that ignored either sits where the object
    // used to be.
    //
    // A group turns about the centre of what it holds rather than about its own
    // origin, and that centre is quoted in the group's *child* space, so it takes
    // the group's own matrix before the ancestors'. A leaf turns about its
    // position, which is already in its parent's frame.
    const anchorShiftLocal = tiltAnchorOffset(target.type, props, getObjectSizeFromProps);
    const turnsAbout = target.type === 'group'
        ? applyMatrix(composeGroupMatrix(props), groupTiltPivot(objects, target))
        // A leaf's own origin sits at its position, so the anchor's displacement
        // from that origin is the same vector here as it is in the node's
        // drawing space — before the object's own rotation and scale, which the
        // `frameRotation` group below and `objectSpace` apply in turn.
        : applyMatrix(
            composeLinearTransform(props, { uniformScale: true }),
            anchorShiftLocal,
        );
    const placed = objectSpace(objects, target.id).toScene(
        target.type === 'group'
            ? turnsAbout
            : { x: (props.x ?? 0) + turnsAbout.x, y: (props.y ?? 0) + turnsAbout.y },
    );
    const carried = sceneDragDelta(objects, dragOffset, target.id);

    const radius = RADIUS_PX / stageScale;
    const bases = GIZMO_AXES.map(axis => ringBasis(axis, rotateX, radius));

    function endGesture(): void {
        releaseGesture(gestureRef.current);
        gestureRef.current = null;
        setActive(null);
    }

    /**
     * Shows the turn as it happens.
     *
     * The same route `GradientDirectionOverlay` previews through, and it does
     * reach the document — what is withheld until release is the *command*, so
     * a hundred pointer moves leave one entry on the undo stack rather than a
     * hundred, and an abandoned gesture leaves none.
     */
    function preview(next: Snapshot): void {
        if (target) useRuntimeStore.getState().updateObject(target, next);
    }

    function pointerInRingFrame(rotation: number): Point | null {
        const local = frameRef.current?.getRelativePointerPosition();
        return local ? intoRingFrame(local, rotation) : null;
    }

    function advanceRing(gesture: Gesture, local: Point, shift: boolean): void {
        const basis = gesture.basis;
        if (!basis) return;

        const angle = ringAngleAt(basis, local);
        if (angle === null || gesture.lastAngle === null) {
            // Edge-on: there is no angle to read, so the drag across the ring is
            // measured instead. Kept as an increment so the gesture carries on
            // seamlessly if the ring opens up again as the object turns.
            gesture.turned += edgeOnDelta(basis, gesture.last, local);
        } else {
            gesture.turned += unwrapDelta(gesture.lastAngle, angle);
        }
        gesture.lastAngle = angle;
        gesture.last = local;

        const property = axisProperty(basis.axis);
        const from = (gesture.start[property] as number | undefined) ?? 0;
        const raw = from + gesture.turned;
        preview({ [property]: shift ? snapAngle(raw) : raw });
    }

    function advanceCentre(gesture: Gesture, local: Point, shift: boolean): void {
        // Screen pixels, so the turn runs at the same rate however far the
        // canvas is zoomed in.
        const dx = local.x * stageScale * TRACKBALL_RATE;
        const dy = local.y * stageScale * TRACKBALL_RATE;
        // Push the face right and its right edge goes away; push it down and its
        // top comes forward. Both match what grabbing the object itself would do.
        const nextX = (gesture.start.rotateX ?? 0) - dy;
        const nextY = (gesture.start.rotateY ?? 0) + dx;
        preview({
            rotateX: shift ? snapAngle(nextX) : nextX,
            rotateY: shift ? snapAngle(nextY) : nextY,
        });
    }

    function beginGesture(
        e: Konva.KonvaEventObject<MouseEvent>,
        axis: GizmoAxis | null,
        basis: RingBasis | null,
    ): void {
        // The transformer's border sits under the rings; without this a grab
        // near one would start a resize as well.
        e.cancelBubble = true;
        if (!target || e.evt.button !== 0) return;

        // Before anything is recorded: a gesture with no stage to listen on
        // could never be released, and would sit there swallowing the next one.
        const stage = e.target.getStage();
        if (!stage) return;

        const rotation = frameRotation;
        const local = axis === null
            ? frameRef.current?.getRelativePointerPosition()
            : pointerInRingFrame(rotation);
        if (!local) return;

        const start: Snapshot = axis === null
            ? { rotateX: props.rotateX ?? 0, rotateY: props.rotateY ?? 0 }
            : { [axisProperty(axis)]: props[axisProperty(axis)] ?? 0 };

        const finish = () => {
            const gesture = gestureRef.current;
            if (!gesture) return;
            // A click that turned nothing is not an edit, and committing one
            // would put an undo step on the stack that does nothing when undone.
            if (gesture.moved && target) {
                const after: Snapshot = {};
                for (const key of Object.keys(gesture.start) as (keyof ObjectProps)[]) {
                    (after as Record<string, unknown>)[key] = target.props[key];
                }
                useHistoryStore.getState().executeCommand(
                    // One entry for the whole turn: the frame has been written on
                    // every pointer move, and none of those are edits.
                    new UpdatePropertyCommand(target.id, gesture.start, after, { coalesce: false }),
                );
            }
            endGesture();
        };

        gestureRef.current = {
            axis,
            basis,
            frameRotation: rotation,
            // The centre handle measures from where it was grabbed, so its
            // origin is subtracted out by starting the running total there.
            last: axis === null ? { x: 0, y: 0 } : local,
            lastAngle: basis ? ringAngleAt(basis, local) : null,
            turned: 0,
            start,
            moved: false,
            stage,
            finish,
        };
        // Everything else goes inert for the length of the gesture.
        setActive(axis ?? 'centre');

        const origin = local;
        stage.container().style.cursor = 'grabbing';

        stage.on(`mousemove${EVENT_NS} touchmove${EVENT_NS}`, (event: Konva.KonvaEventObject<MouseEvent>) => {
            const gesture = gestureRef.current;
            if (!gesture) return;
            const shift = event.evt instanceof MouseEvent ? event.evt.shiftKey : false;

            if (gesture.axis === null) {
                const now = frameRef.current?.getRelativePointerPosition();
                if (!now) return;
                gesture.moved = true;
                advanceCentre(gesture, { x: now.x - origin.x, y: now.y - origin.y }, shift);
                return;
            }

            const now = pointerInRingFrame(gesture.frameRotation);
            if (!now) return;
            gesture.moved = true;
            advanceRing(gesture, now, shift);
        });

        stage.on(`mouseup${EVENT_NS} touchend${EVENT_NS}`, finish);
        // A release outside the canvas never reaches the stage, and the gesture
        // would carry on following the pointer with the button up. Removed by
        // identity in `releaseGesture` rather than left to fire once, so an
        // unmount mid-drag does not leave it waiting on the window.
        window.addEventListener('mouseup', finish);
    }

    const hoverCursor = (axis: GizmoAxis | 'centre' | null) => (e: Konva.KonvaEventObject<MouseEvent>) => {
        // A gesture owns the pointer outright. Without this the dragged ring
        // hands the highlight away the moment the pointer leaves it, and the
        // cursor reverts halfway through the turn.
        if (gestureRef.current) return;
        setHovered(axis);
        const container = e.target.getStage()?.container();
        if (!container) return;
        if (axis) container.style.cursor = 'grab';
        else container.style.removeProperty('cursor');
    };

    /**
     * Which handle the pointer is talking to.
     *
     * The one a gesture holds, if there is one, and only then whatever is being
     * hovered. Dragging a ring must not let the pointer passing over another one
     * light it up, and `listening` below stops the other rings answering at all —
     * a grab that crossed the Z ring on its way round the X ring used to change
     * which control looked live under the user's own hand.
     */
    const engaged = active ?? hovered;
    const isLive = (handle: GizmoAxis | 'centre') => active === null || active === handle;

    return (
        <Group ref={frameRef} x={placed.x + carried.x} y={placed.y + carried.y}>
            {/* Turned with the object so the rings lie along the axes the user
                can see. The pointer is read from the group above, which is not
                turned — see `intoRingFrame` for why the Z ring needs that. */}
            <Group rotation={frameRotation}>
                {bases.map(basis => (
                    <Line
                        key={basis.axis}
                        points={ringPoints(basis, RING_SEGMENTS)}
                        closed
                        stroke={AXIS_COLOUR[basis.axis]}
                        strokeWidth={(engaged === basis.axis ? HOVER_STROKE_PX : RING_STROKE_PX) / stageScale}
                        hitStrokeWidth={RING_GRAB_PX / stageScale}
                        // Out of the hit test entirely while another handle is
                        // being dragged, rather than merely ignored: the rings
                        // cross each other, and a pointer that answers a ring it
                        // is not turning is a control fighting the gesture.
                        listening={isLive(basis.axis)}
                        opacity={isLive(basis.axis) ? 1 : IDLE_OPACITY}
                        // A ring is a hoop, not a disc: filling it would swallow
                        // every click inside the gizmo, including the centre
                        // handle and the two rings behind this one.
                        fillEnabled={false}
                        perfectDrawEnabled={false}
                        onMouseEnter={hoverCursor(basis.axis)}
                        onMouseLeave={hoverCursor(null)}
                        onMouseDown={(e: Konva.KonvaEventObject<MouseEvent>) => beginGesture(e, basis.axis, basis)}
                    />
                ))}

                <Circle
                    radius={CENTRE_RADIUS_PX / stageScale}
                    fill={engaged === 'centre' ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.65)'}
                    stroke="#1f2937"
                    strokeWidth={1 / stageScale}
                    listening={isLive('centre')}
                    opacity={isLive('centre') ? 1 : IDLE_OPACITY}
                    onMouseEnter={hoverCursor('centre')}
                    onMouseLeave={hoverCursor(null)}
                    onMouseDown={(e: Konva.KonvaEventObject<MouseEvent>) => beginGesture(e, null, null)}
                />
            </Group>
        </Group>
    );
}
