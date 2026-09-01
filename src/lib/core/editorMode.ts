/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
/**
 * The two questions the editor asks about its mode.
 *
 * They are deliberately separate. Design mode authors like edit mode but shows
 * no animation, so a check written as `mode === 'edit'` answers one question by
 * accident and gets the other wrong — that spelling was what every viewport
 * affordance used before design mode existed.
 */
import type { EditorMode } from '@/types/editor';

/**
 * Whether the user is composing the scene rather than watching it.
 *
 * Gates everything that exists to make editing possible: selection, transform
 * handles, the grid, snapping, the scene panel's eye.
 */
export function isAuthoringMode(mode: EditorMode): boolean {
  return mode !== 'preview';
}

/**
 * Whether the viewport reflects animated state at the playhead.
 *
 * False in design mode, which is the whole of what design mode means: the
 * runtime stops folding animations into the scene, so playback, animation
 * overlays and the timeline's preview of a staged animation have nothing to
 * show and are suppressed rather than left running against a frozen scene.
 */
export function showsAnimations(mode: EditorMode): boolean {
  return mode !== 'design';
}
