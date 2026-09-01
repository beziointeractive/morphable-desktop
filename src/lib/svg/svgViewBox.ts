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
 * Fitting a viewBox into the box the import was asked for.
 *
 * `preserveAspectRatio` was parsed nowhere, and independent x and y scales were
 * taken straight from the requested size — so a square viewBox asked to fill a
 * wide box came out stretched. A browser does not do that: the attribute
 * defaults to `xMidYMid meet`, which scales uniformly and centres the result,
 * and distortion is what you get only when the file explicitly asks for `none`.
 */

/** How a viewBox maps into the output box. */
export interface ViewBoxFit {
    scaleX: number;
    scaleY: number;
    /** Where the scaled artwork sits inside the output box. */
    offsetX: number;
    offsetY: number;
}

/** What each half of an align keyword contributes, as a fraction of the slack. */
const ALIGNMENT: Readonly<Record<string, number>> = {
    min: 0,
    mid: 0.5,
    max: 1,
};

const DEFAULT_ALIGN = 'xmidymid';

interface Alignment {
    /** Null for `none`, which is the one value that permits distortion. */
    x: number | null;
    y: number;
    /** `meet` fits the whole viewBox inside; `slice` covers the whole box. */
    slice: boolean;
}

/**
 * Reads the attribute, falling back to what a browser assumes.
 *
 * The optional leading `defer` applies only to `<image>` and is ignored here,
 * which is what it means for everything else.
 */
function readAlignment(preserveAspectRatio: string | null | undefined): Alignment {
    const tokens = (preserveAspectRatio ?? '').trim().toLowerCase().split(/\s+/)
        .filter(token => token.length > 0 && token !== 'defer');

    const align = tokens[0] ?? DEFAULT_ALIGN;
    const slice = tokens[1] === 'slice';

    if (align === 'none') return { x: null, y: 0, slice };

    const parsed = /^x(min|mid|max)y(min|mid|max)$/.exec(align);
    // An align keyword nobody recognises is not a licence to distort: the
    // browser falls back to the default, and so does this.
    if (!parsed) return { x: ALIGNMENT.mid, y: ALIGNMENT.mid, slice };

    return { x: ALIGNMENT[parsed[1]], y: ALIGNMENT[parsed[2]], slice };
}

/** How to place a viewBox of this size inside an output box of that size. */
export function fitViewBox(
    userWidth: number,
    userHeight: number,
    outWidth: number,
    outHeight: number,
    preserveAspectRatio?: string | null,
): ViewBoxFit {
    const wide = userWidth > 0 ? outWidth / userWidth : 1;
    const tall = userHeight > 0 ? outHeight / userHeight : 1;

    const alignment = readAlignment(preserveAspectRatio);
    if (alignment.x === null) {
        return { scaleX: wide, scaleY: tall, offsetX: 0, offsetY: 0 };
    }

    const scale = alignment.slice ? Math.max(wide, tall) : Math.min(wide, tall);

    return {
        scaleX: scale,
        scaleY: scale,
        offsetX: (outWidth - userWidth * scale) * alignment.x,
        offsetY: (outHeight - userHeight * scale) * alignment.y,
    };
}
