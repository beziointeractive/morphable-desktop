/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

/** The height the preset scales are expressed against. */
const REFERENCE_HEIGHT = 1080;

/** Chosen when the export dimensions match no preset. */
export const CUSTOM_RESOLUTION_ID = 'custom';

export interface ResolutionOption {
    id: string;
    label: string;
    width: number;
    height: number;
}

/**
 * The scales offered, largest first.
 *
 * Scales rather than fixed sizes: a scene's canvas is its own shape, and a
 * vertical or square project has to scale to the same choices as a 16:9 one.
 */
const PRESET_SCALES: readonly { id: string; scale: number }[] = [
    { id: '4k', scale: 2 },
    { id: '1080p', scale: 1 },
    { id: '720p', scale: 720 / REFERENCE_HEIGHT },
    { id: '480p', scale: 480 / REFERENCE_HEIGHT },
    { id: '360p', scale: 360 / REFERENCE_HEIGHT },
];

/**
 * Names a size the way video is named: by its short edge.
 *
 * The labels used to be fixed strings, so a vertical 1080×1920 project offered
 * "4K (2160p)" for an export that is 2160×3840 — a height the label denies.
 * Deriving the name from the size it actually produces cannot say that.
 */
function resolutionLabel(width: number, height: number): string {
    const shortEdge = Math.min(width, height);
    const name = `${shortEdge}p`;
    return shortEdge >= 2160 ? `4K (${name})` : name;
}

/** The export sizes offered for a canvas of `base` dimensions. */
export function resolutionOptions(base: { width: number; height: number }): ResolutionOption[] {
    return PRESET_SCALES.map(preset => {
        const width = Math.round(base.width * preset.scale);
        const height = Math.round(base.height * preset.scale);
        return { id: preset.id, label: resolutionLabel(width, height), width, height };
    });
}

/**
 * Which option a given size is, or `CUSTOM_RESOLUTION_ID` for none of them.
 *
 * This used to fall back to the 1080p entry, so a project exported at a size no
 * preset produces displayed "1080p (Full HD)" while writing something else
 * entirely — and picking that same entry to correct it changed nothing.
 */
export function matchResolution(
    options: readonly ResolutionOption[],
    width: number,
    height: number,
): string {
    const match = options.find(option => option.width === width && option.height === height);
    return match?.id ?? CUSTOM_RESOLUTION_ID;
}
