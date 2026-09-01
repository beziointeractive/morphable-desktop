/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { showDialogWindow } from '@/lib/platform/tauri';

/**
 * Handling for assets whose file no longer resolves (moved, renamed or deleted
 * after the project was saved).
 *
 * Projects reference media by path (`convertFileSrc` URL), not by embedded data,
 * so a file that disappears from disk makes the object render as nothing at all.
 * Instead we draw a grey question-mark placeholder at the object's own bounds —
 * the object stays selectable, keeps its transform and animations, and relinking
 * the file restores the artwork — and raise a single warning dialog naming every
 * asset that failed to load.
 */

const BACKGROUND_COLOR = '#3F3F46';
const BORDER_COLOR = '#71717A';
const GLYPH_COLOR = '#A1A1AA';

/** Render at 2x so the placeholder stays crisp when the object is scaled up. */
const SUPERSAMPLE = 2;

/** Hard cap on the offscreen canvas dimensions to keep memory sane. */
const MAX_PLACEHOLDER_DIM = 2048;

const PLACEHOLDER_CACHE_LIMIT = 16;
const placeholderCache = new Map<string, HTMLCanvasElement>();

/**
 * A grey placeholder bitmap sized to `width` x `height` — the object's own
 * bounds — with a centred question mark. Cached per size, since a scene
 * typically has only a handful of distinct dimensions.
 */
export function createMissingAssetPlaceholder(width: number, height: number): HTMLCanvasElement {
  const targetWidth = Math.max(1, Math.round(width));
  const targetHeight = Math.max(1, Math.round(height));
  const key = `${targetWidth}x${targetHeight}`;

  const cached = placeholderCache.get(key);
  if (cached) return cached;

  let ratio = SUPERSAMPLE;
  const largest = Math.max(targetWidth, targetHeight);
  if (largest * ratio > MAX_PLACEHOLDER_DIM) {
    ratio = Math.max(1, MAX_PLACEHOLDER_DIM / largest);
  }

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(targetWidth * ratio));
  canvas.height = Math.max(1, Math.round(targetHeight * ratio));

  const ctx = canvas.getContext('2d');
  if (ctx) {
    const w = canvas.width;
    const h = canvas.height;

    ctx.fillStyle = BACKGROUND_COLOR;
    ctx.fillRect(0, 0, w, h);

    // Inset by half the line width so the border lands on whole pixels
    const borderWidth = Math.max(1, Math.round(ratio));
    ctx.strokeStyle = BORDER_COLOR;
    ctx.lineWidth = borderWidth;
    ctx.strokeRect(borderWidth / 2, borderWidth / 2, w - borderWidth, h - borderWidth);

    const glyphSize = Math.max(8, Math.min(w, h) * 0.5);
    ctx.fillStyle = GLYPH_COLOR;
    ctx.font = `600 ${glyphSize}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', w / 2, h / 2);
  }

  placeholderCache.set(key, canvas);
  if (placeholderCache.size > PLACEHOLDER_CACHE_LIMIT) {
    const oldest = placeholderCache.keys().next();
    if (!oldest.done) placeholderCache.delete(oldest.value);
  }

  return canvas;
}

/** Best-effort display name for an asset: the file name behind its src URL. */
export function getAssetFileName(src?: string): string {
  if (!src) return 'Unknown file';
  try {
    const withoutQuery = src.split(/[?#]/)[0];
    const decoded = decodeURIComponent(withoutQuery);
    const name = decoded.split(/[/\\]/).filter(Boolean).pop();
    return name || decoded;
  } catch {
    return src;
  }
}

/**
 * Objects reported as missing but not yet announced, keyed by object id so the
 * same object re-rendering (or re-mounting on undo/redo) only alerts once.
 */
const pending = new Map<string, string>();
const announced = new Set<string>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * A whole scene's worth of objects fail within the same tick when a project is
 * opened with its media folder gone; wait for them all so the user gets one
 * dialog listing every missing asset rather than one dialog per object.
 */
const FLUSH_DELAY_MS = 500;

function flush() {
  flushTimer = null;
  if (pending.size === 0) return;

  const names = Array.from(pending.values());
  pending.clear();

  const heading = names.length === 1
    ? 'An asset used by this project could not be found:'
    : `${names.length} assets used by this project could not be found:`;

  const message = [
    heading,
    '',
    ...names.map(name => `  •  ${name}`),
    '',
    'They may have been moved, renamed or deleted. Placeholders are shown on the canvas until the files are available again.',
  ].join('\n');

  showDialogWindow(message, 'warning').catch(error => {
    console.error('Failed to show missing asset dialog:', error);
  });
}

/**
 * Record that an object's asset failed to load. Alerts are coalesced into a
 * single warning dialog, and each object is only ever announced once per
 * session unless {@link resetMissingAssetReports} clears the record.
 */
export function reportMissingAsset(id: string, type: string, src?: string): void {
  if (announced.has(id)) return;
  announced.add(id);

  pending.set(id, `${getAssetFileName(src)}  (${type})`);

  if (flushTimer === null) {
    flushTimer = setTimeout(flush, FLUSH_DELAY_MS);
  }
}

/** Forget an object's report so a later failure alerts again (e.g. after relinking). */
export function clearMissingAssetReport(id: string): void {
  announced.delete(id);
  pending.delete(id);
}

/** Forget every report — called when a different project is loaded. */
export function resetMissingAssetReports(): void {
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  pending.clear();
  announced.clear();
}
