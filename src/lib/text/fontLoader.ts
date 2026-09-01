/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

/** Called when a newly requested face has finished loading and text metrics may have shifted. */
type FontLoadListener = () => void;

const requestedFaces = new Set<string>();
const listeners = new Set<FontLoadListener>();

/**
 * Subscribes to font-load completions so cached text measurements can be refreshed.
 * Returns an unsubscribe function.
 */
export function onFontLoaded(listener: FontLoadListener): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

/**
 * Requests the face a text object needs.
 *
 * Drawing text on a canvas does not pull in a webfont the way DOM text does, so
 * a family that has never been rendered in the document measures against a
 * fallback until it is loaded explicitly.
 */
export function loadTextFont(fontFamily?: string, fontWeight?: string | number): void {
    if (!fontFamily || typeof document === 'undefined' || !document.fonts) return;

    const weight = String(fontWeight || 400);
    const key = `${weight} ${fontFamily}`;
    if (requestedFaces.has(key)) return;
    requestedFaces.add(key);

    // Size does not select the face, it only has to make the shorthand valid.
    document.fonts.load(`${weight} 16px "${fontFamily}"`)
        .then(faces => {
            if (faces.length > 0) {
                listeners.forEach(listener => listener());
            }
        })
        .catch(() => {
            // A face that failed to resolve should be retried on the next edit.
            requestedFaces.delete(key);
        });
}
