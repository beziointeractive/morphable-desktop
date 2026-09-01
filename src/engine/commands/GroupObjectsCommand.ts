/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { Command } from '../Command';
import type { Animation, ObjectProps, SceneObject } from '../Types';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { cloneAnimation } from './animationUtils';
import { playheadTime, refreshAfterEdit } from './refreshEditor';
import { groupRebase, rebasePoints, rebaseTarget, type GroupRebase } from '@/lib/scene/ungroupRebase';
import { getGroupPivot } from '@/lib/spatial/groupBounds';
import {
    bakedChildProps,
    receivesGroupTransform,
    createGroupTransform,
    isIdentityGroupTransform,
} from '@/lib/spatial/groupTransform';
import {
    findCommonAncestor,
    getChildren,
    isGroup,
    topLevelSelection,
} from '@/lib/scene/objectHierarchy';
import { normaliseSceneOrder } from '@/lib/scene/sceneTree';

/** What a member looked like before it was moved, so undo is exact. */
interface MemberSnapshot {
    id: string;
    groupId: string | undefined;
}

/**
 * Collects objects into a new group object.
 *
 * A dedicated command rather than a batch of generic ones because the steps
 * have an ordering constraint the generic pieces cannot express: the group has
 * to exist before any member can point at it, and the scene order is only
 * correct once every reparent has landed. Redo replays from the captured
 * snapshot so the group keeps the same id — an animation may have been attached
 * to it before the undo, and that animation names the group by id.
 */
export class GroupObjectsCommand implements Command {
    readonly description: string;

    private groupSnapshot: SceneObject | null = null;
    private members: MemberSnapshot[] = [];
    private previousOrder: string[] = [];

    constructor(
        private readonly requestedIds: string[],
        private readonly name?: string,
    ) {
        this.description = `Group ${requestedIds.length} objects`;
    }

    /** The group this command created, once it has run. Null before that. */
    get groupId(): string | null {
        return this.groupSnapshot?.id ?? null;
    }

    execute(): void {
        const { runtime } = useRuntimeStore.getState();
        if (!runtime) return;

        const objects = runtime.getAllObjects();
        const memberIds = topLevelSelection(objects, this.requestedIds)
            .filter(id => runtime.getObject(id));
        if (memberIds.length === 0) return;

        this.previousOrder = objects.map(obj => obj.id);
        this.members = memberIds.map(id => ({
            id,
            groupId: runtime.getObject(id)!.props.groupId,
        }));

        const group = this.groupSnapshot ?? this.buildGroup(runtime, objects, memberIds);
        this.groupSnapshot = group;

        runtime.restoreObject(group, this.earliestIndex(runtime, memberIds));
        for (const id of memberIds) {
            const member = runtime.getObject(id);
            if (member) runtime.update(member, { groupId: group.id });
        }
        runtime.setObjectsOrder(normaliseSceneOrder(runtime.getAllObjects()));

        refreshAfterEdit();
    }

    undo(): void {
        const { runtime } = useRuntimeStore.getState();
        if (!runtime || !this.groupSnapshot) return;

        for (const member of this.members) {
            const obj = runtime.getObject(member.id);
            if (obj) runtime.update(obj, { groupId: member.groupId });
        }

        const group = runtime.getObject(this.groupSnapshot.id);
        if (group) runtime.remove(group);
        runtime.setObjectsOrder(this.previousOrder);

        refreshAfterEdit();
    }

    /**
     * The new group sits at its earliest member's position in the stack, so
     * collecting objects does not change what draws in front of what.
     */
    private earliestIndex(
        runtime: NonNullable<ReturnType<typeof useRuntimeStore.getState>['runtime']>,
        memberIds: readonly string[],
    ): number {
        return memberIds.reduce(
            (earliest, id) => Math.min(earliest, runtime.getObjectIndex(id)),
            Number.MAX_SAFE_INTEGER,
        );
    }

    private buildGroup(
        runtime: NonNullable<ReturnType<typeof useRuntimeStore.getState>['runtime']>,
        objects: readonly SceneObject[],
        memberIds: readonly string[],
    ): SceneObject {
        const pivot = getGroupPivot(objects, memberIds);
        const props: ObjectProps = {
            ...createGroupTransform(pivot),
            name: this.name ?? 'Group',
            // The group belongs wherever its members already lived; putting it
            // at the root would pull them out of an enclosing group.
            groupId: findCommonAncestor(objects, memberIds),
            visible: true,
        } as ObjectProps;

        return {
            id: runtime.reserveId(),
            type: 'group',
            props,
            baseProps: { ...props },
        };
    }
}

/**
 * The groups an ungroup of these ids would dissolve.
 *
 * Exported so the store can ask before it builds the command: an ungroup that
 * resolves to nothing still lands on the history stack and clears the redo
 * stack with it, so pressing the shortcut on a selection holding no group threw
 * away everything the user could redo.
 *
 * A selected group is itself; a selected member names the group it sits in,
 * which is what makes the shortcut work on a child without drilling out first.
 */
export function groupsUngroupedBy(
    objects: readonly SceneObject[],
    requestedIds: readonly string[],
): SceneObject[] {
    const byId = new Map(objects.map(obj => [obj.id, obj]));
    const ids = new Set<string>();

    for (const id of requestedIds) {
        const obj = byId.get(id);
        if (isGroup(obj)) ids.add(id);
        else if (obj?.props.groupId && isGroup(byId.get(obj.props.groupId))) ids.add(obj.props.groupId);
    }

    return [...ids].map(id => byId.get(id)!);
}

/**
 * Dissolves a group, handing its children back to whatever held the group.
 *
 * Any transform the group carried is folded into each child first, so nothing
 * moves. Animations that targeted the group itself are captured for undo and
 * then destroyed — there is nowhere correct to put them, since no remaining
 * object represents the whole.
 */
export class UngroupObjectsCommand implements Command {
    readonly description: string;

    private groups: SceneObject[] = [];
    private groupIndices: number[] = [];
    private groupAnimations: Animation[] = [];
    /**
     * Every child animation as it read before the rebase rewrote it.
     *
     * The rebase is permanent — it writes `to`, an authored `from`, waypoints
     * and bezier handles through `updateAnimation` — and nothing else here was
     * recording them, so undo restored the group and the children's baselines
     * and left the targets expressed in the frame the group had been dissolved
     * *out of*. Put a box in a group with a Move to a group-local x=400, drag
     * the group 500 right, ungroup (target correctly becomes 900), then undo:
     * the group came back, the box sat right, and playing it sent the box to
     * 1400 — 500 past anywhere it had ever been, and saved that way.
     *
     * Restoring the snapshot rather than inverting the rebase, because an
     * inverse is exact only up to floating point and a copy is exact.
     */
    private childAnimations: Animation[] = [];
    private childStates: { id: string; props: Partial<ObjectProps> }[] = [];
    private previousOrder: string[] = [];

    constructor(private readonly requestedIds: string[]) {
        this.description = `Ungroup ${requestedIds.length} objects`;
    }

    execute(): void {
        const { runtime } = useRuntimeStore.getState();
        if (!runtime) return;

        const objects = runtime.getAllObjects();
        const targets = this.resolveGroups(objects);
        if (targets.length === 0) return;

        this.previousOrder = objects.map(obj => obj.id);
        this.groups = [];
        this.groupIndices = [];
        this.groupAnimations = [];
        this.childAnimations = [];
        this.childStates = [];

        for (const group of targets) this.dissolve(runtime, group);
        runtime.setObjectsOrder(normaliseSceneOrder(runtime.getAllObjects()));

        refreshAfterEdit();
    }

    undo(): void {
        const { runtime } = useRuntimeStore.getState();
        if (!runtime) return;

        this.groups.forEach((group, index) => runtime.restoreObject(group, this.groupIndices[index]));
        for (const anim of this.groupAnimations) runtime.restoreAnimation(anim);
        // Before the baselines, so the derived rebuild that follows each
        // baseline write sees the targets it is meant to derive against.
        for (const anim of this.childAnimations) runtime.updateAnimation(anim.id, anim);
        for (const state of this.childStates) {
            const child = runtime.getObject(state.id);
            if (child) runtime.update(child, state.props);
        }
        runtime.setObjectsOrder(this.previousOrder);

        refreshAfterEdit();
    }

    /**
     * Groups to dissolve, deepest first.
     *
     * Deepest first so a nested group's children land on their real parent
     * rather than on a group that is itself about to disappear.
     */
    private resolveGroups(objects: readonly SceneObject[]): SceneObject[] {
        return groupsUngroupedBy(objects, this.requestedIds)
            .sort((a, b) => depthOf(objects, b.id) - depthOf(objects, a.id));
    }

    /**
     * Moves a child's animations out of the dissolved group's frame.
     *
     * The baked baseline above was the whole of what ungroup used to rewrite,
     * so nothing moved at the instant of ungrouping and everything moved
     * afterwards: a box travelling 200 to 600 on screen kept a target of 400
     * and travelled 200 to 400 instead. Half the distance, ending somewhere it
     * had never been, and saved that way.
     *
     * A derived `from` is deliberately left alone. `recalculateDerivedAnimations`
     * rebuilds it from the rebased baseline and the rebased `to`, so rewriting
     * it here as well would apply the group's transform to it twice.
     */
    private rebaseAnimations(
        runtime: NonNullable<ReturnType<typeof useRuntimeStore.getState>['runtime']>,
        child: SceneObject,
        rebase: GroupRebase,
        childBase: Partial<ObjectProps>,
        startingFrom: ReadonlyMap<string, Partial<ObjectProps>>,
    ): void {
        for (const anim of runtime.getObjectAnimations(child.id)) {
            const updates: Partial<Animation> = {};

            // From the snapshot rather than from the animation as it reads now.
            // `updateAuthored` above has already rewritten the *earliest*
            // animation's `initialProps` with the baked baseline, so reading it
            // back here would put the group's transform through it twice.
            const startedAt = startingFrom.get(anim.id);
            if (startedAt) updates.initialProps = rebaseTarget(rebase, startedAt, childBase);

            if (anim.to) updates.to = rebaseTarget(rebase, anim.to, childBase);
            // Only an authored one; see the note above.
            if (anim.hasCustomFrom && anim.from) {
                updates.from = rebaseTarget(rebase, anim.from, childBase);
            }
            if (anim.waypoints?.length) updates.waypoints = rebasePoints(rebase, anim.waypoints);
            if (anim.bezier?.length) {
                updates.bezier = rebasePoints(rebase, anim.bezier) as typeof anim.bezier;
            }

            if (Object.keys(updates).length > 0) runtime.updateAnimation(anim.id, updates);
        }
    }
    private dissolve(
        runtime: NonNullable<ReturnType<typeof useRuntimeStore.getState>['runtime']>,
        group: SceneObject,
    ): void {
        const objects = runtime.getAllObjects();
        const children = getChildren(objects, group.id);
        const resting = group.baseProps ?? group.props;
        const identity = isIdentityGroupTransform(resting);
        const rebase = groupRebase(resting);

        this.groups.push({ ...group, props: { ...group.props }, baseProps: { ...(group.baseProps ?? group.props) } });
        this.groupIndices.push(runtime.getObjectIndex(group.id));
        this.groupAnimations.push(...runtime.getObjectAnimations(group.id).map(cloneAnimation));

        for (const child of children) {
            // The document, not the frame. Line above takes the *group's*
            // authored transform and gets this right; the child's was read from
            // `props`, which is the evaluated frame — so ungrouping an animated
            // child baked in wherever its animation had it at that instant, and
            // the undo snapshot captured the same wrong source, so undo put the
            // frame back rather than the value.
            const childBase = child.baseProps ?? child.props;

            this.childStates.push({
                id: child.id,
                props: {
                    groupId: childBase.groupId,
                    x: childBase.x,
                    y: childBase.y,
                    rotate: childBase.rotate,
                    scale: childBase.scale,
                    // A nested group carries its stretch per axis, and the bake
                    // now writes both — so both have to come back.
                    scaleX: childBase.scaleX,
                    scaleY: childBase.scaleY,
                    opacity: childBase.opacity,
                },
            });
            // Captured before anything below rewrites them.
            const before = runtime.getObjectAnimations(child.id).map(cloneAnimation);
            this.childAnimations.push(...before);

            // The frame each animation started from, which is drawn as the
            // start dot and the tail of every history arrow on the motion-path
            // overlay whenever the animation's own `to` does not name that axis.
            // Left in the dissolved group's frame, those overlays floated the
            // whole width of the group's displacement away from the object they
            // describe — and `initialProps` keeps x and y through a save, so it
            // came back that way.
            const startingFrom = new Map<string, Partial<ObjectProps>>();
            for (const anim of before) {
                if (anim.initialProps) startingFrom.set(anim.id, anim.initialProps);
            }

            const baked = identity ? {} : bakedChildProps(resting, child, childBase);
            // `updateAuthored`, not `update`. `update` writes `props` and
            // `baseProps` together, which its own header says is right only
            // while nothing is animating the object — and putting an authored
            // baseline on screen desynchronises the canvas from the evaluated
            // frame until the next seek.
            runtime.updateAuthored(child, { ...baked, groupId: group.props.groupId }, playheadTime());

            // An early-out, not a correctness guard: an identity group rebases
            // every field to itself, so this only saves the work. A child the
            // group never transformed is skipped for the reason
            // `receivesGroupTransform` gives — it never had the frame to be
            // moved out of.
            if (!identity && receivesGroupTransform(child)) {
                this.rebaseAnimations(runtime, child, rebase, childBase, startingFrom);
            }
        }

        // Children are reparented first on purpose: `remove` cascades, so a
        // group deleted while it still held them would take them with it.
        const live = runtime.getObject(group.id);
        if (live) runtime.remove(live);
    }
}

/** How deeply an object is nested, for ordering the dissolve. */
function depthOf(objects: readonly SceneObject[], id: string): number {
    let depth = 0;
    let current = objects.find(obj => obj.id === id)?.props.groupId;
    const seen = new Set<string>([id]);
    while (current && !seen.has(current)) {
        seen.add(current);
        depth += 1;
        current = objects.find(obj => obj.id === current)?.props.groupId;
    }
    return depth;
}
