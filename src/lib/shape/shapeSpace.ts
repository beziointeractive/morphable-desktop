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
 * The one map between a shape's path coordinates and the scene.
 *
 * Two steps, and they cannot be collapsed into one. A shape's own placement is
 * a similarity — position, uniform scale, angle — but the groups above it are
 * an arbitrary affine transform, and a group scaled unevenly is not a
 * similarity at all. Folding the chain into a single `ShapePlacement` therefore
 * has to pick one scale factor for two axes, which puts the outline, every
 * handle and every dropped point away from the artwork by the difference.
 *
 * Here rather than in either caller because there are two of them: the path
 * editor draws the outline and its handles, and the canvas layer commits the
 * points a click adds. They had a copy each, the copies disagreed, and the
 * preview promised something the click did not deliver.
 */
import type { ObjectProps, SceneObject } from '@/engine/Types';
import { objectSpace, parentWorldMatrix } from '../spatial/objectSpace';
import { getShapePlacement, shapeLocalToStage, shapeStageToLocal, type Point2D } from './shapeTransform';
import { decomposeSimilarity } from '../spatial/worldPlacement';

export interface ShapeSpace {
    /** A stored path point, where it is drawn. */
    toScene(local: Point2D): Point2D;
    /** A point picked on the canvas, as the path would store it. */
    toLocal(scene: Point2D): Point2D;
    /**
     * What one local unit measures on the stage.
     *
     * For converting a grab distance quoted in screen pixels. Approximate under
     * an uneven scale, which is the honest answer for a single number — but it
     * only decides how near a click has to be, never where anything is put.
     */
    unitScale: number;
}

export function shapeSpace(
    objects: readonly SceneObject[],
    id: string,
    props: Partial<ObjectProps>,
): ShapeSpace {
    const own = getShapePlacement(props);
    const ancestors = objectSpace(objects, id);
    const chain = decomposeSimilarity(parentWorldMatrix(objects, id));

    return {
        toScene: local => ancestors.toScene(shapeLocalToStage(own, local)),
        toLocal: scene => shapeStageToLocal(own, ancestors.toLocal(scene)),
        unitScale: own.scale * chain.scale,
    };
}
