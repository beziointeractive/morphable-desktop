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
 * Two independent switches decide whether an object is drawn, and they are not
 * interchangeable:
 *
 * - `display` is the one that belongs to the artwork. Animations key it, the
 *   property panel exposes it, and it applies everywhere — viewport, preview and
 *   exported video alike.
 * - `visible` is the scene panel's eye. It is an authoring convenience for getting
 *   something out of the way while working, so it applies to the edit viewport only
 *   and never changes what gets rendered or exported.
 */
import type { ObjectProps } from '@/engine/Types';
import type { EditorMode } from '@/types/editor';
import { isAuthoringMode } from '@/lib/core/editorMode';

/** Whether the object is drawn in the final render: the animatable switch alone. */
export function isRenderVisible(props: Partial<ObjectProps>): boolean {
    return props.display !== false;
}

/** Whether the object is drawn while editing: the render switch and the eye. */
export function isEditorVisible(props: Partial<ObjectProps>): boolean {
    return isRenderVisible(props) && props.visible !== false;
}

/**
 * Whether the object is drawn in the given editor mode. Preview mode stands in for
 * the finished video, so the eye is ignored there; the authoring modes — edit and
 * design alike — are where the eye is an authoring convenience and does apply.
 */
export function isVisibleInMode(props: Partial<ObjectProps>, mode: EditorMode): boolean {
    return isAuthoringMode(mode) ? isEditorVisible(props) : isRenderVisible(props);
}

/** Whether the eye — and only the eye — is what is hiding this object. */
export function isHiddenByEye(props: Partial<ObjectProps>): boolean {
    return isRenderVisible(props) && props.visible === false;
}
