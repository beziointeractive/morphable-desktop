/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { Point } from '@/engine/Types';

/**
 * Where the editor canvas is looking.
 *
 * The stage transform is `translate(position) · scale(fit · zoom)`, where `fit`
 * is whatever it took to fit the canvas into the container and `zoom` is the
 * user's own multiplier on top of it. `position` is therefore a fact about one
 * window at one size: the same numbers frame something else entirely in a
 * container of a different shape.
 *
 * What survives a resize — and what is worth writing into a project file — is
 * the workspace point the viewport is centred on. These two functions convert
 * between the two descriptions, and everything that moves the canvas goes
 * through them so the rule exists once.
 */

/** The size of the area the stage is drawn into, in device-independent pixels. */
export interface ViewportSize {
  width: number;
  height: number;
}

/** The combined stage scale: the fit-to-container scale times the user's zoom. */
function totalScale(fit: number, zoom: number): number {
  return fit * zoom;
}

/** The workspace point currently at the centre of the viewport. */
export function viewportCenter(
  position: Point,
  size: ViewportSize,
  fit: number,
  zoom: number,
): Point {
  const scale = totalScale(fit, zoom);
  // A container measured at zero yields a zero fit, and every later step would
  // divide by it. The caller cannot lay anything out at that size anyway.
  if (!Number.isFinite(scale) || scale <= 0) return { x: 0, y: 0 };

  return {
    x: (size.width / 2 - position.x) / scale,
    y: (size.height / 2 - position.y) / scale,
  };
}

/** Where the stage must sit for `center` to be at the middle of the viewport. */
export function viewportPosition(
  center: Point,
  size: ViewportSize,
  fit: number,
  zoom: number,
): Point {
  const scale = totalScale(fit, zoom);
  return {
    x: size.width / 2 - center.x * scale,
    y: size.height / 2 - center.y * scale,
  };
}
