/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import Runtime from './Runtime';
import type { AnchorPoint, ObjectProps, SceneObject } from './Types';
import { anchorOffset, anchorThroughTilt } from '@/lib/spatial/anchorPoint';
import { composeLinearTransform, applyMatrix } from '@/lib/spatial/groupTransform';

/**
 * Anchored transforms, end to end through evaluation.
 *
 * The claim under test is the one a user would state: **the anchor point stays
 * where it is**. Every case measures where the anchor actually renders — the
 * object's position plus its transform applied to the anchor offset — and
 * asserts that it has not moved, rather than checking an intermediate number
 * against the formula that produced it.
 *
 * The second claim, equally important, is that none of this touches a project
 * that never asked for it: an animation with no anchor must evaluate to exactly
 * the numbers it did before the feature existed.
 */

const ASPECT = 'youtube_video';

/** Where the anchor point renders, given a props bag. */
function anchorAt(props: Partial<ObjectProps>, anchor: AnchorPoint): { x: number; y: number } {
    const offset = anchorOffset('box', anchor, props)!;
    const moved = applyMatrix(composeLinearTransform(props), offset);
    return { x: (props.x ?? 0) + moved.x, y: (props.y ?? 0) + moved.y };
}

describe('anchored transforms', () => {
    let rt: Runtime;
    let obj: SceneObject;

    beforeEach(() => {
        rt = new Runtime(ASPECT);
        obj = rt.spawn('box', { x: 0, y: 0, width: 100, height: 100 });
    });

    const propsAt = (time: number): ObjectProps => {
        rt.seekAll(time);
        return rt.getObject(obj.id)!.props;
    };

    describe('the anchor point does not move', () => {
        it('rotates about a named corner', () => {
            rt.add({ obj, type: 'rotate', to: { rotate: 90 }, delay: 0, duration: 1000, anchor: 'top-left' });

            const start = anchorAt(obj.baseProps!, 'top-left');
            for (const t of [0, 250, 500, 750, 1000]) {
                const here = anchorAt(propsAt(t), 'top-left');
                expect(here.x).toBeCloseTo(start.x, 9);
                expect(here.y).toBeCloseTo(start.y, 9);
            }
        });

        it('turns in 3D about a named edge', () => {
            // The tilt is drawn rather than transformed, so the anchor has to be
            // carried through it before the shift is measured — see
            // `anchorThroughTilt`. Held still in the frame the user sees, not in
            // the flat one the object would have had lying down.
            rt.update(obj, { perspectiveEnabled: true }, false);
            rt.add({
                obj, type: 'rotate3d',
                to: { rotateX: 60, rotateY: -25, rotate: 0 },
                delay: 0, duration: 1000, anchor: 'bottom',
            });

            const drawnAnchor = (props: Partial<ObjectProps>) => {
                const offset = anchorOffset('box', 'bottom', props)!;
                const moved = applyMatrix(
                    composeLinearTransform(props),
                    anchorThroughTilt('box', props, offset),
                );
                return { x: (props.x ?? 0) + moved.x, y: (props.y ?? 0) + moved.y };
            };

            const start = drawnAnchor(obj.baseProps!);
            for (const t of [0, 250, 500, 750, 1000]) {
                const here = drawnAnchor(propsAt(t));
                expect(here.x).toBeCloseTo(start.x, 6);
                expect(here.y).toBeCloseTo(start.y, 6);
            }
        });

        it('carries the Z angle too, which is the object own rotation', () => {
            rt.update(obj, { perspectiveEnabled: true }, false);
            rt.add({
                obj, type: 'rotate3d',
                to: { rotateX: 30, rotateY: 15, rotate: 90 },
                delay: 0, duration: 1000, anchor: 'top-left',
            });

            const end = propsAt(1000);
            expect(end.rotateX).toBeCloseTo(30, 9);
            expect(end.rotateY).toBeCloseTo(15, 9);
            expect(end.rotate).toBeCloseTo(90, 9);
        });

        it('animates the lens alongside the angles', () => {
            // Shortening the focal distance while turning reads as the camera
            // moving in, which no angle on its own can do.
            rt.update(obj, { perspectiveEnabled: true, perspective: 2000 }, false);
            rt.add({
                obj, type: 'rotate3d',
                to: { rotateX: 40, rotateY: 0, rotate: 0, perspective: 300 },
                delay: 0, duration: 1000,
            });

            expect(propsAt(0).perspective).toBeCloseTo(2000, 6);
            const middle = propsAt(500).perspective!;
            expect(middle).toBeLessThan(2000);
            expect(middle).toBeGreaterThan(300);
            expect(propsAt(1000).perspective).toBeCloseTo(300, 6);
        });

        it('holds the anchor still even while the lens is changing', () => {
            // The pivot is conjugated into the map and does not depend on the
            // focal distance, so animating one must not move the other.
            rt.update(obj, { perspectiveEnabled: true, perspective: 2000 }, false);
            rt.add({
                obj, type: 'rotate3d',
                to: { rotateX: 50, rotateY: 20, rotate: 0, perspective: 250 },
                delay: 0, duration: 1000, anchor: 'bottom-left',
            });

            const drawn = (props: Partial<ObjectProps>) => {
                const offset = anchorOffset('box', 'bottom-left', props)!;
                const moved = applyMatrix(
                    composeLinearTransform(props),
                    anchorThroughTilt('box', props, offset),
                );
                return { x: (props.x ?? 0) + moved.x, y: (props.y ?? 0) + moved.y };
            };

            const start = drawn(obj.baseProps!);
            for (const t of [0, 300, 600, 1000]) {
                const here = drawn(propsAt(t));
                expect(here.x).toBeCloseTo(start.x, 6);
                expect(here.y).toBeCloseTo(start.y, 6);
            }
        });

        it('scales away from a named edge', () => {
            rt.add({ obj, type: 'scale', to: { scale: 2 }, delay: 0, duration: 1000, anchor: 'left' });

            // The concrete endpoint as well as the invariant: a self-consistent
            // but mirrored formula would satisfy one and fail the other.
            expect(propsAt(1000).x).toBeCloseTo(50, 9);
            expect(anchorAt(propsAt(1000), 'left').x).toBeCloseTo(anchorAt(obj.baseProps!, 'left').x, 9);
        });

        it('resizes away from a named corner', () => {
            rt.add({ obj, type: 'resize', to: { width: 200, height: 200 }, delay: 0, duration: 1000, anchor: 'top-left' });

            const end = propsAt(1000);
            expect(end.x).toBeCloseTo(50, 9);
            expect(end.y).toBeCloseTo(50, 9);
        });

        it('skews about a named edge', () => {
            // Skew has its own case because the group matrix this borrows from
            // omits the term entirely.
            rt.add({ obj, type: 'skew', to: { skewX: 30 }, delay: 0, duration: 1000, anchor: 'bottom-left' });

            const start = anchorAt(obj.baseProps!, 'bottom-left');
            for (const t of [0, 400, 1000]) {
                const here = anchorAt(propsAt(t), 'bottom-left');
                expect(here.x).toBeCloseTo(start.x, 9);
                expect(here.y).toBeCloseTo(start.y, 9);
            }
        });

        it('lands the anchor on the target through a compound animation that also moves', () => {
            // The object follows its path and spins about its anchor at once.
            // Pinning the anchor to the path holds it still across the turn
            // for free — a fixed point does not move — so the corner travels
            // the whole path, rotation included, and ends exactly where the
            // user pointed.
            rt.add({
                obj, type: 'direct',
                to: { x: 400, y: 120, rotate: 60 },
                delay: 0, duration: 1000, anchor: 'top-left',
            });

            const end = propsAt(1000);
            expect(end.rotate).toBeCloseTo(60, 9);
            expect(anchorAt(end, 'top-left').x).toBeCloseTo(400, 9);
            expect(anchorAt(end, 'top-left').y).toBeCloseTo(120, 9);

            // Re-evaluate the same scene with no anchor to get the raw path.
            const bare = new Runtime(ASPECT);
            const bareObj = bare.spawn('box', { x: 0, y: 0, width: 100, height: 100 });
            bare.add({ obj: bareObj, type: 'direct', to: { x: 400, y: 120, rotate: 60 }, delay: 0, duration: 1000 });

            // At every instant the corner sits where the bare centre would —
            // from the first frame, through the turn, to the last.
            for (const t of [0, 300, 700, 1000]) {
                const p = propsAt(t);
                bare.seekAll(t);
                const raw = bare.getObject(bareObj.id)!.props;
                expect(anchorAt(p, 'top-left').x).toBeCloseTo(raw.x ?? 0, 9);
                expect(anchorAt(p, 'top-left').y).toBeCloseTo(raw.y ?? 0, 9);
            }
        });

        it('collapses onto the anchor at zero scale', () => {
            rt.add({ obj, type: 'scale', to: { scale: 0 }, delay: 0, duration: 1000, anchor: 'top-left' });

            const end = propsAt(1000);
            expect(Number.isFinite(end.x)).toBe(true);
            expect(end.x).toBeCloseTo(-50, 9);
            expect(end.y).toBeCloseTo(-50, 9);
        });
    });

    describe('projects that never asked for an anchor', () => {
        /** The same scene, evaluated with and without an anchor on its animation. */
        function compare(anim: Record<string, unknown>, anchor: AnchorPoint | undefined) {
            const runtime = new Runtime(ASPECT);
            const box = runtime.spawn('box', { x: 0, y: 0, width: 100, height: 100 });
            runtime.add({ obj: box, delay: 0, duration: 1000, ...anim, anchor } as never);
            return (t: number) => {
                runtime.seekAll(t);
                return runtime.getObject(box.id)!.props;
            };
        }

        const CASES = [
            { type: 'scale', to: { scale: 2.5 } },
            { type: 'rotate', to: { rotate: 137 } },
            { type: 'skew', to: { skewX: 22, skewY: -14 } },
            { type: 'resize', to: { width: 320, height: 45 } },
            // The movements too: a centre anchor rides a zero vector, so the
            // correction must vanish bit-exactly rather than approximately.
            { type: 'move', to: { x: 300, y: 200 } },
            { type: 'direct', to: { x: 300, y: 200 } },
            { type: 'waypoints', to: { x: 300, y: 200 }, waypoints: [{ x: 150, y: 100 }, { x: 260, y: 40 }] },
            {
                type: 'bezier', to: { x: 300, y: 200 },
                bezier: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 200, y: 200 }, { x: 300, y: 200 }],
            },
        ];

        it('evaluates identically with a centre anchor and with none', () => {
            // The regression guard. Bit-exact, not approximate: a 1e-16 drift
            // here would accumulate across a thirty-second export.
            for (const animation of CASES) {
                const centred = compare(animation, 'center');
                const bare = compare(animation, undefined);
                // Deliberately unround, so `eased` is never a clean fraction.
                for (const t of [0, 137, 500, 863, 1000]) {
                    expect(centred(t).x).toBe(bare(t).x);
                    expect(centred(t).y).toBe(bare(t).y);
                }
            }
        });

        it('does not move an object whose animation carries no transform', () => {
            rt.add({ obj, type: 'opacity', to: { opacity: 0 }, delay: 0, duration: 1000, anchor: 'top-left' });
            for (const t of [0, 500, 1000]) {
                expect(propsAt(t).x).toBe(0);
                expect(propsAt(t).y).toBe(0);
            }
        });
    });

    describe('a movement rides its anchor along the path', () => {
        /** A bare run of the same scene, for checking the anchor rides its path. */
        function bareRun(anim: Record<string, unknown>) {
            const bare = new Runtime(ASPECT);
            const bareObj = bare.spawn('box', { x: 0, y: 0, width: 100, height: 100 });
            bare.add({ obj: bareObj, delay: 0, duration: 1000, ...anim } as never);
            return (t: number) => {
                bare.seekAll(t);
                return bare.getObject(bareObj.id)!.props;
            };
        }

        it('lands the chosen corner on the target a move points at', () => {
            rt.add({ obj, type: 'move', to: { x: 300, y: 200 }, delay: 0, duration: 1000, anchor: 'top-left' });

            // From the very first frame the corner sits on the path's opening
            // point — where the centre used to be — so the body starts an
            // anchor's offset away and travels corner-first.
            const start = propsAt(0);
            expect(anchorAt(start, 'top-left').x).toBeCloseTo(0, 9);
            expect(anchorAt(start, 'top-left').y).toBeCloseTo(0, 9);

            // The centre used to land here; the corner does now.
            const end = propsAt(1000);
            expect(anchorAt(end, 'top-left').x).toBeCloseTo(300, 9);
            expect(anchorAt(end, 'top-left').y).toBeCloseTo(200, 9);
            expect(end.x).toBeCloseTo(350, 9);
            expect(end.y).toBeCloseTo(250, 9);
        });

        it('keeps the anchor on the path at every instant of the move', () => {
            rt.add({ obj, type: 'move', to: { x: 300, y: 200 }, delay: 0, duration: 1000, anchor: 'top-left' });
            const bare = bareRun({ type: 'move', to: { x: 300, y: 200 } });

            // The whole claim in one line: the corner sits where the bare
            // centre would, first frame to last.
            for (const t of [0, 137, 250, 500, 863, 1000]) {
                const p = propsAt(t);
                const raw = bare(t);
                expect(anchorAt(p, 'top-left').x).toBeCloseTo(raw.x ?? 0, 9);
                expect(anchorAt(p, 'top-left').y).toBeCloseTo(raw.y ?? 0, 9);
            }
        });

        it('hands the anchor from path to path across chained moves', () => {
            rt.add({ obj, type: 'move', to: { x: 300, y: 0 }, delay: 0, duration: 1000, anchor: 'top-left' });
            rt.add({ obj, type: 'move', to: { x: 600, y: 0 }, delay: 1000, duration: 1000, anchor: 'top-left' });

            // The corner rides the first path, then the second: at every
            // instant it sits where the bare centre would, across the handover
            // and whatever the easing is doing to the speed.
            const bareChained = new Runtime(ASPECT);
            const chainedObj = bareChained.spawn('box', { x: 0, y: 0, width: 100, height: 100 });
            bareChained.add({ obj: chainedObj, type: 'move', to: { x: 300, y: 0 }, delay: 0, duration: 1000 });
            bareChained.add({ obj: chainedObj, type: 'move', to: { x: 600, y: 0 }, delay: 1000, duration: 1000 });

            for (const t of [0, 500, 1000, 1250, 1500, 1750, 2000]) {
                const p = propsAt(t);
                bareChained.seekAll(t);
                const raw = bareChained.getObject(chainedObj.id)!.props;
                expect(anchorAt(p, 'top-left').x).toBeCloseTo(raw.x ?? 0, 9);
                expect(anchorAt(p, 'top-left').y).toBeCloseTo(raw.y ?? 0, 9);
            }

            expect(anchorAt(propsAt(2000), 'top-left').x).toBeCloseTo(600, 9);
        });

        it('rides a waypoints move onto its final point', () => {
            rt.add({
                obj, type: 'move',
                to: { x: 400, y: 100 },
                waypoints: [{ x: 150, y: 100 }, { x: 400, y: 100 }],
                delay: 0, duration: 1000, anchor: 'top-left',
            });
            const bare = bareRun({
                type: 'move',
                to: { x: 400, y: 100 },
                waypoints: [{ x: 150, y: 100 }, { x: 400, y: 100 }],
            });

            for (const t of [0, 250, 500, 750, 1000]) {
                const p = propsAt(t);
                const raw = bare(t);
                expect(anchorAt(p, 'top-left').x).toBeCloseTo(raw.x ?? 0, 9);
                expect(anchorAt(p, 'top-left').y).toBeCloseTo(raw.y ?? 0, 9);
            }

            const end = propsAt(1000);
            expect(anchorAt(end, 'top-left').x).toBeCloseTo(400, 9);
            expect(anchorAt(end, 'top-left').y).toBeCloseTo(100, 9);
        });

        it('holds the baseline until a delayed move starts, then pins', () => {
            rt.add({ obj, type: 'move', to: { x: 300, y: 0 }, delay: 500, duration: 1000, anchor: 'top-left' });

            // Before the delay the object is where it was authored: no
            // animation has claimed it yet.
            const before = propsAt(499);
            expect(before.x).toBe(0);
            expect(before.y).toBe(0);

            // The instant the move begins, the corner is on the path's
            // opening point.
            const first = propsAt(500);
            expect(anchorAt(first, 'top-left').x).toBeCloseTo(0, 9);
            expect(anchorAt(first, 'top-left').y).toBeCloseTo(0, 9);
        });

        it('lets an anchored move and an anchored pivot stand on one object', () => {
            // From the movement's first frame the ride owns where the object
            // sits, replacing the pivot's claim rather than summing with it —
            // summing would count the pivot twice. The corner still ends
            // exactly on the move's target.
            rt.add({ obj, type: 'rotate', to: { rotate: 90 }, delay: 0, duration: 1000, anchor: 'top-left' });
            rt.add({ obj, type: 'move', to: { x: 300, y: 0 }, delay: 0, duration: 1000, anchor: 'bottom-right' });

            const start = propsAt(0);
            expect(anchorAt(start, 'bottom-right').x).toBeCloseTo(0, 9);
            expect(anchorAt(start, 'bottom-right').y).toBeCloseTo(0, 9);

            const end = propsAt(1000);
            expect(end.rotate).toBeCloseTo(90, 9);
            expect(anchorAt(end, 'bottom-right').x).toBeCloseTo(300, 9);
            expect(anchorAt(end, 'bottom-right').y).toBeCloseTo(0, 9);
        });
    });

    describe('two anchored animations at once', () => {
        it('does not jump when a second anchor takes over', () => {
            // This is the case that fails if each frame is corrected once using
            // the most recent anchor: at the instant B becomes eligible, A's
            // rotation would be re-pivoted about B's anchor and the object would
            // teleport. Compensating each animation across its own step instead
            // lets B enter from zero.
            rt.add({ obj, type: 'rotate', to: { rotate: 90 }, delay: 0, duration: 1000, anchor: 'top-left' });
            rt.add({ obj, type: 'scale', to: { scale: 2 }, delay: 500, duration: 1000, anchor: 'bottom-right' });

            const samples = [496, 497, 498, 499, 500, 501, 502, 503, 504].map(t => {
                const p = propsAt(t);
                return { x: p.x, y: p.y };
            });

            const steps = samples.slice(1).map((p, i) =>
                Math.hypot(p.x - samples[i].x, p.y - samples[i].y));
            const median = [...steps].sort((a, b) => a - b)[Math.floor(steps.length / 2)];

            // No single millisecond may move the object far more than its
            // neighbours do — that is what a discontinuity looks like.
            for (const step of steps) {
                expect(step).toBeLessThanOrEqual(median * 4 + 1e-6);
            }
        });
    });

    describe('groups', () => {
        /** A group of two boxes spanning 0..200 x 0..100, pivoted at its centre. */
        function groupOfTwo(runtime: Runtime) {
            const left = runtime.spawn('box', { x: 50, y: 50, width: 100, height: 100 });
            const right = runtime.spawn('box', { x: 150, y: 50, width: 100, height: 100 });
            const group = runtime.spawn('group', {
                x: 100, y: 50, pivotX: 100, pivotY: 50,
                rotate: 0, scale: 1, scaleX: 1, scaleY: 1,
            });
            runtime.update(left, { groupId: group.id });
            runtime.update(right, { groupId: group.id });
            return group;
        }

        it('pivots a group about a corner of what it contains', () => {
            const group = groupOfTwo(rt);
            rt.add({ obj: group, type: 'rotate', to: { rotate: 90 }, delay: 0, duration: 1000, anchor: 'top-left' });

            // The group's members span 0..200 x 0..100 and its pivot sits at
            // their centre, so a top-left anchor is (-100, -50) from the pivot.
            // A quarter turn carries that to (50, -100), and the group's
            // position moves by the difference to hold the corner still.
            rt.seekAll(1000);
            const props = rt.getObject(group.id)!.props;
            expect(props.x).toBeCloseTo(100 + (-100 - 50), 6);
            expect(props.y).toBeCloseTo(50 + (-50 - -100), 6);
        });

        it('leaves a group alone when the anchor sits on its existing pivot', () => {
            const group = groupOfTwo(rt);
            rt.add({ obj: group, type: 'rotate', to: { rotate: 90 }, delay: 0, duration: 1000, anchor: 'center' });

            // A new group's pivot is already the centre of its members, so the
            // two agree and nothing shifts.
            rt.seekAll(1000);
            expect(rt.getObject(group.id)!.props.x).toBeCloseTo(100, 9);
            expect(rt.getObject(group.id)!.props.y).toBeCloseTo(50, 9);
        });

        it('does not let a moving member drag the pivot', () => {
            // Bounds come from the members' resting state, so an animation
            // inside the group cannot make the group's own pivot wander.
            const group = groupOfTwo(rt);
            const member = rt.getAllObjects().find(o => o.props.groupId === group.id)!;
            rt.add({ obj: member, type: 'move', to: { x: 900 }, delay: 0, duration: 1000 });
            rt.add({ obj: group, type: 'rotate', to: { rotate: 90 }, delay: 0, duration: 1000, anchor: 'top-left' });

            rt.seekAll(1000);
            const withMemberMoved = rt.getObject(group.id)!.props.x;

            const still = new Runtime(ASPECT);
            const stillGroup = groupOfTwo(still);
            still.add({ obj: stillGroup, type: 'rotate', to: { rotate: 90 }, delay: 0, duration: 1000, anchor: 'top-left' });
            still.seekAll(1000);

            expect(withMemberMoved).toBeCloseTo(still.getObject(stillGroup.id)!.props.x, 9);
        });
    });

    describe('plumbing', () => {
        it('carries the anchor onto the animation it creates', () => {
            // The field-by-field assembly in `add` silently drops anything it
            // does not name, which is why this is asserted rather than assumed.
            // `morphPaths` used to be the standing example; it is gone from
            // `AnimationConfig` now, because what it held was a second copy of
            // what `to.paths` already carried.
            const created = rt.add({ obj, type: 'rotate', to: { rotate: 45 }, delay: 0, duration: 500, anchor: 'right' });
            expect(created.anchor).toBe('right');
        });

        it('survives a save and reload', () => {
            rt.add({ obj, type: 'rotate', to: { rotate: 90 }, delay: 0, duration: 1000, anchor: 'top-left' });

            const restored = new Runtime(ASPECT);
            restored.setState(JSON.parse(JSON.stringify(rt.getState())));

            expect(restored.getAllAnimations()[0].anchor).toBe('top-left');
            restored.seekAll(1000);
            rt.seekAll(1000);
            expect(restored.getAllObjects()[0].props.x).toBeCloseTo(rt.getObject(obj.id)!.props.x, 9);
        });

        it('consults an injected size measurer', () => {
            // Text measures itself through Konva, which the engine cannot reach;
            // without this hook an anchored text object would pivot about its
            // declared box rather than its rendered one.
            rt.setSizeMeasure((type) => (type === 'box' ? { width: 200, height: 40 } : { width: 100, height: 100 }));
            rt.add({ obj, type: 'rotate', to: { rotate: 180 }, delay: 0, duration: 1000, anchor: 'top-left' });

            // Half turn about the top-left of a 200x40 box moves the centre by
            // twice the offset: (-100,-20) -> (100,20), so x shifts by -200.
            const end = propsAt(1000);
            expect(end.x).toBeCloseTo(-200, 6);
            expect(end.y).toBeCloseTo(-40, 6);
        });

        it('leaves design mode showing the untouched baseline', () => {
            rt.add({ obj, type: 'rotate', to: { rotate: 90 }, delay: 0, duration: 1000, anchor: 'top-left' });
            rt.setAnimationsSuppressed(true);
            rt.seekAll(1000);

            expect(rt.getObject(obj.id)!.props.x).toBe(0);
            expect(rt.getObject(obj.id)!.props.y).toBe(0);
        });

        it('rebuilds the correction from scratch when seeking backwards', () => {
            // The shift map is function-local, so nothing may accumulate across
            // evaluations of the same timestamp.
            rt.add({ obj, type: 'rotate', to: { rotate: 90 }, delay: 0, duration: 1000, anchor: 'top-left' });

            const forward = propsAt(700).x;
            propsAt(1000);
            propsAt(0);
            expect(propsAt(700).x).toBe(forward);
        });
    });
});

/**
 * What the editor is told about the gap between drawn and authored positions.
 *
 * The editor needs this number to turn a point the user clicked into the value
 * an animation has to store. The tempting definition — the object's rendered
 * position minus its authored one — is wrong in a way that is invisible until
 * an animation is running: that difference also contains the motion the
 * animation is producing, so using it cancels the movement being authored, and
 * an overlay drawn with it slides around instead of describing a fixed path.
 *
 * These tests pin the distinction. Only a pivot being held still, or a
 * movement's anchor riding its path, counts — the motion itself never does.
 */
describe('anchor compensation, as the editor reads it', () => {
    let rt: Runtime;
    let obj: SceneObject;

    beforeEach(() => {
        rt = new Runtime(ASPECT);
        obj = rt.spawn('box', { x: 0, y: 0, width: 100, height: 100 });
    });

    it('is zero for a move, however far through it the playhead is', () => {
        rt.add({ obj, type: 'move', to: { x: 300, y: 0 }, delay: 0, duration: 1000 });

        for (const t of [0, 250, 500, 750, 1000]) {
            rt.seekAll(t);
            // The object is drawn a long way from where it is authored here,
            // and none of it is compensation — it is the animation doing its
            // job. Reporting it would make the editor undo the move.
            expect(rt.getAnchorCompensation(obj.id)).toEqual({ x: 0, y: 0 });
        }
        expect(rt.getObject(obj.id)!.props.x).toBeCloseTo(300, 9);
    });

    it('reports the ride an anchored movement is holding', () => {
        rt.add({ obj, type: 'move', to: { x: 300, y: 0 }, delay: 0, duration: 1000, anchor: 'top-left' });
        rt.seekAll(1000);

        const drawn = rt.getObject(obj.id)!.props;
        const authored = rt.getObject(obj.id)!.baseProps!;
        const reported = rt.getAnchorCompensation(obj.id);

        // The corner is on the target, so the body is drawn an anchor's
        // offset away from where it is authored — and the rest of the gap is
        // the move doing its job, which is not compensation.
        expect(reported.x).toBeCloseTo(50, 9);
        expect(reported.y).toBeCloseTo(50, 9);
        expect(drawn.x).toBeCloseTo((authored.x ?? 0) + 300 + reported.x, 9);
        expect(drawn.y).toBeCloseTo((authored.y ?? 0) + reported.y, 9);
    });

    it('reports the displacement an anchored rotation is holding', () => {
        rt.add({ obj, type: 'rotate', to: { rotate: 90 }, delay: 0, duration: 1000, anchor: 'top-left' });
        rt.seekAll(1000);

        const drawn = rt.getObject(obj.id)!.props;
        const authored = rt.getObject(obj.id)!.baseProps!;
        const reported = rt.getAnchorCompensation(obj.id);

        // With nothing else moving the object, the whole gap is compensation.
        expect(reported.x).toBeCloseTo((drawn.x ?? 0) - (authored.x ?? 0), 9);
        expect(reported.y).toBeCloseTo((drawn.y ?? 0) - (authored.y ?? 0), 9);
        expect(reported.x === 0 && reported.y === 0).toBe(false);
    });

    it('separates a pivot from a move running alongside it', () => {
        rt.add({ obj, type: 'rotate', to: { rotate: 90 }, delay: 0, duration: 1000, anchor: 'top-left' });
        rt.add({ obj, type: 'move', to: { x: 300, y: 0 }, delay: 0, duration: 1000 });
        rt.seekAll(1000);

        const rotateOnly = new Runtime(ASPECT);
        const solo = rotateOnly.spawn('box', { x: 0, y: 0, width: 100, height: 100 });
        rotateOnly.add({ obj: solo, type: 'rotate', to: { rotate: 90 }, delay: 0, duration: 1000, anchor: 'top-left' });
        rotateOnly.seekAll(1000);

        // Adding a move changes where the object is drawn but not what the
        // anchor is compensating for.
        const both = rt.getAnchorCompensation(obj.id);
        const alone = rotateOnly.getAnchorCompensation(solo.id);
        expect(both.x).toBeCloseTo(alone.x, 9);
        expect(both.y).toBeCloseTo(alone.y, 9);
    });

    it('leaves nothing behind when the anchored animation is deleted', () => {
        const anim = rt.add({ obj, type: 'rotate', to: { rotate: 90 }, delay: 0, duration: 1000, anchor: 'top-left' });
        rt.seekAll(1000);
        expect(rt.getAnchorCompensation(obj.id)).not.toEqual({ x: 0, y: 0 });

        rt.removeAnimation(anim.id);
        rt.seekAll(1000);
        // A phantom here is what put objects at coordinates nobody asked for
        // the last time this was cached.
        expect(rt.getAnchorCompensation(obj.id)).toEqual({ x: 0, y: 0 });
    });

    it('drops back to zero when the animation is re-anchored to centre', () => {
        const anim = rt.add({ obj, type: 'rotate', to: { rotate: 90 }, delay: 0, duration: 1000, anchor: 'top-left' });
        rt.seekAll(1000);
        expect(rt.getAnchorCompensation(obj.id)).not.toEqual({ x: 0, y: 0 });

        rt.updateAnimation(anim.id, { anchor: 'center' });
        rt.seekAll(1000);
        expect(rt.getAnchorCompensation(obj.id)).toEqual({ x: 0, y: 0 });
    });

    it('does not carry across a scrub back before the animation starts', () => {
        rt.add({ obj, type: 'rotate', to: { rotate: 90 }, delay: 500, duration: 1000, anchor: 'top-left' });
        rt.seekAll(1500);
        expect(rt.getAnchorCompensation(obj.id)).not.toEqual({ x: 0, y: 0 });

        rt.seekAll(0);
        expect(rt.getAnchorCompensation(obj.id)).toEqual({ x: 0, y: 0 });
    });
});

describe('anchor compensation does not outlive its project', () => {
    it('is forgotten when a different project is loaded over it', () => {
        const rt = new Runtime(ASPECT);
        const obj = rt.spawn('box', { x: 0, y: 0, width: 100, height: 100 });
        rt.add({ obj, type: 'rotate', to: { rotate: 90 }, delay: 0, duration: 1000, anchor: 'top-left' });
        rt.seekAll(1000);
        expect(rt.getAnchorCompensation(obj.id)).not.toEqual({ x: 0, y: 0 });

        // The same object id, deliberately: ids collide across projects far more
        // readily than they look like they should, and a phantom offset carried
        // in from a project that is no longer open is the worst version of this
        // bug because nothing on screen explains it.
        const carried = rt.getState();
        rt.setState({
            ...carried,
            scenes: carried.scenes?.map(scene => ({ ...scene, animations: [] })) ?? [],
        });

        expect(rt.getAnchorCompensation(obj.id)).toEqual({ x: 0, y: 0 });
    });
});
