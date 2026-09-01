/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { Point } from '@/engine/Types';
import { DEFAULT_PROJECT_VIEW, type ProjectView, type TrackViewState } from '@/types/project';
import { EDITOR_MODES, type EditorMode } from '@/types/editor';
import {
  CANVAS_MAX_ZOOM,
  CANVAS_MIN_ZOOM,
  TIMELINE_MAX_ZOOM,
  TIMELINE_MIN_ZOOM,
} from '../core/constants';
import { clamp } from '../core/utils';

/**
 * Reading the view block of a project document.
 *
 * Read, never validated. The rest of the document is refused outright when it is
 * malformed, because a half-applied scene leaves the runtime and the timeline
 * disagreeing about what exists. None of that is true of a scroll position:
 * refusing to open someone's work because the saved zoom was a string would be
 * absurd, so anything unusable here falls back to the fitted default and the
 * project opens.
 *
 * The zoom bounds are the same constants the wheel handler clamps to, so a file
 * cannot reopen at a framing the user had no way to reach.
 */

/** Milliseconds. Matches the ceiling the document validator puts on a duration. */
const MAX_PLAYHEAD_MS = 86_400_000;

function ranged(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? clamp(value, min, max)
    : fallback;
}

/**
 * The saved centre, or null to fit the canvas.
 *
 * Both axes have to be usable or neither is: half a point would place the canvas
 * somewhere the user never left it, which reads as the file having been
 * corrupted rather than as it having said nothing.
 */
function center(value: unknown): Point | null {
  if (typeof value !== 'object' || value === null) return null;
  const { x, y } = value as Partial<Point>;
  if (typeof x !== 'number' || !Number.isFinite(x)) return null;
  if (typeof y !== 'number' || !Number.isFinite(y)) return null;
  return { x, y };
}

/** A boolean, or the fallback for anything that is not one. */
function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/** A mode the editor knows, or the fallback for anything else. */
function editorMode(value: unknown): EditorMode {
  return EDITOR_MODES.includes(value as EditorMode)
    ? (value as EditorMode)
    : DEFAULT_PROJECT_VIEW.editorMode;
}

/**
 * The row states a file carries, minus anything malformed.
 *
 * Tolerant like the rest of this module: a row this build cannot make sense of
 * costs the user a lock, not the project. Only the two flags are kept, so a
 * field a later release adds to a row is dropped here rather than trusted —
 * unlike the view block as a whole, where a leftover is carried through
 * `unknownKeys`, a row is small enough that rebuilding it is the simpler rule.
 */
function trackStates(value: unknown): Record<string, TrackViewState> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};

  const states: Record<string, TrackViewState> = {};
  for (const [objectId, state] of Object.entries(value as Record<string, unknown>)) {
    if (typeof state !== 'object' || state === null) continue;

    const { locked, collapsed } = state as Record<string, unknown>;
    const kept: TrackViewState = {};
    if (typeof locked === 'boolean') kept.locked = locked;
    if (typeof collapsed === 'boolean') kept.collapsed = collapsed;
    if (kept.locked !== undefined || kept.collapsed !== undefined) states[objectId] = kept;
  }
  return states;
}

/** The ids that are strings; anything else in the list is dropped. */
function selection(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
}

/**
 * A complete view from whatever a project file happened to store.
 *
 * Spread underneath for the reason `normaliseProjectSettings` gives: a field a
 * later release adds has to survive being read by this one. The block is
 * rebuilt from the live stores at save time, so the leftovers are carried
 * separately as well — see `unknownKeys`.
 */
export function normaliseProjectView(partial: Partial<ProjectView> | undefined): ProjectView {
  const source = partial ?? {};

  return {
    ...source,
    center: center(source.center),
    zoom: ranged(source.zoom, CANVAS_MIN_ZOOM, CANVAS_MAX_ZOOM, DEFAULT_PROJECT_VIEW.zoom),
    timelineZoom: ranged(
      source.timelineZoom, TIMELINE_MIN_ZOOM, TIMELINE_MAX_ZOOM, DEFAULT_PROJECT_VIEW.timelineZoom,
    ),
    playhead: ranged(source.playhead, 0, MAX_PLAYHEAD_MS, DEFAULT_PROJECT_VIEW.playhead),
    selectedIds: selection(source.selectedIds),
    loop: flag(source.loop, DEFAULT_PROJECT_VIEW.loop),
    snapToGrid: flag(source.snapToGrid, DEFAULT_PROJECT_VIEW.snapToGrid),
    snapToEdges: flag(source.snapToEdges, DEFAULT_PROJECT_VIEW.snapToEdges),
    editorMode: editorMode(source.editorMode),
    trackStates: trackStates(source.trackStates),
  };
}
