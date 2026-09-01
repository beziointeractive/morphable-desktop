/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { convertFileSrc } from '@tauri-apps/api/core';
import { listEasingCurveCache, purgeEasingCurveCache, saveEasingCurveCache } from '../platform/tauri';
import { buildEasingCurveGeometry } from './easingCurve';
import { EASING_CACHE_KEY_SEPARATOR } from '../core/constants';

/** Drawn size of a curve thumbnail, in layout pixels. */
export const EASING_THUMB_WIDTH = 108;
export const EASING_THUMB_HEIGHT = 60;

/** Space kept around the curve so a stroked overshoot is not cut by the edge. */
export const EASING_THUMB_PADDING = 7;

/** Renders are stored at twice the drawn size so they stay sharp on a HiDPI
 *  display without being re-rendered per monitor. */
const THUMB_PIXEL_RATIO = 2;

const CURVE_STROKE = '#0392fd';
const CURVE_STROKE_WIDTH = 2.5;

/**
 * The straight reference line, in a grey that reads on either theme. The
 * render is cached once and shown under both, so it cannot use a theme token.
 */
const BASELINE_STROKE = 'rgba(130, 132, 140, 0.5)';
const BASELINE_STROKE_WIDTH = 1;
const BASELINE_DASH = [3, 3];

/**
 * Paths on disk for the renders already made, read once per window.
 *
 * Held as a promise so the pickers that mount together share the single
 * directory listing instead of each triggering one.
 */
let cacheIndex: Promise<Map<string, string>> | null = null;

/** Renders in flight, so a curve shown twice on screen is drawn once. */
const pendingRenders = new Map<string, Promise<string | null>>();

async function readCacheIndex(): Promise<Map<string, string>> {
  if (!cacheIndex) {
    cacheIndex = listEasingCurveCache()
      .then((entries) => new Map(entries.map((entry) => [entry.key, entry.path])))
      .catch((error) => {
        console.error('Failed to read the easing curve cache:', error);
        return new Map<string, string>();
      });
  }

  return cacheIndex;
}

/**
 * A URL for the cached picture of a curve, drawing and storing it first if
 * this is the first time it has been asked for.
 *
 * Resolves to null when there is no cache to read or write — a browser dev
 * server, or a host that refused the write — which the caller answers by
 * drawing the curve inline instead.
 */
export async function getEasingCurveImage(
  key: string,
  sample: (t: number) => number
): Promise<string | null> {
  const index = await readCacheIndex();

  const cached = index.get(key);
  if (cached) return convertFileSrc(cached);

  const pending = pendingRenders.get(key);
  if (pending) return pending;

  const render = renderAndStore(key, sample, index).finally(() => {
    pendingRenders.delete(key);
  });

  pendingRenders.set(key, render);
  return render;
}

async function renderAndStore(
  key: string,
  sample: (t: number) => number,
  index: Map<string, string>
): Promise<string | null> {
  try {
    const image = await renderCurvePng(sample);
    if (!image) return null;

    const path = await saveEasingCurveCache(key, image);

    // The host drops the renders this one supersedes, so the index has to let
    // go of them too or a later lookup hands back a path that is gone.
    forgetOwner(index, cacheOwner(key));
    index.set(key, path);

    return convertFileSrc(path);
  } catch (error) {
    console.error('Failed to cache an easing curve render:', error);
    return null;
  }
}

/**
 * Discard every render of a subject, for a preset that no longer exists.
 *
 * The host is asked first and the index is only updated once it has answered.
 * The other order dropped the keys, swallowed the rejection and reported
 * success, so a purge that removed nothing left files on disk that nothing
 * would ever name again — the index no longer held them, and no later purge
 * asks for that owner twice.
 */
export async function dropEasingCurveImages(owner: string): Promise<void> {
  await purgeEasingCurveCache(owner);

  const index = await readCacheIndex();
  forgetOwner(index, owner);
}

function cacheOwner(key: string): string {
  const separator = key.indexOf(EASING_CACHE_KEY_SEPARATOR);
  return separator === -1 ? key : key.slice(0, separator);
}

function forgetOwner(index: Map<string, string>, owner: string): void {
  for (const key of index.keys()) {
    if (cacheOwner(key) === owner) index.delete(key);
  }
}

async function renderCurvePng(sample: (t: number) => number): Promise<Uint8Array | null> {
  const canvas = document.createElement('canvas');
  canvas.width = EASING_THUMB_WIDTH * THUMB_PIXEL_RATIO;
  canvas.height = EASING_THUMB_HEIGHT * THUMB_PIXEL_RATIO;

  const context = canvas.getContext('2d');
  if (!context) return null;

  context.scale(THUMB_PIXEL_RATIO, THUMB_PIXEL_RATIO);

  const geometry = buildEasingCurveGeometry(
    sample,
    EASING_THUMB_WIDTH,
    EASING_THUMB_HEIGHT,
    EASING_THUMB_PADDING
  );

  context.setLineDash(BASELINE_DASH);
  context.strokeStyle = BASELINE_STROKE;
  context.lineWidth = BASELINE_STROKE_WIDTH;
  context.stroke(new Path2D(geometry.baseline));

  context.setLineDash([]);
  context.strokeStyle = CURVE_STROKE;
  context.lineWidth = CURVE_STROKE_WIDTH;
  context.lineJoin = 'round';
  context.lineCap = 'round';
  context.stroke(new Path2D(geometry.curve));

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return null;

  return new Uint8Array(await blob.arrayBuffer());
}
