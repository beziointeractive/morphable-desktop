/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { memo, useCallback, useMemo, useRef, Children, isValidElement, type ReactNode } from 'react';
import { Group } from 'react-konva';
import type Konva from 'konva';
import type { ObjectProps, SceneObject } from '@/engine/Types';
import { groupNodeAttrs } from '@/lib/spatial/groupTransform';
import { isVisibleInMode } from '@/lib/scene/visibility';
import { sameSceneObject } from '@/lib/scene/sceneMemo';
import { isEchoedDrag, toCompositeOperation } from '@/lib/interaction/konvaHelpers';
import { MOTION_SMEAR_ATTR } from '@/lib/animation/motionBlurRender';
import { WARP_ATTR } from '@/lib/spatial/perspectiveRender';
import { groupTiltPivot } from '@/lib/spatial/groupPerspective';
import { hasTilt, tiltOf } from '@/lib/spatial/perspective3d';
import { useEditorStore } from '@/stores/editorStore';
import { useHistoryStore } from '@/stores/historyStore';
import { useRuntimeStore, getActiveScene } from '@/stores/runtimeStore';
import { useProjectStore } from '@/stores/projectStore';
import { MoveObjectsCommand, moveOps } from '@/engine/commands/MoveObjectsCommand';
import { getSceneSnapBounds, getSnapBoxes } from '@/lib/interaction/snapping';
import { snapDraggedBox, snapToGrid } from '@/lib/interaction/dragSnap';
import { liveObjectSpace, placeDraggedMember } from '@/lib/spatial/objectSpace';
import { getDescendantIds } from '@/lib/scene/objectHierarchy';
import { resolveDragSelection } from '@/lib/interaction/groupSelection';
import { sceneDimensions } from '@/lib/scene/sceneDimensions';

export interface EditorGroupProps {
    sceneObject: SceneObject;
    /**
     * The `props` reference this element was built from. Passed rather than
     * read off `sceneObject`, for the reason {@link sameSceneObject} gives.
     */
    objectProps: ObjectProps;
    /** Traces the outline of the group's mask child, when it has one. */
    clipFunc?: (ctx: Konva.Context) => void;
    /** False while the user has drilled into this group to edit its contents. */
    draggable: boolean;
    registerShape: (id: string, node: Konva.Node) => void;
    onDragEnd: (node: Konva.Node) => void;
    children: ReactNode;
}

/**
 * Aligns a group being dragged, exactly as an object being dragged is aligned.
 *
 * A group had none of this: the snapping lives in `EditorObject.onDragMove`,
 * and a group is not routed through it — a member of a group the user has not
 * entered is not draggable (`isNodeDraggable`), so the group's own node is the
 * drag element and its handlers here are the only ones that run. Dragging a
 * group therefore drew no guides and aligned to nothing.
 *
 * The two things a group needs that an object does not: a box measured from its
 * contents, since it has no size of its own, and a snap applied as a
 * displacement, since it is positioned by its pivot rather than by the centre
 * of what it covers. Both live in the shared helpers.
 */
function snapWhileDragging(node: Konva.Group, id: string, carriedIds: readonly string[]): void {
    const settings = useProjectStore.getState().projectSettings;
    const objects = useRuntimeStore.getState().objects;
    const group = objects.find(obj => obj.id === id);
    if (!group) return;

    const space = liveObjectSpace(objects, id);

    // The same two-branch shape `EditorObject` has, and the same order: guides
    // where they are on, the grid otherwise. The grid was the gap left when
    // this component was given snapping — a group would align to its
    // neighbours and ignore the lattice everything else lands on.
    if (!settings.showSnapGuides) {
        if (!settings.gridSnap) return;
        const dragged = space.toScene({ x: node.x(), y: node.y() });
        const local = space.toLocal(snapToGrid(dragged, settings.gridSize));
        node.x(local.x);
        node.y(local.y);
        return;
    }

    const bounds = getSceneSnapBounds(objects, group);
    // Nothing drawable inside means nothing to align, and the fallback box
    // would be a rectangle the group invented.
    if (bounds.width === 0 && bounds.height === 0) return;

    const { width: stageWidth, height: stageHeight } = sceneDimensions(getActiveScene());

    // Everything the gesture moves and everything inside it: a group's members
    // travel with its transform, and a multi-selection's other members are
    // carried alongside — either way their boxes do not move during the
    // gesture, and the group would align to companions standing where they
    // were before the drag began.
    const moving = carriedIds.flatMap(cid => [cid, ...getDescendantIds(objects, cid)]);

    const { origin, guides } = snapDraggedBox({
        origin: space.toScene({ x: node.x(), y: node.y() }),
        // The document's idea of where the group's pivot is, which is what
        // `bounds` above was measured against.
        restOrigin: space.toScene({ x: group.props.x ?? 0, y: group.props.y ?? 0 }),
        bounds,
        stageWidth,
        stageHeight,
        otherBoxes: getSnapBoxes(moving),
    });

    const local = space.toLocal(origin);
    node.x(local.x);
    node.y(local.y);
    useEditorStore.getState().setSnapGuides(guides);
}

/**
 * The Konva container that gives a group its transform.
 *
 * Position and pivot are separate props so that a freshly created group, whose
 * two coincide, composes to exactly the identity matrix — which is what lets a
 * group be introduced into an existing scene without moving anything. Konva
 * applies this transform to every descendant on its own, so members keep the
 * coordinates they were authored with and the export, which renders the same
 * stage, needs no group handling of its own.
 */
function EditorGroupImpl({
    sceneObject,
    clipFunc,
    draggable,
    registerShape,
    onDragEnd,
    children,
}: EditorGroupProps) {
    const { props, id } = sceneObject;
    const editorMode = useEditorStore(s => s.editorMode);

    /**
     * The map this group tilts its contents through, published for them to read.
     *
     * The pivot is the centre of what the group holds, so it depends on the
     * members and not only on this object — hence the subscription. Returned as
     * a string and not as a point, because a selector handing back a fresh
     * object on every store write would re-render this group on every frame of
     * every unrelated drag, and the memo below exists to stop exactly that.
     *
     * An untilted group does no work at all: the bounds are never measured.
     * That matters, because this selector runs on every store change and almost
     * every group in almost every document is untilted.
     *
     * Nothing here reads the *evaluated* frame, so an animation moving a member
     * does not move the vanishing point — `getBoundsOfObjects` measures resting
     * props. Only an authored change does, and every one of those is a command
     * and re-renders this.
     */
    const tilted = hasTilt(props);
    const pivotKey = useRuntimeStore(s => {
        if (!tilted) return '';
        const self = s.objects.find(o => o.id === id);
        if (!self) return '';
        // Keyed on the resolved pivot rather than on the anchor's name, so a
        // member moving and the anchor changing both reach this the same way —
        // and so an anchor change that happens not to move the pivot correctly
        // costs nothing.
        const pivot = groupTiltPivot(s.objects, self);
        return `${pivot.x},${pivot.y}`;
    });
    const warp = useMemo(() => {
        if (!pivotKey) return undefined;
        const [x, y] = pivotKey.split(',').map(Number);
        return tiltOf(props, { x, y }) ?? undefined;
    }, [pivotKey, props]);

    /**
     * The container node, kept so a bubbled event can be told from its own.
     *
     * Konva drag events bubble, and `e.target` stays the node the gesture is
     * actually on. Without this the handlers below ran for every member's drag
     * as well as the group's — see `isOwnDrag`.
     */
    const groupNodeRef = useRef<Konva.Group | null>(null);

    const attachNode = useCallback((node: Konva.Group | null) => {
        groupNodeRef.current = node;
        if (node) registerShape(id, node);
    }, [id, registerShape]);

    /**
     * Whether this gesture is on the group itself rather than on a member.
     *
     * Konva makes the innermost draggable node the drag element, so dragging a
     * member moves the member — and then the same events bubble here. Every
     * handler below read `e.target` as though it were the group, so a member's
     * displacement was recorded as the group's: `handleDragEnd` committed a
     * second `MoveObjectsCommand` moving the *whole group* by however far the
     * member had been dragged. The member had already moved by that much in
     * group space, so it ended up twice as far from where it started, every
     * sibling slid with it, and undoing took two steps.
     *
     * `EditorObject` has guarded exactly this since it was written
     * (`EditorObject.tsx:451`); the container never did.
     */
    const isOwnDrag = (e: Konva.KonvaEventObject<DragEvent>): boolean =>
        e.target === groupNodeRef.current;

    /**
     * Where each object the gesture is moving stood when it began.
     *
     * A map rather than the group's position alone, because a group can lead a
     * mixed multi-selection: grab it with other top-level objects selected and
     * every one of them is part of the gesture. The keys are what the drag is
     * moving; the group's own subtree needs no entries, since its transform
     * carries its members.
     */
    const dragStartPropsRef = useRef<{ [id: string]: { x: number; y: number } } | null>(null);
    /** Set when this drag is the transformer's echo of another node's gesture. */
    const echoedDragRef = useRef(false);

    const handleDragStart = useCallback((e: Konva.KonvaEventObject<DragEvent>) => {
        if (!isOwnDrag(e)) return;
        // A mixed selection — this group beside other objects — gets the drag
        // echoed onto it by the transformer; see `isEchoedDrag`. The grabbed
        // node already moves this group and commits for it, so answering the
        // echo would move the group's whole subtree a second time.
        const editorState = useEditorStore.getState();
        echoedDragRef.current = isEchoedDrag(e.target, id, editorState.selectedIds);
        if (echoedDragRef.current) return;

        // Where each moved object stands as the gesture begins — the same
        // snapshot `EditorObject` takes, for the same reason: the drag is a
        // displacement, measured against this whatever the playhead does.
        const objects = useRuntimeStore.getState().objects;
        const activeIds = resolveDragSelection(objects, id, editorState.selectedIds, editorState.enteredGroupPath);
        const startProps: { [sid: string]: { x: number; y: number } } = {};
        activeIds.forEach(sid => {
            const obj = objects.find(o => o.id === sid);
            if (obj) startProps[sid] = { x: obj.props.x || 0, y: obj.props.y || 0 };
        });
        dragStartPropsRef.current = startProps;
    }, [id]);

    /**
     * Keeps the overlays drawn from the document — the anchor marker, the
     * animation path — travelling with the group during the gesture, since
     * the document does not hear about the move until it ends.
     */
    const handleDragMove = useCallback((e: Konva.KonvaEventObject<DragEvent>) => {
        // Guarded as well as gated on `start`, because this publishes rather
        // than reads: a member's bubbled dragmove overwrote the payload that
        // member had just set with `{ nodeId: group, movedIds: [group] }`, so
        // every overlay in the group believed it was being carried by the group
        // and drew itself travelling with a gesture it had no part in.
        if (!isOwnDrag(e)) return;
        const startProps = dragStartPropsRef.current;
        const myStart = startProps?.[id];
        if (!startProps || !myStart) return;

        const carriedIds = Object.keys(startProps);
        snapWhileDragging(e.target as Konva.Group, id, carriedIds);

        // Measured after the snap, so whatever correction it wrote onto the
        // node is part of the displacement the rest of the selection receives.
        const rawDelta = {
            x: e.target.x() - myStart.x,
            y: e.target.y() - myStart.y,
        };

        // The rest of a mixed selection is carried the way `EditorObject`
        // carries it: the displacement crosses into each member's own frame
        // through `placeDraggedMember`, never added to local coordinates raw.
        const objects = useRuntimeStore.getState().objects;
        const stage = e.target.getStage();
        carriedIds.forEach(sid => {
            const sStart = startProps[sid];
            if (sid === id || !sStart) return;
            const placed = placeDraggedMember(objects, id, sid, sStart, rawDelta);
            stage?.findOne(`#${sid}`)?.position(placed);
        });

        useEditorStore.getState().setDragOffset({
            nodeId: id,
            // What the gesture moves in its own right. The group's members
            // need no naming — they are carried by its transform, and the
            // overlays work that out from the tree.
            movedIds: carriedIds,
            delta: rawDelta,
        });
    }, [id]);

    /**
     * A group moves the way anything else does: by a displacement applied to
     * the document, carrying its animations along.
     *
     * Its members need nothing — the group's own transform already carries
     * them, and moving both would move them twice.
     */
    const handleDragEnd = useCallback((e: Konva.KonvaEventObject<DragEvent>) => {
        if (!isOwnDrag(e)) return;
        // The echoed end of another node's gesture; that gesture commits
        // itself, and the fallback sync below must not run for a node it moved.
        if (echoedDragRef.current) {
            echoedDragRef.current = false;
            return;
        }
        useEditorStore.getState().clearSnapGuides();
        useEditorStore.getState().setDragOffset(null);
        const startProps = dragStartPropsRef.current;
        dragStartPropsRef.current = null;
        if (!startProps) {
            onDragEnd(e.target);
            return;
        }

        // Every moved object commits, each by its own displacement — see the
        // matching commit in `EditorObject.onDragEnd`.
        const stage = e.target.getStage();
        const moves = Object.entries(startProps).flatMap(([sid, sStart]) => {
            const node = sid === id ? e.target : stage?.findOne(`#${sid}`);
            if (!node) return [];

            const dx = node.x() - sStart.x;
            const dy = node.y() - sStart.y;
            return dx === 0 && dy === 0 ? [] : [{ objectId: sid, ops: moveOps(dx, dy) }];
        });

        if (moves.length > 0) {
            useHistoryStore.getState().executeCommand(new MoveObjectsCommand(moves));
        }
    }, [id, onDragEnd]);

    return (
        <Group
            ref={attachNode}
            id={id}
            name="editor-group"
            {...groupNodeAttrs(props)}
            // Spread rather than written out, so the attribute name stays the
            // one constant the renderer reads it back by.
            {...{ [MOTION_SMEAR_ATTR]: props.motionSmear }}
            // A group draws nothing, so its 3D tilt is stated here and folded
            // in by each descendant's own draw. `EditorSyncManager` writes the
            // same attribute on every tick, for the animated angles.
            {...{ [WARP_ATTR]: warp }}
            // Konva wraps a container's child loop in this, so it composites
            // each member against what is already beneath it rather than
            // flattening the group first. The panel says so where it is set.
            globalCompositeOperation={toCompositeOperation(props.blendMode)}
            opacity={props.opacity ?? 1}
            visible={isVisibleInMode(props, editorMode)}
            // `draggable` already carries the resolved lock — `EditorLayer`
            // passes it through `isNodeDraggable` — so re-testing the object's
            // own flag here would only re-add the question the tree answers.
            draggable={draggable}
            onDragStart={handleDragStart}
            onDragMove={handleDragMove}
            onDragEnd={handleDragEnd}
            clipFunc={clipFunc}
        >
            {children}
        </Group>
    );
}

function sameChildren(prev: ReactNode, next: ReactNode): boolean {
    if (prev === next) return true;
    const prevArr = Children.toArray(prev);
    const nextArr = Children.toArray(next);
    if (prevArr.length !== nextArr.length) return false;
    for (let i = 0; i < prevArr.length; i++) {
        const p = prevArr[i];
        const n = nextArr[i];
        if (isValidElement(p) && isValidElement(n)) {
            if (p.key !== n.key || p.type !== n.type) return false;
            const pProps = p.props as { sceneObject?: SceneObject; objectProps?: ObjectProps } | undefined;
            const nProps = n.props as { sceneObject?: SceneObject; objectProps?: ObjectProps } | undefined;
            if (pProps?.sceneObject !== nProps?.sceneObject || pProps?.objectProps !== nProps?.objectProps) {
                return false;
            }
        } else if (p !== n) {
            return false;
        }
    }
    return true;
}

/** Memoised on the same terms as `EditorObject`. */
function sameRender(prev: EditorGroupProps, next: EditorGroupProps): boolean {
    return sameSceneObject(prev, next)
        && prev.clipFunc === next.clipFunc
        && prev.draggable === next.draggable
        && prev.registerShape === next.registerShape
        && prev.onDragEnd === next.onDragEnd
        && sameChildren(prev.children, next.children);
}

export const EditorGroup = memo(EditorGroupImpl, sameRender);
