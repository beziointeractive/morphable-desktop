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
import { useEditorStore } from './editorStore';

/**
 * The staging form's own state, which is where a half-typed number lands before
 * anything is committed to the document.
 */

const editor = () => useEditorStore.getState();

describe('updateStagedPoint', () => {
    beforeEach(() => {
        useEditorStore.setState({ stagedPoints: [{ x: 10, y: 20 }, { x: 30, y: 40 }] });
    });

    it('moves the point it is given', () => {
        editor().updateStagedPoint(1, 300, 400);

        expect(editor().stagedPoints).toEqual([{ x: 10, y: 20 }, { x: 300, y: 400 }]);
    });

    it('refuses a coordinate that is not a number', () => {
        // B-50: clearing a waypoint's X box parses to NaN, and a NaN written
        // here is committed into the animation and saved with the project.
        editor().updateStagedPoint(0, Number.NaN, 99);
        editor().updateStagedPoint(0, 99, Number.NaN);

        expect(editor().stagedPoints[0]).toEqual({ x: 10, y: 20 });
    });

    it('refuses an infinity', () => {
        editor().updateStagedPoint(0, Number.POSITIVE_INFINITY, 5);

        expect(editor().stagedPoints[0]).toEqual({ x: 10, y: 20 });
    });

    it('ignores an index that names no point', () => {
        editor().updateStagedPoint(7, 1, 2);

        expect(editor().stagedPoints).toHaveLength(2);
    });
});

describe('what a selection change clears', () => {
    /** Staged as if the user had set all of it up against one object. */
    const stageEverything = () => {
        useEditorStore.setState({
            selectedIds: ['a'],
            stagedProps: { rotate: 45 },
            stagedPoints: [{ x: 1, y: 2 }],
            pathEditingAnimId: 'anim_1',
            stagedMotionBlur: true,
            stagedMotionBlurIntensity: 90,
            stagedOrientation: 'local',
            stagedObjectPath: { shapeId: 'shape_1', pathId: 'p1', speed: 1, momentum: 0 },
            stagedAnchor: 'top-left',
        });
    };

    it('drops everything staged against the object being left', () => {
        // Five of these were reset in exactly one place — when the animation
        // panel closes — while every selection path cleared the other four. So
        // staging a move with Motion Blur on and then clicking a second object
        // left the switch on, and the next animation committed on that object
        // carried the first one's intensity.
        stageEverything();

        editor().selectObject('b', false);

        expect(editor().stagedProps).toEqual({});
        expect(editor().stagedPoints).toEqual([]);
        expect(editor().pathEditingAnimId).toBeNull();
        expect(editor().stagedMotionBlur).toBe(false);
        expect(editor().stagedOrientation).toBe('global');
        expect(editor().stagedObjectPath).toBeNull();
        expect(editor().stagedAnchor).toBeUndefined();
    });

    it('drops them on a multi-selection too', () => {
        stageEverything();

        editor().selectMany(['b', 'c']);

        expect(editor().stagedMotionBlur).toBe(false);
        expect(editor().stagedObjectPath).toBeNull();
    });

    it('drops them when an object leaves the selection', () => {
        stageEverything();
        useEditorStore.setState({ selectedIds: ['a', 'b'] });

        editor().deselectObject('a');

        expect(editor().stagedMotionBlur).toBe(false);
        expect(editor().stagedAnchor).toBeUndefined();
    });

    it('keeps them when the same single object is selected again', () => {
        // Re-selecting what is already selected is not a change of subject, and
        // clearing there would throw away a form the user is still filling in.
        stageEverything();

        editor().selectObject('a', false);

        expect(editor().stagedProps).toEqual({ rotate: 45 });
        expect(editor().stagedMotionBlur).toBe(true);
    });

    it('hands out a fresh bag each time rather than a shared one', () => {
        stageEverything();
        editor().selectObject('b', false);
        const first = editor().stagedPoints;

        editor().selectObject('c', false);

        expect(editor().stagedPoints).not.toBe(first);
    });
});

describe('which staged properties the user actually touched', () => {
    it('starts with none', () => {
        useEditorStore.setState({ stagedProps: {}, stagedPropsTouched: new Set() });

        expect(editor().stagedPropsTouched.size).toBe(0);
    });

    it('records a key as it is edited', () => {
        editor().setStagedProps({ rotate: 0, scale: 1 });
        editor().updateStagedProp('rotate', 90);

        expect([...editor().stagedPropsTouched]).toEqual(['rotate']);
    });

    it('forgets them when the form is re-seeded', () => {
        // Re-seeding is exactly the moment nothing in the bag is the user's
        // yet, so this falls out of setStagedProps rather than needing a reset
        // of its own to remember.
        editor().updateStagedProp('rotate', 90);
        editor().setStagedProps({ rotate: 0, scale: 1 });

        expect(editor().stagedPropsTouched.size).toBe(0);
    });

    it('forgets them on a selection change', () => {
        editor().setStagedProps({ rotate: 0 });
        editor().updateStagedProp('rotate', 90);
        useEditorStore.setState({ selectedIds: ['a'] });

        editor().selectObject('b', false);

        expect(editor().stagedPropsTouched.size).toBe(0);
    });

    it('hands out a fresh set rather than mutating the old one', () => {
        editor().setStagedProps({});
        editor().updateStagedProp('rotate', 90);
        const first = editor().stagedPropsTouched;

        editor().updateStagedProp('scale', 2);

        expect(editor().stagedPropsTouched).not.toBe(first);
        expect(first.size).toBe(1);
    });
});
