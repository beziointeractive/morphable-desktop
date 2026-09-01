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
import type { SceneObject } from './Types';
import { getObjectSizeFromProps } from '@/lib/spatial/objectSize';

/**
 * Moving an object that is being animated.
 *
 * Where an object is *drawn* and where it is *authored* are two different
 * things the moment an animation touches its position, and every bug this suite
 * exists for came from confusing them. The invariants below are all one claim
 * said different ways: **a move displaces the object by exactly the distance
 * asked for, at any playhead, and changes nothing else.**
 *
 * The two failures that prompted these tests are worth naming, because both
 * passed every test that existed at the time:
 *
 *   - a correction was applied twice, so a move near the end of an animation
 *     sent the object to negative coordinates;
 *   - the correction was cached and never invalidated, so an object that had
 *     once been animated kept being displaced by a stale value long after.
 *
 * Neither is expressible as "the code calls the right function". Both are
 * caught by asserting the displacement.
 */

const ASPECT = 'youtube_video';

describe('translateObject', () => {
    let rt: Runtime;
    let obj: SceneObject;

    beforeEach(() => {
        rt = new Runtime(ASPECT);
        obj = rt.spawn('box', { x: 0, y: 0, width: 100, height: 100 });
    });

    /** Where the object is drawn at a given moment. */
    const renderedAt = (time: number) => {
        rt.seekAll(time);
        const props = rt.getObject(obj.id)!.props;
        return { x: props.x, y: props.y };
    };

    describe('a move displaces the object by exactly the distance asked for', () => {
        it('holds at every point of a move animation, including its end', () => {
            // The reported bug: at the end of the animation the object went to
            // negative coordinates instead of following the pointer.
            rt.add({ obj, type: 'move', to: { x: 300, y: 200 }, delay: 0, duration: 1000 });

            for (const t of [0, 250, 500, 999, 1000, 2000]) {
                const fresh = new Runtime(ASPECT);
                const box = fresh.spawn('box', { x: 0, y: 0, width: 100, height: 100 });
                fresh.add({ obj: box, type: 'move', to: { x: 300, y: 200 }, delay: 0, duration: 1000 });

                fresh.seekAll(t);
                const before = { ...fresh.getObject(box.id)!.props };
                fresh.translateObject(box.id, 30, -20);
                fresh.seekAll(t);
                const after = fresh.getObject(box.id)!.props;

                expect(after.x! - before.x!).toBeCloseTo(30, 9);
                expect(after.y! - before.y!).toBeCloseTo(-20, 9);
            }
        });

        it('moves the whole animation, not just the object', () => {
            // The stronger statement: the displacement is the same at every
            // moment, so the motion keeps its shape and only its location moves.
            rt.add({ obj, type: 'move', to: { x: 300, y: 200 }, delay: 0, duration: 1000 });
            const before = [0, 300, 700, 1000].map(renderedAt);

            rt.translateObject(obj.id, 45, 15);
            const after = [0, 300, 700, 1000].map(renderedAt);

            after.forEach((point, i) => {
                expect(point.x! - before[i].x!).toBeCloseTo(45, 9);
                expect(point.y! - before[i].y!).toBeCloseTo(15, 9);
            });
        });

        it('holds for an object with no animation at all', () => {
            // The commonest object in any project, and the case a fix that
            // leaned on re-evaluation alone would silently miss: nothing
            // evaluates an object that owns no animation, so its rendered state
            // would never catch up with the document.
            rt.translateObject(obj.id, 60, 40);

            expect(rt.getObject(obj.id)!.baseProps!.x).toBeCloseTo(60, 9);
            expect(rt.getObject(obj.id)!.props.x).toBeCloseTo(60, 9);
            expect(rt.getObject(obj.id)!.props.y).toBeCloseTo(40, 9);
        });

        it('holds after the animations that once moved it are deleted', () => {
            // The stale-correction bug: an object that had been animated kept
            // being displaced by a value nothing recomputed.
            const anim = rt.add({ obj, type: 'move', to: { x: 300 }, delay: 0, duration: 1000 });
            rt.seekAll(1000);
            rt.removeAnimation(anim.id);

            const before = { ...rt.getObject(obj.id)!.props };
            rt.translateObject(obj.id, 25, 0);
            expect(rt.getObject(obj.id)!.props.x! - before.x!).toBeCloseTo(25, 9);
        });

        it('holds in design mode, after scrubbing into an animation', () => {
            // Design mode evaluates no animation, so a correction computed for
            // one is doubly wrong there.
            rt.add({ obj, type: 'move', to: { x: 300 }, delay: 0, duration: 1000 });
            rt.seekAll(1000);
            rt.setAnimationsSuppressed(true);

            const before = { ...rt.getObject(obj.id)!.props };
            rt.translateObject(obj.id, 35, 0);
            const after = rt.getObject(obj.id)!.props;

            expect(after.x! - before.x!).toBeCloseTo(35, 9);
            expect(rt.getObject(obj.id)!.baseProps!.x! - 0).toBeCloseTo(35, 9);
        });

        it('holds for waypoints and bezier motion', () => {
            const withPath = rt.spawn('box', { x: 0, y: 0, width: 50, height: 50 });
            rt.add({
                obj: withPath, type: 'waypoints',
                to: { x: 200, y: 0 },
                waypoints: [{ x: 0, y: 0 }, { x: 100, y: 80 }, { x: 200, y: 0 }],
                delay: 0, duration: 1000,
            });

            rt.seekAll(500);
            const before = { ...rt.getObject(withPath.id)!.props };
            rt.translateObject(withPath.id, 10, 10);
            rt.seekAll(500);
            const after = rt.getObject(withPath.id)!.props;

            expect(after.x! - before.x!).toBeCloseTo(10, 9);
            expect(after.y! - before.y!).toBeCloseTo(10, 9);
        });
    });

    describe('moves compose', () => {
        it('two moves equal one move by the sum', () => {
            // Compounding was what turned the original bug from wrong into
            // catastrophic, so it gets its own assertion.
            rt.add({ obj, type: 'move', to: { x: 300, y: 100 }, delay: 0, duration: 1000 });
            rt.translateObject(obj.id, 20, 5);
            rt.translateObject(obj.id, 30, 10);

            const twice = rt.snapshotPosition(obj.id)!;

            const once = new Runtime(ASPECT);
            const box = once.spawn('box', { x: 0, y: 0, width: 100, height: 100 });
            once.add({ obj: box, type: 'move', to: { x: 300, y: 100 }, delay: 0, duration: 1000 });
            once.translateObject(box.id, 50, 15);
            const single = once.snapshotPosition(box.id)!;

            expect(twice.props.x).toBeCloseTo(single.props.x!, 9);
            expect(twice.props.y).toBeCloseTo(single.props.y!, 9);
            expect(twice.animations[0].to!.x).toBeCloseTo(single.animations[0].to!.x!, 9);
            expect(twice.animations[0].to!.y).toBeCloseTo(single.animations[0].to!.y!, 9);
        });

        it('is exactly reversible', () => {
            // Restored, not translated back: undoing by subtracting the same
            // distance drifts a fraction each time in binary floating point.
            // Compared on the positional state alone, since evaluating an
            // animation legitimately fills in defaults elsewhere.
            rt.add({ obj, type: 'move', to: { x: 300, y: 100 }, delay: 0, duration: 1000 });
            const before = JSON.stringify(rt.snapshotPosition(obj.id));

            const snapshot = rt.translateObject(obj.id, 37.3, -11.7)!;
            rt.restorePosition(snapshot);

            expect(JSON.stringify(rt.snapshotPosition(obj.id))).toBe(before);
        });

        it('reverses a fractional move without drift, repeatedly', () => {
            rt.add({ obj, type: 'move', to: { x: 300, y: 100 }, delay: 0, duration: 1000 });
            const before = JSON.stringify(rt.snapshotPosition(obj.id));

            for (let i = 0; i < 20; i++) {
                const snapshot = rt.translateObject(obj.id, 0.1, 0.3)!;
                rt.restorePosition(snapshot);
            }

            expect(JSON.stringify(rt.snapshotPosition(obj.id))).toBe(before);
        });
    });

    describe('a move changes position and nothing else', () => {
        it('leaves every other property untouched', () => {
            rt.update(obj, { rotate: 30, scale: 1.5, opacity: 0.5 });
            rt.add({ obj, type: 'move', to: { x: 300 }, delay: 0, duration: 1000 });

            rt.translateObject(obj.id, 10, 10);
            const props = rt.getObject(obj.id)!.baseProps!;
            expect(props.rotate).toBe(30);
            expect(props.scale).toBe(1.5);
            expect(props.opacity).toBe(0.5);
        });

        it('does not give a one-axis target a second axis', () => {
            // A `to` naming only x leaves y free to follow the object; writing
            // one in would pin an axis the animation deliberately left open.
            rt.add({ obj, type: 'move', to: { x: 300 }, delay: 0, duration: 1000 });
            rt.translateObject(obj.id, 10, 10);

            const to = rt.getAllAnimations()[0].to;
            expect(to.x).toBeCloseTo(310, 9);
            expect(to.y).toBeUndefined();
        });

        it('leaves a derived start derived', () => {
            rt.add({ obj, type: 'move', to: { x: 300 }, delay: 0, duration: 1000 });
            rt.translateObject(obj.id, 40, 0);

            const anim = rt.getAllAnimations()[0];
            expect(anim.hasCustomFrom).toBeFalsy();
            // Re-derived from the new baseline rather than frozen at the old one.
            expect(anim.from.x).toBeCloseTo(40, 9);
        });

        it('carries an authored start along', () => {
            rt.add({
                obj, type: 'move',
                from: { x: 50 }, to: { x: 300 },
                hasCustomFrom: true,
                delay: 0, duration: 1000,
            });
            rt.translateObject(obj.id, 40, 0);

            const anim = rt.getAllAnimations()[0];
            expect(anim.from.x).toBeCloseTo(90, 9);
            expect(anim.to.x).toBeCloseTo(340, 9);
        });
    });

    describe('a transform carries its animation too', () => {
        it('resizes the whole animation, so the object stays where it was put', () => {
            // The same hazard as the drag, for size: without carrying the
            // target along, the animation would decide the width on its own at
            // the end and the resize would spring back.
            rt.add({ obj, type: 'resize', to: { width: 200, height: 200 }, delay: 0, duration: 1000 });
            rt.seekAll(1000);
            const before = rt.getObject(obj.id)!.props.width!;

            rt.transformObject(obj.id, [{ key: 'width', factor: 1.5 }]);
            rt.seekAll(1000);

            expect(rt.getObject(obj.id)!.props.width!).toBeCloseTo(before * 1.5, 9);
            // The authored size grew by the same ratio, so the motion kept its
            // proportions rather than being stretched at one end.
            expect(rt.getObject(obj.id)!.baseProps!.width!).toBeCloseTo(150, 9);
        });

        it('rotates the whole animation', () => {
            rt.add({ obj, type: 'rotate', to: { rotate: 90 }, delay: 0, duration: 1000 });
            rt.seekAll(1000);

            rt.transformObject(obj.id, [{ key: 'rotate', delta: 30 }]);
            rt.seekAll(1000);

            expect(rt.getObject(obj.id)!.props.rotate!).toBeCloseTo(120, 9);
            expect(rt.getObject(obj.id)!.baseProps!.rotate!).toBeCloseTo(30, 9);
        });

        it('leaves a factor-style animation alone when the size changes', () => {
            // `scale` multiplies whatever width the object has, so resizing the
            // object already changes what the animation produces. Scaling the
            // target as well would apply the change twice.
            rt.add({ obj, type: 'scale', to: { scale: 2 }, delay: 0, duration: 1000 });
            rt.seekAll(1000);

            rt.transformObject(obj.id, [{ key: 'width', factor: 1.5 }]);

            expect(rt.getAllAnimations()[0].to.scale).toBe(2);
            expect(rt.getObject(obj.id)!.baseProps!.width!).toBeCloseTo(150, 9);
        });

        it('is exactly reversible', () => {
            rt.add({ obj, type: 'resize', to: { width: 200 }, delay: 0, duration: 1000 });
            const before = JSON.stringify(rt.snapshotPosition(obj.id, ['width', 'rotate']));

            const snapshot = rt.transformObject(obj.id, [
                { key: 'width', factor: 1.37 },
                { key: 'rotate', delta: 12.5 },
            ])!;
            rt.restorePosition(snapshot);

            expect(JSON.stringify(rt.snapshotPosition(obj.id, ['width', 'rotate']))).toBe(before);
        });
    });

    describe('the frame never drifts from the document', () => {
        it('restores working values a gesture left in the frame', () => {
            // A transform banks the node's scale into concrete dimensions and
            // resets the scale, writing both to the frame as it goes. If an
            // edit then patched only what it changed, that reset would stay
            // behind and disagree with the document — and since nothing
            // re-evaluates an object with no animation, it would never recover.
            // Repeating the gesture shrank the object each time until it was
            // gone, and undo could not bring it back because the damage was in
            // the frame rather than in the project.
            const box = rt.spawn('box', { x: 0, y: 0, width: 100, height: 100, scale: 2 });
            const rendered = (box.props.width ?? 0) * (box.props.scale ?? 1);
            expect(rendered).toBe(200);

            // Mid-gesture the frame is written with the scale banked in.
            rt.update(box, { width: 300, height: 300, scale: 1 }, true);

            // The gesture commits as a ratio on the document.
            rt.transformObject(box.id, [
                { key: 'width', factor: 1.5 },
                { key: 'height', factor: 1.5 },
            ]);

            const after = rt.getObject(box.id)!;
            expect(after.baseProps!.width).toBeCloseTo(150, 9);
            // The frame agrees with the document again, so the object renders
            // at the size the gesture asked for.
            expect((after.props.width ?? 0) * (after.props.scale ?? 1)).toBeCloseTo(300, 6);
        });

        it('resizes an object that carries only a size, not a width', () => {
            // A freshly spawned object has a `size` and no `width` at all.
            // Treating that absence as the neutral 1 resized it to a pixel and
            // a half, which read as the object vanishing.
            const box = rt.spawn('box', { x: 0, y: 0, size: 100 });
            expect(box.baseProps!.width).toBeUndefined();

            rt.transformObject(box.id, [
                { key: 'width', factor: 1.5 },
                { key: 'height', factor: 1.5 },
                { key: 'size', factor: 1.5 },
            ]);

            const after = rt.getObject(box.id)!.baseProps!;
            expect(after.width).toBeCloseTo(150, 9);
            expect(after.height).toBeCloseTo(150, 9);
            expect(after.size).toBeCloseTo(150, 9);
        });

        it('does not shrink under repeated gestures', () => {
            const box = rt.spawn('box', { x: 0, y: 0, width: 100, height: 100, scale: 2 });

            for (let i = 0; i < 5; i++) {
                const before = rt.getObject(box.id)!.props;
                const rendered = (before.width ?? 0) * (before.scale ?? 1);
                rt.update(rt.getObject(box.id)!, { width: rendered, height: rendered, scale: 1 }, true);
                rt.transformObject(box.id, [{ key: 'width', factor: 1 }, { key: 'height', factor: 1 }]);

                const after = rt.getObject(box.id)!.props;
                expect((after.width ?? 0) * (after.scale ?? 1)).toBeCloseTo(200, 6);
            }
        });
    });

    describe('undoing a resize', () => {
        /** The size the object draws at, which is what the user judges undo by. */
        const drawnSize = (id: string) => {
            const o = rt.getObject(id)!;
            return getObjectSizeFromProps(o.type, o.props);
        };

        /** A resize as the transformer commits one, and the reversal of it. */
        const resize = (id: string, factor: number) => rt.transformObject(id, [
            { key: 'width', factor },
            { key: 'size', factor },
            { key: 'height', factor },
        ]);

        it('puts back the size of an object that carried only a size', () => {
            // Every object the toolbar spawns is authored this way: a `size`
            // and no dimensions. The resize resolves a concrete `width` and
            // `height` for it, and undo has to take those back — restoring
            // `size` alone left the resolved width standing, and width wins
            // wherever an object is measured, so the object stayed enlarged.
            const box = rt.spawn('box', { x: 0, y: 0, size: 100 });

            const snapshot = resize(box.id, 2)!;
            expect(drawnSize(box.id)).toEqual({ width: 200, height: 200 });

            rt.restorePosition(snapshot);

            expect(drawnSize(box.id)).toEqual({ width: 100, height: 100 });
            expect(rt.getObject(box.id)!.baseProps!.width).toBeUndefined();
            expect(rt.getObject(box.id)!.baseProps!.height).toBeUndefined();
            expect(rt.getObject(box.id)!.baseProps!.size).toBeCloseTo(100, 9);
        });

        it('puts back the dimensions of an object that carried both', () => {
            const box = rt.spawn('box', { x: 0, y: 0, width: 120, height: 60 });

            const snapshot = resize(box.id, 1.5)!;
            rt.restorePosition(snapshot);

            expect(rt.getObject(box.id)!.baseProps!.width).toBeCloseTo(120, 9);
            expect(rt.getObject(box.id)!.baseProps!.height).toBeCloseTo(60, 9);
        });

        it('gives an object no size it did not already have', () => {
            // `size` is only the single-number spelling of width and height.
            // Scaling the multiplicative identity in its place wrote the
            // gesture's own ratio onto the object as a size, and undo had
            // nothing to restore it to.
            const box = rt.spawn('box', { x: 0, y: 0, width: 100, height: 100 });

            resize(box.id, 2);

            expect(rt.getObject(box.id)!.baseProps!.size).toBeUndefined();
            expect(rt.getObject(box.id)!.props.size).toBeUndefined();
        });

        it('survives a resize and undo repeated, without drift', () => {
            const box = rt.spawn('box', { x: 0, y: 0, size: 100 });

            for (let i = 0; i < 5; i++) {
                const snapshot = resize(box.id, 1.37)!;
                rt.restorePosition(snapshot);
                expect(drawnSize(box.id)).toEqual({ width: 100, height: 100 });
            }
        });
    });

    describe('scaling a group', () => {
        it('records the stretch on the group itself', () => {
            const group = rt.spawn('group', {
                x: 100, y: 50, pivotX: 100, pivotY: 50,
                rotate: 0, scale: 1, scaleX: 1, scaleY: 1,
            });

            rt.transformObject(group.id, [
                { key: 'scaleX', factor: 2 },
                { key: 'scaleY', factor: 1.5 },
            ]);

            expect(rt.getObject(group.id)!.baseProps!.scaleX).toBeCloseTo(2, 9);
            expect(rt.getObject(group.id)!.baseProps!.scaleY).toBeCloseTo(1.5, 9);
        });

        it('starts a missing factor from one rather than from nothing', () => {
            // A ratio applied to an absent property must not treat it as zero,
            // which would collapse the object the gesture meant to enlarge.
            const bare = rt.spawn('group', { x: 0, y: 0, pivotX: 0, pivotY: 0 });

            rt.transformObject(bare.id, [{ key: 'scaleX', factor: 2 }]);

            expect(rt.getObject(bare.id)!.baseProps!.scaleX).toBeCloseTo(2, 9);
        });
    });

    describe('the moment an edit is made at', () => {
        it('uses the time it is given, not the clock the engine keeps', () => {
            // The engine stops advancing its clock once nothing in the scene
            // depends on time, while the playhead carries on to the end of the
            // project. An edit belongs where the user is looking, so the caller
            // that knows the difference says which moment it means.
            rt.add({ obj, type: 'move', to: { x: 400 }, delay: 0, duration: 1000 });

            // The engine last evaluated at the end; the edit is made at the
            // midpoint, where the object renders halfway along.
            rt.seekAll(1000);
            rt.translateObject(obj.id, 50, 0, 500);

            // Evaluated at 500: halfway between the shifted ends, 50 and 450.
            expect(rt.getObject(obj.id)!.props.x).toBeCloseTo(250, 9);
        });

        it('falls back to the engine clock when no moment is given', () => {
            rt.add({ obj, type: 'move', to: { x: 400 }, delay: 0, duration: 1000 });
            rt.seekAll(1000);
            rt.translateObject(obj.id, 50, 0);

            expect(rt.getObject(obj.id)!.props.x).toBeCloseTo(450, 9);
        });
    });

    describe('updateAuthored', () => {
        it('writes the document without putting the authored value on screen', () => {
            // The teleport: writing a baseline through the ordinary path put it
            // straight into `props`, so the canvas showed the authored value
            // until the next seek.
            rt.add({ obj, type: 'move', to: { x: 300 }, delay: 0, duration: 1000 });
            rt.seekAll(1000);

            rt.updateAuthored(rt.getObject(obj.id)!, { x: 50 });

            expect(rt.getObject(obj.id)!.baseProps!.x).toBe(50);
            // The frame still reflects the animation, which at its end is `to`.
            expect(rt.getObject(obj.id)!.props.x).toBeCloseTo(300, 9);
        });

        it('updates the frame for an object with no animation', () => {
            rt.updateAuthored(obj, { x: 75 });
            expect(rt.getObject(obj.id)!.props.x).toBe(75);
        });
    });
});

/**
 * Deleting an animation off an object that has since been moved.
 *
 * Removing an animation is an edit to the document, so the object belongs
 * wherever the document now says — which after a move is not where it was when
 * the animation was first added. The runtime used to restore the animation's
 * `initialProps`, a snapshot frozen at the moment it was created, and write it
 * straight to the frame. The object jumped back to a position the project no
 * longer held anywhere, while its baseline and its motion path stayed at the
 * edited one, so object and path visibly came apart.
 *
 * Every test here asserts the same thing twice over: the object is drawn where
 * it is authored, and it is authored where the user last put it.
 */
describe('deleting an animation', () => {
    let rt: Runtime;
    let obj: SceneObject;

    beforeEach(() => {
        rt = new Runtime('youtube_video');
        obj = rt.spawn('box', { x: 0, y: 0, width: 100, height: 100 });
    });

    /** Drawn and authored positions, which must not disagree once nothing animates. */
    const positions = () => {
        const live = rt.getObject(obj.id)!;
        return { drawn: live.props.x ?? 0, authored: live.baseProps!.x ?? 0 };
    };

    it('leaves the object where it was moved to, not where it started', () => {
        const anim = rt.add({ obj, type: 'move', to: { x: 300, y: 0 }, delay: 0, duration: 1000 });
        rt.seekAll(1000);
        rt.transformObject(obj.id, [{ key: 'x', delta: 50 }], 1000);

        rt.removeAnimation(anim.id);

        // 50, the distance dragged — not 0, the position the animation
        // remembered from before the drag happened.
        expect(positions()).toEqual({ drawn: 50, authored: 50 });
    });

    it('survives the move being deleted from a scrubbed playhead', () => {
        const anim = rt.add({ obj, type: 'move', to: { x: 300, y: 0 }, delay: 0, duration: 1000 });
        rt.seekAll(1000);
        rt.transformObject(obj.id, [{ key: 'x', delta: 50 }], 1000);

        // Halfway through the animation the object is drawn well away from its
        // authored position; deleting from here must still land on the document.
        rt.seekAll(500);
        rt.removeAnimation(anim.id);

        expect(positions()).toEqual({ drawn: 50, authored: 50 });
    });

    it('puts an untouched object back on its baseline', () => {
        const anim = rt.add({ obj, type: 'move', to: { x: 300, y: 0 }, delay: 0, duration: 1000 });
        rt.seekAll(1000);

        rt.removeAnimation(anim.id);

        expect(positions()).toEqual({ drawn: 0, authored: 0 });
    });

    it('respects the playhead when other animations remain', () => {
        const first = rt.add({ obj, type: 'move', to: { x: 200, y: 0 }, delay: 0, duration: 1000 });
        const second = rt.add({ obj, type: 'move', to: { x: 500, y: 0 }, delay: 1000, duration: 1000 });

        // Deleting the later animation with the playhead at rest at the start.
        // The object belongs at the start of the first move, not parked at the
        // end of it because that is the animation that happens to precede the
        // deleted one.
        rt.seekAll(0);
        rt.removeAnimation(second.id);

        expect(rt.getObject(obj.id)!.props.x).toBeCloseTo(0, 9);
        expect(rt.getObjectAnimations(obj.id).map(a => a.id)).toEqual([first.id]);
    });

    it('keeps a repeated add-move-delete cycle from drifting', () => {
        for (let i = 0; i < 3; i++) {
            const anim = rt.add({ obj, type: 'move', to: { x: 300, y: 0 }, delay: 0, duration: 1000 });
            rt.seekAll(1000);
            rt.transformObject(obj.id, [{ key: 'x', delta: 10 }], 1000);
            rt.removeAnimation(anim.id);
        }

        // Three drags of 10, and nothing else accumulated along the way.
        expect(positions()).toEqual({ drawn: 30, authored: 30 });
    });
});

/**
 * Where an animation reads its starting value from.
 *
 * Every animation carries `initialProps`, a snapshot of the object taken when
 * it was added. Snapshots go stale — this suite exists largely because one did
 * — and evaluation still lists that snapshot among the places it will look for
 * a starting value. It sits below the live sources, so it only decides anything
 * when none of them hold the key, and the tests below pin that ordering rather
 * than the snapshot's contents.
 *
 * The case that matters to a user is the shape one: reshape an object after
 * giving it a morph, and the morph has to begin from the outline that is there
 * now, not the one that was there when it was created.
 */
describe('an animation starts from live state, not a snapshot', () => {
    const square = (n: number) => [
        { x: 0, y: 0 }, { x: n, y: 0 }, { x: n, y: n }, { x: 0, y: n },
    ];

    it('morphs from the reshaped outline, not the one captured at add time', () => {
        const rt = new Runtime('youtube_video');
        const shape = rt.spawn('shape', { x: 0, y: 0, width: 100, height: 100, pathPoints: square(100) });
        rt.add({ obj: shape, type: 'morph', delay: 0, duration: 1000, to: { pathPoints: square(400) } });

        // Reshaping after the fact is the whole point: the snapshot still holds
        // the 100-unit outline, and a shape stores `pathPoints` rather than
        // `paths`, so the lookup genuinely falls past the first two candidates.
        rt.updateAuthored(shape, { pathPoints: square(200) } as never);

        rt.seekAll(0);
        const outline = (rt.getObject(shape.id)!.props.pathPoints ?? []).map(p => p.x);
        expect(outline).toEqual([0, 200, 200, 0]);
    });

    it('lets a running animation, not a snapshot, own a property the document never holds', () => {
        const rt = new Runtime('youtube_video');
        const text = rt.spawn('text', { x: 0, y: 0, text: 'hi', width: 100, height: 40 });
        rt.add({ obj: text, type: 'blur', to: { blur: 1 }, delay: 0, duration: 1000 });

        // A spawned text object carries no `blur`, so mid-animation the value
        // exists only on the rendered frame. Adding a second animation there
        // snapshots it, and that snapshot must not become anyone's starting
        // point once the animation that produced it has finished.
        rt.seekAll(500);
        const second = rt.add({ obj: text, type: 'blur', to: { blur: 1 }, delay: 2000, duration: 1000 });
        expect(rt.getObjectAnimations(text.id).find(a => a.id === second.id)!.initialProps?.blur).toBe(0.5);

        rt.seekAll(2250);
        // 1 from the finished animation carried through the fold — not 0.625,
        // the value a start of 0.5 would have produced.
        expect(rt.getObject(text.id)!.props.blur).toBe(1);
    });
});

/**
 * Animations with no duration.
 *
 * A zero duration means "apply this the moment the playhead reaches it" — a
 * step, not an interpolation. It is how a property is set outright partway
 * through a scene without a tween carrying it there, and how an object's
 * starting state is pinned at 0s without spending any of the timeline on it.
 *
 * The engine already treated a zero duration as full progress; nothing pinned
 * that behaviour, so these tests state it before anything else comes to depend
 * on it.
 */
describe('a zero-duration animation', () => {
    let rt: Runtime;
    let obj: SceneObject;

    beforeEach(() => {
        rt = new Runtime('youtube_video');
        obj = rt.spawn('box', { x: 0, y: 0, width: 100, height: 100 });
    });

    const xAt = (time: number) => {
        rt.seekAll(time);
        return rt.getObject(obj.id)!.props.x;
    };

    it('steps at its delay rather than easing into place', () => {
        rt.add({ obj, type: 'move', to: { x: 300, y: 0 }, delay: 1000, duration: 0 });

        expect(xAt(0)).toBe(0);
        expect(xAt(999)).toBe(0);
        // No midpoint exists to be caught halfway: the value changes between one
        // millisecond and the next and stays changed.
        expect(xAt(1000)).toBe(300);
        expect(xAt(1001)).toBe(300);
        expect(xAt(5000)).toBe(300);
    });

    it('applies on the first frame when placed at the start', () => {
        rt.add({ obj, type: 'move', to: { x: 300, y: 0 }, delay: 0, duration: 0 });
        expect(xAt(0)).toBe(300);
    });

    it('hands its value to the animation that follows it', () => {
        rt.add({ obj, type: 'move', to: { x: 300, y: 0 }, delay: 0, duration: 0 });
        const next = rt.add({ obj, type: 'move', to: { x: 500, y: 0 }, delay: 1000, duration: 1000 });

        // Setting a state for the next animation to start from is most of the
        // point of a zero-duration step, so the chaining has to see it.
        expect(rt.getObjectAnimations(obj.id).find(a => a.id === next.id)!.from?.x).toBe(300);
        expect(xAt(1500)).toBeCloseTo(400, 9);
        expect(xAt(2000)).toBeCloseTo(500, 9);
    });

    it('leaves the document alone, as any animation does', () => {
        rt.add({ obj, type: 'move', to: { x: 300, y: 0 }, delay: 0, duration: 0 });
        rt.seekAll(0);
        expect(rt.getObject(obj.id)!.baseProps!.x).toBe(0);
    });

    it('takes a step back off again when it is deleted', () => {
        const anim = rt.add({ obj, type: 'move', to: { x: 300, y: 0 }, delay: 0, duration: 0 });
        rt.seekAll(0);
        expect(rt.getObject(obj.id)!.props.x).toBe(300);

        rt.removeAnimation(anim.id);
        expect(rt.getObject(obj.id)!.props.x).toBe(0);
    });

    it('snaps compound waypoints animation with 0 duration to final waypoint', () => {
        rt.add({
            obj,
            type: 'move',
            waypoints: [{ x: 50, y: 50 }, { x: 150, y: 100 }, { x: 300, y: 200 }],
            delay: 500,
            duration: 0,
        });
        rt.seekAll(0);
        expect(rt.getObject(obj.id)!.props.x).toBe(0);
        expect(rt.getObject(obj.id)!.props.y).toBe(0);

        rt.seekAll(500);
        expect(rt.getObject(obj.id)!.props.x).toBe(300);
        expect(rt.getObject(obj.id)!.props.y).toBe(200);

        rt.seekAll(1000);
        expect(rt.getObject(obj.id)!.props.x).toBe(300);
        expect(rt.getObject(obj.id)!.props.y).toBe(200);
    });

    it('snaps compound bezier animation with 0 duration to final bezier endpoint', () => {
        rt.add({
            obj,
            type: 'move',
            bezier: [
                { x: 0, y: 0 },
                { x: 50, y: 100 },
                { x: 150, y: 100 },
                { x: 250, y: 250 },
            ],
            delay: 300,
            duration: 0,
        });
        rt.seekAll(0);
        expect(rt.getObject(obj.id)!.props.x).toBe(0);
        expect(rt.getObject(obj.id)!.props.y).toBe(0);

        rt.seekAll(300);
        expect(rt.getObject(obj.id)!.props.x).toBe(250);
        expect(rt.getObject(obj.id)!.props.y).toBe(250);
    });
});
