/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { setWindowBackground } from '@/lib/platform/tauri';
import type { AppSettings } from '@/types/project';

type Theme = AppSettings['theme'];

const THEMES: readonly Theme[] = ['light', 'dark'];

/**
 * The theme this document is already wearing.
 *
 * `useSettings` is called by eight components and they all agree on the answer,
 * so without this the same class is rewritten and the same colour re-sent eight
 * times over on every settings read. Module scope is document scope — each
 * window runs its own copy — which is exactly the scope of the thing being
 * tracked.
 */
let applied: Theme | null = null;

/**
 * Puts the theme on the document itself, and tells the window about it.
 *
 * The theme class has always gone on a `div` inside each page, which dresses
 * the application and stops at its edge. Everything outside that div — `html`,
 * `body`, and every Radix portal, which mount on `body` rather than inside the
 * page — was left resolving `:root`, and `:root` is the light palette. So on
 * the default dark theme the document's own canvas was near-white behind a dark
 * application.
 *
 * Nothing showed it while the window was still. A resize is where it appears:
 * dragging an edge exposes window faster than the page can lay itself out, and
 * what is under the pointer until it catches up is the canvas — a white band
 * flashing along the dragged edge, on every frame of the drag.
 *
 * The class moves up to `html`, where it covers the canvas, the portals and the
 * page alike. The `div` keeps its own copy: it costs nothing, a nested repeat
 * of the same class resolves to the same variables, and every window that
 * renders one is then correct whether or not this ever ran.
 */
export async function applyWindowTheme(theme: Theme): Promise<void> {
  if (applied === theme) return;
  applied = theme;

  const root = document.documentElement;
  root.classList.remove(...THEMES);
  root.classList.add(theme);

  const colour = canvasColour(root);
  if (colour) {
    await setWindowBackground(...colour);
  }
}

/**
 * What the document canvas actually resolved to, as three bytes.
 *
 * Read back off a painted pixel rather than parsed. The palette is written in
 * `oklch`, and a computed `background-color` is serialised in a colour space
 * that follows what was declared — so a reader here would have to implement the
 * conversion, and would then be a second definition of the theme, free to drift
 * from the stylesheet the moment anyone edits a colour. Filling one pixel and
 * reading it back asks the renderer to do it, which is the only answer
 * guaranteed to match what the window is about to show.
 *
 * Null when the pixel comes back anything but opaque, since a background the
 * window can see through is not a colour it can paint with.
 */
function canvasColour(root: Element): [number, number, number] | null {
  try {
    const declared = getComputedStyle(root).backgroundColor;
    if (!declared) return null;

    const probe = document.createElement('canvas');
    probe.width = 1;
    probe.height = 1;

    const context = probe.getContext('2d', { willReadFrequently: true });
    if (!context) return null;

    context.fillStyle = declared;
    context.fillRect(0, 0, 1, 1);

    const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data;
    return alpha === 255 ? [red, green, blue] : null;
  } catch (error) {
    console.warn('[window] could not read the document background:', error);
    return null;
  }
}
