/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

/** Smallest dimension a replaced asset may be laid out at. */
const MIN_MEDIA_DIMENSION = 1;

export interface MediaSize {
    width: number;
    height: number;
}

/** A dimension that can be laid out with. */
function isUsable(value: number | undefined): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function toWholePixels(size: MediaSize): MediaSize {
    return {
        width: Math.max(MIN_MEDIA_DIMENSION, Math.round(size.width)),
        height: Math.max(MIN_MEDIA_DIMENSION, Math.round(size.height)),
    };
}

/**
 * The size a media object should take after its source is swapped.
 *
 * Adopting the incoming file's pixel dimensions made every replacement jump the
 * object to a new size — swapping a thumbnail for a 4K photograph blew the
 * layout apart. The object keeps the footprint the user gave it, and the new
 * file is fitted inside it so a portrait replacing a landscape is letterboxed
 * rather than stretched.
 *
 * An object with no size of its own has nothing to preserve and takes the
 * incoming dimensions, which is what a freshly placed asset wants.
 */
export function resolveReplacementSize(
    previous: Partial<MediaSize> | undefined,
    incoming: Partial<MediaSize>,
): MediaSize {
    const incomingWidth = isUsable(incoming.width) ? incoming.width : undefined;
    const incomingHeight = isUsable(incoming.height) ? incoming.height : undefined;
    const previousWidth = isUsable(previous?.width) ? previous.width : undefined;
    const previousHeight = isUsable(previous?.height) ? previous.height : undefined;

    // Nothing measurable arrived — a codec that reports no dimensions, say —
    // so the object is left exactly as it is rather than collapsed.
    if (incomingWidth === undefined || incomingHeight === undefined) {
        if (previousWidth !== undefined && previousHeight !== undefined) {
            return toWholePixels({ width: previousWidth, height: previousHeight });
        }
        return toWholePixels({
            width: incomingWidth ?? previousWidth ?? MIN_MEDIA_DIMENSION,
            height: incomingHeight ?? previousHeight ?? MIN_MEDIA_DIMENSION,
        });
    }

    const incomingAspect = incomingWidth / incomingHeight;

    if (previousWidth !== undefined && previousHeight !== undefined) {
        const fitScale = Math.min(previousWidth / incomingWidth, previousHeight / incomingHeight);
        return toWholePixels({ width: incomingWidth * fitScale, height: incomingHeight * fitScale });
    }

    if (previousWidth !== undefined) {
        return toWholePixels({ width: previousWidth, height: previousWidth / incomingAspect });
    }

    if (previousHeight !== undefined) {
        return toWholePixels({ width: previousHeight * incomingAspect, height: previousHeight });
    }

    return toWholePixels({ width: incomingWidth, height: incomingHeight });
}
