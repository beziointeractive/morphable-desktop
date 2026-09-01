/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { ObjectProps, SceneObject } from '@/engine/Types';

/**
 * What a memoised scene component must be handed to notice a runtime change.
 *
 * `objectProps` is redundant to read — `sceneObject.props` holds the same
 * object — and is passed anyway because a comparator cannot reach the previous
 * value any other way. See {@link sameSceneObject}.
 */
export interface SceneMemoInput {
    sceneObject: SceneObject;
    objectProps: ObjectProps;
}

/**
 * Whether the scene object behind a memoised component is unchanged.
 *
 * The runtime mutates a scene object in place: the same instance stays in its
 * Map for the object's whole life, and `Runtime.update` replaces only its
 * `props`, and only for the object it touched. So `props` is the reliable
 * signal — but a comparator that reads `prev.sceneObject.props` and
 * `next.sceneObject.props` dereferences one live slot twice and can never see
 * the replacement. React keeps a component's own props between renders and
 * keeps no snapshot of anything reached *through* them, which is why the
 * reference has to arrive as a prop of its own.
 *
 * Getting that wrong is not a missed frame but a permanent one: every parent
 * render is bailed out of, and the component only ever re-renders from its own
 * store subscriptions. An object's picture then stays on screen until something
 * unrelated — hovering it — happens to force a render.
 */
export function sameSceneObject(prev: SceneMemoInput, next: SceneMemoInput): boolean {
    return prev.sceneObject === next.sceneObject
        && prev.objectProps === next.objectProps;
}
