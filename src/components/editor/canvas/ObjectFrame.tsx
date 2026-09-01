/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { ReactNode } from 'react';
import { Group } from 'react-konva';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { groupNodeAttrs } from '@/lib/spatial/groupTransform';
import { ancestorGroupProps } from '@/lib/spatial/objectSpace';
import { hasTiltedAncestor } from '@/lib/spatial/groupPerspective';

/**
 * Draws overlay content in a grouped object's own coordinate frame.
 *
 * For anything with a shape of its own — the ghost preview — mapping the
 * position is not enough: a group also turns and sizes what it holds, and a
 * preview that ignored either would stop previewing what will actually be
 * drawn. A node per ancestor lets Konva compose the chain exactly as it does
 * for the object itself, rather than a matrix being decomposed back into props
 * it cannot always express.
 */
export function ObjectFrame({ objectId, children }: { objectId: string; children: ReactNode }) {
    const objects = useRuntimeStore(s => s.objects);
    // The transform half of a group and none of its paint. Opacity, the eye and
    // the blend mode are `EditorGroup`'s half of the same split, and are left
    // out on purpose: the ghost's own wash is what makes it read as a ghost, and
    // this overlay is a Konva layer of its own — a blend applied here would
    // composite against an empty canvas rather than against the scene below.
    //
    // The authored chain, not the live one, for the reason `objectSpace` gives:
    // a ghost built from the group's evaluated frame slides away from the drag
    // handle the user just placed it against.
    const chain = ancestorGroupProps(objects, objectId);

    // A tilted group is a projective map, and this frame is a stack of Konva
    // groups — which are affine and cannot express one. Rather than draw the
    // content a whole tilt away from the object it is describing, draw nothing:
    // a ghost that lies about where the object will land is worse than no ghost.
    if (hasTiltedAncestor(objects, objectId)) return null;

    let framed: ReactNode = children;
    // Innermost first, so the outermost group ends up the outermost node.
    for (let level = chain.length - 1; level >= 0; level--) {
        framed = (
            <Group key={level} {...groupNodeAttrs(chain[level])} listening={false}>
                {framed}
            </Group>
        );
    }

    return <>{framed}</>;
}
