/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useEffect, useRef } from 'react';
import type Konva from 'konva';
import { Circle, Group, Line } from 'react-konva';
import { useEditorStore } from '@/stores/editorStore';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { useTimelineStore } from '@/stores/timelineStore';
import { anchorOffset, anchorThroughTilt, isAnchorable, objectAnchor } from '@/lib/spatial/anchorPoint';
import { getObjectSizeFromProps } from '@/lib/spatial/objectSize';
import { getGroupContentBounds } from '@/lib/spatial/groupBounds';
import { composeLinearTransform, applyMatrix } from '@/lib/spatial/groupTransform';
import { hasTiltedAncestor } from '@/lib/spatial/groupPerspective';
import { objectSpace } from '@/lib/spatial/objectSpace';
import { sceneDragDelta } from '@/lib/interaction/dragOffset';
import type { AnchorPoint, ObjectProps, SceneObject } from '@/engine/Types';

/** Radius of the marker's ring and the reach of its cross, in screen pixels. */
const MARKER_RADIUS = 5;
const MARKER_REACH = 9;
const MARKER_COLOR = '#38bdf8';

interface AnchorMarkerProps {
    /** Stage scale times zoom — what a screen pixel is worth in scene units. */
    stageScale: number;
}

/**
 * Shows where the animation being edited will pivot.
 *
 * An anchor is otherwise invisible until the animation runs, which makes
 * choosing one guesswork. The marker answers the question directly, on the
 * object itself.
 *
 * Two things can be "the animation being edited": one being staged in the
 * property panel, and one picked in the timeline. The staged one wins, because
 * it is the thing the user is actively holding.
 */
export function AnchorMarker({ stageScale }: AnchorMarkerProps) {
    const objects = useRuntimeStore(s => s.objects);
    const animations = useRuntimeStore(s => s.animations);
    const runtime = useRuntimeStore(s => s.runtime);
    const selectedIds = useEditorStore(s => s.selectedIds);
    const stagedAnchor = useEditorStore(s => s.stagedAnchor);
    const stagedAnimType = useEditorStore(s => s.stagedAnimType);
    const animationPanelOpen = useEditorStore(s => s.animationPanelOpen);
    const selectedItemId = useTimelineStore(s => s.selectedItemId);
    const dragOffset = useEditorStore(s => s.dragOffset);
    const items = useTimelineStore(s => s.items);
    const markerRef = useRef<Konva.Group>(null);

    let target: SceneObject | undefined;
    let anchor: AnchorPoint | undefined;
    let animType: string | undefined;

    if (animationPanelOpen && selectedIds.length > 0) {
        target = objects.find(o => o.id === selectedIds[0]);
        // An unset anchor means the object's own centre, which is a real place
        // on the object and worth showing. Waiting for the dropdown to be
        // touched would leave the marker missing exactly when someone is
        // deciding where to put it.
        anchor = stagedAnchor ?? 'center';
        animType = stagedAnimType;
    } else if (selectedItemId) {
        const animationId = items.find(item => item.id === selectedItemId)?.data?.animationId;
        const anim = animationId ? animations.find(a => a.id === animationId) : undefined;
        if (anim) {
            target = objects.find(o => o.id === anim.objId);
            anchor = anim.anchor ?? 'center';
            animType = anim.type;
        }
    }

    /**
     * Failing that, the anchor the object itself carries.
     *
     * So a pivot placed in the Transform panel can be seen where it lands rather
     * than chosen blind and checked in another tab. Only when it has actually
     * been placed: an object still on its default draws nothing extra, which is
     * what keeps an untouched document looking exactly as it did.
     *
     * Reached whenever no animation has offered one — including a staged type
     * that takes no anchor, where the object's own is still the honest answer.
     */
    if (!target || !anchor || !isAnchorable(animType)) {
        const only = selectedIds.length === 1
            ? objects.find(o => o.id === selectedIds[0])
            : undefined;
        const own = only ? objectAnchor(only.props) : undefined;
        if (only && own) {
            target = only;
            anchor = own;
        }
    }

    // Placed through the affine ancestor chain, which cannot carry a tilt. Under
    // a tilted group the marker would sit a whole projection away from the pivot
    // it is naming, so it stands down instead.
    //
    // Only on what the user has selected, too. A timeline selection outlives
    // the object selection that made it, so without this the marker would sit
    // on an object the user has since navigated away from.
    const shown = !!target && !!anchor
        && !hasTiltedAncestor(objects, target.id)
        && selectedIds.includes(target.id);

    /**
     * Drawn against the object as it is currently rendered, so the marker sits
     * on the corner it names and travels with the object.
     *
     * For the animation that owns the anchor these are the same place: an
     * anchored transform holds that point still, so the object's rotated corner
     * and its authored one coincide. They part company for every other
     * animation on the object, and there the marker belongs on what the user
     * can see rather than on where the object was authored.
     *
     * Taken as an argument rather than read off the store snapshot, because the
     * snapshot is not the thing being rendered while the timeline runs — see
     * the subscription below.
     */
    const placed = (props: Partial<ObjectProps>): { x: number; y: number } | null => {
        if (!target || !anchor) return null;
        // A group holds no geometry of its own, so its extent is its members' and
        // has to be measured and handed in — `anchorOffset` declines a group without
        // it. Left out, the marker simply never appeared on a group, which is every
        // case where it is least obvious where the pivot has ended up.
        const bounds = target.type === 'group'
            ? getGroupContentBounds(objects, target.id, getObjectSizeFromProps)
            : null;
        const offset = anchorOffset(target.type, anchor, props, getObjectSizeFromProps, bounds);
        if (!offset) return null;

        // Per-axis scale for a group and uniform for everything else, matching the
        // rule `anchorShift` applies: a marker composed the other way would sit
        // somewhere the animation does not pivot.
        const moved = applyMatrix(
            composeLinearTransform(props, { uniformScale: target.type !== 'group' }),
            // Through the object's own tilt as well, matching `anchorShift`: on a
            // tilted object the pivot is not where the flat composition puts it, and
            // a marker naming the wrong point is worse than the number it replaces.
            anchorThroughTilt(target.type, props, offset, getObjectSizeFromProps, bounds),
        );
        // A drag moves the Konva node without touching the document until it ends,
        // so the marker adds the distance dragged so far to keep up with it. Both
        // are in the object's own frame, which is the group's when it is inside
        // one — and this marker is drawn in a layer above the scene rather than
        // inside that group, so the composition Konva does for the object has to
        // be done here or the marker sits where the object was before grouping.
        // The drag is added in scene space through the *grabbed* node's frame,
        // which is the only form that is right when the thing being dragged is a
        // group and this object is riding inside it. Both maps are affine, so
        // adding it here is the same arithmetic as folding it in above — for the
        // object actually being carried, which the helper is what decides.
        const carried = sceneDragDelta(objects, dragOffset, target.id);
        const placedHere = objectSpace(objects, target.id).toScene({
            x: (props.x ?? 0) + moved.x,
            y: (props.y ?? 0) + moved.y,
        });
        return { x: placedHere.x + carried.x, y: placedHere.y + carried.y };
    };

    const at = shown && target ? placed(target.props) : null;

    /**
     * Playback and scrubbing draw through the sync manager and deliberately
     * skip the store refresh this marker renders from — re-rendering every
     * animated object for every frame was all cost and no benefit. Left to
     * React alone, the marker would sit frozen at the last paused frame while
     * the object it names travelled on, which reads as the anchor being wrong.
     *
     * The update event still fires for every frame, though, so the marker
     * follows the live frame through it: the position is recomputed from the
     * props the engine just committed and written onto the Konva node
     * directly — the same imperative channel the animated nodes themselves
     * are drawn by. When the timeline stops, the store refresh lands, the
     * render above takes over again, and this is re-established.
     */
    useEffect(() => {
        const targetId = target?.id;
        if (!runtime || !targetId) return;
        return runtime.onObjectUpdated(({ id }) => {
            if (id !== targetId) return;
            const live = runtime.getObject(targetId);
            const next = live ? placed(live.props) : null;
            if (next) markerRef.current?.position(next);
        });
    });

    if (!at) return null;

    // Screen-constant, like every other overlay: the marker is editor
    // furniture, not part of the artwork.
    const radius = MARKER_RADIUS / stageScale;
    const reach = MARKER_REACH / stageScale;
    const strokeWidth = 1.5 / stageScale;

    return (
        <Group ref={markerRef} x={at.x} y={at.y} listening={false}>
            <Line points={[-reach, 0, reach, 0]} stroke={MARKER_COLOR} strokeWidth={strokeWidth} />
            <Line points={[0, -reach, 0, reach]} stroke={MARKER_COLOR} strokeWidth={strokeWidth} />
            <Circle radius={radius} stroke={MARKER_COLOR} strokeWidth={strokeWidth} fill="rgba(56, 189, 248, 0.25)" />
        </Group>
    );
}
