/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { SceneMeta } from '@/engine/Types';
import type { ProjectSettings } from '@/types/project';
import { ASPECT_RATIOS, DEFAULT_STAGE_WIDTH, DEFAULT_STAGE_HEIGHT, MS_PER_SECOND } from '../core/constants';
import { hasOwnKey } from '../interaction/ownKey';

/**
 * A scene's canvas dimensions.
 *
 * Every renderer used to resolve this from the project's aspect ratio directly.
 * A canvas belongs to its scene now, so the lookup lives here rather than being
 * repeated at a dozen call sites that would each have to be found again the next
 * time where it comes from changes.
 *
 * Falls back rather than throwing on a missing scene: the viewport renders
 * during the moment between a runtime being created and the store mirroring it,
 * and a NaN-sized stage is a far worse failure than a wrong-sized one.
 */
export function sceneDimensions(scene: SceneMeta | null | undefined): { width: number; height: number } {
  return aspectDimensions(scene?.aspectRatio);
}

/**
 * The stage a canvas-size name asks for, or the default stage when it names one
 * this build has no preset for.
 *
 * The validator deliberately accepts an unrecognised name — a preset from a
 * later release is not a malformed document — on the stated grounds that this
 * falls back rather than producing a NaN-sized stage. That was only true of the
 * scene path; the export read the table directly, so a scene written by a newer
 * build sized its render from `undefined` and the frames came out NaN wide.
 * Every reader goes through here now, which is what makes the validator's
 * trade-off sound.
 */
export function aspectDimensions(name: string | undefined): { width: number; height: number } {
  if (name !== undefined && hasOwnKey(ASPECT_RATIOS, name)) return ASPECT_RATIOS[name];
  return { width: DEFAULT_STAGE_WIDTH, height: DEFAULT_STAGE_HEIGHT };
}

/**
 * How long a scene runs, in milliseconds.
 *
 * Here for the same reason as `sceneDimensions`, and because it had already
 * drifted: the export dialog opened on the scene's duration while the render
 * itself was handed `projectSettings.defaultDuration`, so a scene whose length
 * differed from the project default exported the wrong number of frames.
 *
 * The project value is only what a new scene starts from, so it is the fallback
 * and never the answer when there is a scene.
 */
export function sceneDuration(
  scene: SceneMeta | null | undefined,
  settings: Pick<ProjectSettings, 'defaultDuration'>,
): number {
  return scene?.duration ?? settings.defaultDuration;
}

/** The shortest scene the settings form will accept, in seconds. */
export const MIN_SCENE_SECONDS = 0.1;

/**
 * A scene length in milliseconds, from what the user typed in seconds.
 *
 * Through `parseFloat`, and past a real check for a number. It was
 * `parseInt(value) * 1000 || 10000`, which answered wrongly twice over:
 * `parseInt('0.5')` is 0, so half a second fell through the `||` and became
 * ten seconds; and any value at all that parsed to 0 did the same, so the field
 * could not be cleared without the project silently becoming ten seconds long.
 */
export function durationFromSeconds(typed: string): number {
  const seconds = parseFloat(typed);
  if (!Number.isFinite(seconds)) return MIN_SCENE_SECONDS * MS_PER_SECOND;
  return Math.max(MIN_SCENE_SECONDS, seconds) * MS_PER_SECOND;
}
