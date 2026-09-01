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
import { useRuntimeStore } from './runtimeStore';
import type { ObjectProps, SceneObject } from '@/engine/Types';

/**
 * Canvas selection treats a group as one object until the user drills into it,
 * which is how every layout tool behaves. A group is a real scene object, so
 * "selecting the group" means selecting that object — the transformer then
 * attaches to its single container node rather than to every member.
 *
 * These cover the store transitions; the rules themselves live in
 * lib/groupSelection.
 */

const editor = () => useEditorStore.getState();

function spawn(type: SceneObject['type'], props: Partial<ObjectProps>): SceneObject {
    return useRuntimeStore.getState().runtime!.spawn(type, {
        x: 0, y: 0, width: 100, height: 100, ...props,
    });
}

/** outer > [inner > [m2, m3], m1], plus a loose object. */
let outer: SceneObject;
let inner: SceneObject;
let m1: SceneObject;
let m2: SceneObject;
let loose: SceneObject;

beforeEach(() => {
    useRuntimeStore.getState().initRuntime('youtube_video');
    outer = spawn('group', {});
    inner = spawn('group', { groupId: outer.id });
    m2 = spawn('box', { groupId: inner.id });
    m1 = spawn('box', { groupId: outer.id });
    loose = spawn('box', {});
    useRuntimeStore.getState().refreshObjects();
    editor().clearSelection();
});

describe('selectFromCanvas', () => {
    it('selects the outermost group when a member is clicked', () => {
        editor().selectFromCanvas(m2.id);

        expect(editor().selectedIds).toEqual([outer.id]);
    });

    it('selects an ungrouped object on its own', () => {
        editor().selectFromCanvas(loose.id);

        expect(editor().selectedIds).toEqual([loose.id]);
    });

    it('replaces an existing selection rather than adding to it', () => {
        editor().selectFromCanvas(loose.id);
        editor().selectFromCanvas(m1.id);

        expect(editor().selectedIds).toEqual([outer.id]);
    });

    it('adds a group to the selection when shift is held', () => {
        editor().selectFromCanvas(loose.id);
        editor().selectFromCanvas(m1.id, true);

        expect(editor().selectedIds).toEqual([loose.id, outer.id]);
    });

    it('makes the group the primary selection, so the panels address it', () => {
        editor().selectFromCanvas(m2.id);

        expect(useRuntimeStore.getState().selectedObject?.id).toBe(outer.id);
    });
});

describe('enterGroup', () => {
    it('descends one level per double-click', () => {
        editor().enterGroup(m2.id);
        expect(editor().enteredGroupPath).toEqual([outer.id]);
        expect(editor().selectedIds).toEqual([inner.id]);

        editor().enterGroup(m2.id);
        expect(editor().enteredGroupPath).toEqual([outer.id, inner.id]);
        expect(editor().selectedIds).toEqual([m2.id]);
    });

    it('stops once the object itself is reachable', () => {
        editor().enterGroup(m2.id);
        editor().enterGroup(m2.id);
        editor().enterGroup(m2.id);

        expect(editor().enteredGroupPath).toEqual([outer.id, inner.id]);
    });
});

describe('leaving an entered group', () => {
    it('truncates the path to what a sibling branch shares', () => {
        editor().enterGroup(m2.id);
        editor().enterGroup(m2.id);

        editor().selectFromCanvas(m1.id);

        expect(editor().enteredGroupPath).toEqual([outer.id]);
    });

    it('leaves every group when the click lands outside them all', () => {
        editor().enterGroup(m2.id);
        editor().selectFromCanvas(loose.id);

        expect(editor().enteredGroupPath).toEqual([]);
    });

    it('is reset by clearing the selection', () => {
        editor().enterGroup(m2.id);
        editor().clearSelection();

        expect(editor().enteredGroupPath).toEqual([]);
    });
});

describe('selectGroup', () => {
    it('selects the group object itself', () => {
        editor().selectGroup(inner.id);

        expect(editor().selectedIds).toEqual([inner.id]);
        expect(useRuntimeStore.getState().selectedObject?.id).toBe(inner.id);
    });
});

describe('setHoveredId', () => {
    it('highlights the whole subtree a click would grab', () => {
        editor().setHoveredId(m2.id);

        expect([...editor().hoveredMemberIds].sort())
            .toEqual([inner.id, m1.id, m2.id, outer.id].sort());
    });

    it('narrows the highlight as the user drills in', () => {
        editor().enterGroup(m2.id);
        editor().setHoveredId(m2.id);

        expect([...editor().hoveredMemberIds].sort()).toEqual([inner.id, m2.id].sort());
    });

    it('highlights nothing for a loose object', () => {
        editor().setHoveredId(loose.id);

        expect(editor().hoveredMemberIds.size).toBe(0);
    });

    it('clears the highlight when the pointer leaves', () => {
        editor().setHoveredId(m2.id);
        editor().setHoveredId(null);

        expect(editor().hoveredMemberIds.size).toBe(0);
    });
});

describe('the primary selection follows what is left selected', () => {
    it('keeps the rest when a shift-click removes one object', () => {
        // The removal branch shortened the list correctly and then named the
        // removed object as the primary anyway. `runtimeStore` saw an id that
        // was no longer in the list and called straight back without `multi`,
        // collapsing everything onto the one object being dropped.
        const a = spawn('box', { x: 0 });
        const b = spawn('box', { x: 200 });
        useRuntimeStore.getState().refreshObjects();

        editor().selectObject(a.id, false);
        editor().selectObject(b.id, true);
        expect(editor().selectedIds).toEqual([a.id, b.id]);

        editor().selectObject(a.id, true);

        expect(editor().selectedIds).toEqual([b.id]);
        expect(useRuntimeStore.getState().selectedObject?.id).toBe(b.id);
    });

    it('clears the primary when the last object is deselected', () => {
        const a = spawn('box', { x: 0 });
        useRuntimeStore.getState().refreshObjects();

        editor().selectObject(a.id, false);
        editor().selectObject(a.id, true);

        expect(editor().selectedIds).toEqual([]);
        expect(useRuntimeStore.getState().selectedObject).toBeNull();
    });
});
