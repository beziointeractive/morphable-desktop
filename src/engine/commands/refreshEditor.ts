/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useRuntimeStore } from '../../stores/runtimeStore';
import { useTimelineStore } from '../../stores/timelineStore';
import { useEditorStore } from '../../stores/editorStore';

/**
 * What the editor has to re-read once the runtime has changed underneath it.
 *
 * One copy, because it was already two and the commands that had neither were
 * the ones with the bug. `MoveObjectsCommand` and `SceneCommands` each kept a
 * private `refresh` doing this; `UpdatePropertyCommand` and
 * `ConvertObjectTypeCommand` republished the objects alone.
 *
 * Publishing the objects alone is not enough because `Runtime.update` does more
 * than change an object: on the authored path it calls
 * `recalculateDerivedAnimations`, which replaces entries in the animation list
 * with *new* animation objects carrying a new `from`. The store's `animations`
 * array then still holds the pre-edit ones — so typing a new X moved the object
 * and left the motion path drawn from where it used to be, until something
 * unrelated happened to refresh the animations.
 */
export function refreshAfterEdit(): void {
    const store = useRuntimeStore.getState();
    store.refreshObjects();
    store.refreshAnimations();

    const runtime = store.runtime;
    if (!runtime) return;

    // Both halves of the timeline, not one. An animation edit republished the
    // animation rows and left the media rows to an effect in the panel that
    // only runs when the objects array changes identity — so a retimed media
    // clip stayed drawn where it was until something unrelated refreshed it,
    // and the panel carried an optimistic write of its own to cover the gap.
    const timeline = useTimelineStore.getState();
    timeline.syncFromObjects(runtime.getAllObjects());
    timeline.syncAnimations(runtime.getAllAnimations());
}

/**
 * The moment an edit is being made at.
 *
 * The playhead, not the runtime's own clock. The two agree during playback but
 * part company once it ends — the engine stops advancing as soon as nothing in
 * the scene depends on time any more, while the playhead carries on to the end
 * of the project. An edit belongs at the moment the user is looking at, and
 * saying so means the engine never has to guess.
 *
 * Here rather than private to one command, because a second command needed it
 * and copying it would have made the rule two facts.
 */
export function playheadTime(): number {
    return useTimelineStore.getState().currentTime;
}

/** The same, and the scene list with it, for a command that changed the scenes. */
export function refreshAfterSceneEdit(): void {
    useRuntimeStore.getState().refreshScenes();
    refreshAfterEdit();
}

/**
 * Drops everything scoped to the scene being left.
 *
 * The selection, the group the user has drilled into and the shape being edited
 * all name objects by bare id, and those objects belong to one scene — so
 * carrying them across leaves the property panel and the transformer describing
 * things that are not there. `runtimeStore.setActiveScene` has always done this;
 * it lives here so a command that changes the active scene by another route
 * cannot forget it.
 */
export function leaveScene(): void {
    const editor = useEditorStore.getState();
    editor.clearSelection();
    // The mode as well as the selection. `clearSelection` deliberately leaves
    // shape editing alone — an undo must not take the tool out of the user's
    // hand — so every caller that means "nothing is being worked on any more"
    // has to say the rest itself.
    editor.setEditingShapeId(null);
    editor.setToolMode('select');
}

/** Moves to a scene, dropping what belonged to the one being left. */
export function enterScene(sceneId: string): void {
    const { runtime } = useRuntimeStore.getState();
    if (!runtime || runtime.getActiveSceneId() === sceneId) return;

    leaveScene();
    runtime.setActiveScene(sceneId);
}
