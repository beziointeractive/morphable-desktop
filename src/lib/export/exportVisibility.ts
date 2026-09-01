/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { ObjectProps, ObjectType } from '@/engine/Types';
import { isRenderVisible } from '../scene/visibility';

/**
 * Whether an object contributes pixels to an exported frame.
 *
 * A rule asked once per frame, not a set sampled once per export. It was the
 * latter, and both halves of that went wrong in the same way — by caching an
 * answer to a question whose answer changes every frame:
 *
 *   - The nodes the scene panel's eye was holding back were collected at
 *     `prepareStage` and then *shown* after every seek. `display` is animatable,
 *     so an object with a Visibility animation that hides it partway through was
 *     shown in every frame of the export, because the reveal ran after the sync
 *     manager had correctly hidden it. Worse, membership was decided at whatever
 *     moment the playhead happened to be at — which, in a project with audio, is
 *     the *end* of the range, because the volume sampler seeks there and nothing
 *     seeks back.
 *
 *   - The editor furniture was hidden once. Three of those four kinds are React
 *     chrome nothing else writes to, but the audio icon *is* the audio object's
 *     registered Konva node, and the sync manager re-shows it on every
 *     `object:updated` — which fires every frame for an animated object. So a
 *     music bed with a fade on it, the very thing the exporter's audio mixing
 *     exists for, printed its editor icon into the video.
 *
 * Deciding it from `isRenderVisible` means the eye is ignored by construction
 * rather than by a compensating pass that has to run at the right moment.
 */
export function isExportVisible(
    object: { type: ObjectType; props: Partial<ObjectProps> },
): boolean {
    // An audio track has no appearance. What the editor draws for it is a
    // handle to select it by, and a handle is not part of the picture.
    if (object.type === 'audio') return false;

    return isRenderVisible(object.props);
}
