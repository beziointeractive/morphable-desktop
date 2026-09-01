/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import {
  DEFAULT_PROJECT_SETTINGS,
  type ProjectSettings,
} from '@/types/project';
import { ASPECT_RATIOS, MAX_FPS, MIN_FPS, type AspectRatio } from '../core/constants';
import { hasOwnKey } from '../interaction/ownKey';
import { parseColor } from '../core/colorFormat';
import { clamp } from '../core/utils';

/**
 * Reading the settings block of a project document.
 *
 * The scene is validated and refused outright when it is malformed, because a
 * partially applied scene leaves the runtime, the history stack and the timeline
 * mutually inconsistent. The settings block cannot be treated the same way: it
 * gains fields between releases, so a document written by an older build is
 * legitimately incomplete rather than damaged, and refusing it would strand the
 * user's work over a grid colour.
 *
 * So this is the tolerant reader, in the same shape as `normaliseTextAnimSpec`:
 * one place that turns whatever the file said into a complete, in-range object,
 * after which nothing downstream needs a fallback of its own.
 */

/** The named ceiling on a grid square, in scene units. */
const MAX_GRID_SIZE = 1000;
/** Milliseconds. Roughly 24 hours, matching the document validator's ceiling. */
const MAX_DURATION_MS = 86_400_000;

/** A finite number inside the given bounds, or the fallback. */
function ranged(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? clamp(value, min, max)
    : fallback;
}

/** A boolean, or the fallback for anything that is not one. */
function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/**
 * A colour the renderer can paint with, or the fallback.
 *
 * Read through the same parser the colour pickers use, so anything the editor
 * can store is accepted — and anything it cannot is refused here rather than
 * reaching a canvas that would silently keep whatever it last drew.
 */
function color(value: unknown, fallback: string): string {
  return typeof value === 'string' && parseColor(value) ? value : fallback;
}

/**
 * A canvas size the renderers can resolve.
 *
 * An unknown key yields `undefined` from `ASPECT_RATIOS` and falls over later as
 * a NaN-sized stage, which is a long way from where the bad value entered.
 */
function aspectRatio(value: unknown, fallback: AspectRatio): AspectRatio {
  return typeof value === 'string' && hasOwnKey(ASPECT_RATIOS, value)
    ? value
    : fallback;
}

/**
 * A complete settings object from whatever a project file happened to store.
 *
 * Always returns a fresh object, and never `DEFAULT_PROJECT_SETTINGS` itself —
 * the defaults are read on every load, and handing the shared object out would
 * let the first settings edit rewrite what every later load falls back to.
 *
 * The source is spread underneath rather than read field by field, so a setting
 * a later release adds rides through this one untouched. It used to be rebuilt
 * from named fields alone: the store holds whatever this returns and the save
 * writes that back, so opening a newer project in an older build and pressing
 * save deleted the newer settings outright, with nothing on screen to say it
 * had happened. Every known field is still overwritten with its checked value
 * below, so nothing untrusted survives that this reader has an opinion about.
 */
export function normaliseProjectSettings(
  partial: Partial<ProjectSettings> | undefined,
): Required<ProjectSettings> {
  const source = partial ?? {};
  const fallback = DEFAULT_PROJECT_SETTINGS;

  return {
    ...source,
    defaultFPS: ranged(source.defaultFPS, MIN_FPS, MAX_FPS, fallback.defaultFPS),
    defaultDuration: ranged(source.defaultDuration, 0, MAX_DURATION_MS, fallback.defaultDuration),
    aspectRatio: aspectRatio(source.aspectRatio, fallback.aspectRatio),
    gridSnap: flag(source.gridSnap, fallback.gridSnap),
    // Zero is the value that matters here: the snap divides by it, and a grid
    // drawn at it loops forever.
    gridSize: ranged(source.gridSize, 1, MAX_GRID_SIZE, fallback.gridSize),
    showGrid: flag(source.showGrid, fallback.showGrid),
    showGhostPreview: flag(source.showGhostPreview, fallback.showGhostPreview),
    showSnapGuides: flag(source.showSnapGuides, fallback.showSnapGuides),
    backgroundColor: color(source.backgroundColor, fallback.backgroundColor),
    workspaceColor: color(source.workspaceColor, fallback.workspaceColor),
    gridColor: color(source.gridColor, fallback.gridColor),
    gridOpacity: ranged(source.gridOpacity, 0, 1, fallback.gridOpacity),
    clipToCanvas: flag(source.clipToCanvas, fallback.clipToCanvas),
  };
}
