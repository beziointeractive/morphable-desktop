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
 * What the viewport is showing and what the user can do to it.
 *
 * - `design` pins the scene to its authored baseline: animations are evaluated
 *   away entirely, so objects can be composed as they are before anything moves.
 * - `edit` is the same authoring surface with animations folded in at the
 *   playhead, which is where animations are created and tuned.
 * - `preview` stands in for the finished video: no handles, no grid, no editing.
 */
/**
 * Listed rather than written as a union so a project file can be checked against
 * it — the same reason `OBJECT_TYPES` is a list. A second copy of the names
 * would drift, and the failure would be silent: a mode the editor gained would
 * read back as the default.
 */
export const EDITOR_MODES = ['design', 'edit', 'preview'] as const;
export type EditorMode = typeof EDITOR_MODES[number];
export type ToolMode = 'select' | 'pan' | 'draw' | 'draw-shape' | 'edit-shape';

