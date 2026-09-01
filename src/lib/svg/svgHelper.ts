/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { Canvg } from 'canvg';

/**
 * SVG parsing + rasterization helpers.
 *
 * SVG objects store their raw markup in `props.svgSource` so projects stay
 * self-contained (no dependency on the original file staying on disk). At
 * render time the markup is rasterized with canvg into an offscreen canvas
 * which is then fed to a Konva.Image — the approach documented at
 * https://konvajs.org/docs/sandbox/SVG_On_Canvas.html
 */

export interface SvgSize {
  width: number;
  height: number;
}

/**
 * Paint overrides applied to every element in the artwork before rasterization.
 * Any field left undefined leaves that property exactly as authored.
 */
export interface SvgPaintOverrides {
  fill?: string;
  fillOpacity?: number;
  stroke?: string;
  strokeOpacity?: number;
  strokeWidth?: number;
}

/** Fallback size used when an SVG declares neither dimensions nor a viewBox. */
export const DEFAULT_SVG_SIZE = 200;

/** Rasterize at 2x the object size so the bitmap stays crisp when scaled up. */
const SUPERSAMPLE = 2;

/** Hard cap on the offscreen canvas dimensions to keep memory sane. */
const MAX_RASTER_DIM = 4096;

const NORMALIZE_CACHE_LIMIT = 32;
const RASTER_CACHE_LIMIT = 32;

const normalizeCache = new Map<string, string>();
const rasterCache = new Map<string, HTMLCanvasElement>();
const pendingRasters = new Map<string, Promise<HTMLCanvasElement>>();

/** Insert into a Map used as a bounded LRU-ish cache (oldest entry evicted). */
function cacheSet<T>(cache: Map<string, T>, key: string, value: T, limit: number) {
  cache.set(key, value);
  if (cache.size > limit) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
}

/** Cheap, stable string hash (djb2) — used to key caches without storing markup. */
function hashSource(source: string): string {
  let hash = 5381;
  for (let i = 0; i < source.length; i++) {
    hash = ((hash << 5) + hash + source.charCodeAt(i)) | 0;
  }
  return `${source.length.toString(36)}_${(hash >>> 0).toString(36)}`;
}

/** Parse a CSS/SVG length like "128", "128px", "10em" — only absolute px-ish units are honoured. */
function parseLength(value: string | null): number | null {
  if (!value) return null;
  const match = value.trim().match(/^(-?[\d.]+)\s*(px|pt|pc|cm|mm|in)?$/i);
  if (!match) return null;
  const num = parseFloat(match[1]);
  if (!isFinite(num) || num <= 0) return null;
  const unit = (match[2] || 'px').toLowerCase();
  const perUnit: Record<string, number> = {
    px: 1, pt: 96 / 72, pc: 16, cm: 96 / 2.54, mm: 96 / 25.4, in: 96,
  };
  return num * (perUnit[unit] ?? 1);
}

/** Parse markup into an <svg> root element, or null if it isn't valid SVG. */
function parseSvgRoot(source: string): SVGSVGElement | null {
  if (!source || !source.trim()) return null;
  try {
    const doc = new DOMParser().parseFromString(source, 'image/svg+xml');
    if (doc.getElementsByTagName('parsererror').length > 0) return null;
    const root = doc.documentElement;
    if (!root || root.tagName.toLowerCase() !== 'svg') return null;
    return root as unknown as SVGSVGElement;
  } catch {
    return null;
  }
}

/** True when the given text can be parsed as an SVG document. */
export function isSvgSource(source: string): boolean {
  return parseSvgRoot(source) !== null;
}

/** Read the viewBox as [minX, minY, width, height], or null when absent/invalid. */
function readViewBox(root: Element): [number, number, number, number] | null {
  const raw = root.getAttribute('viewBox');
  if (!raw) return null;
  const parts = raw.trim().split(/[\s,]+/).map(Number);
  if (parts.length !== 4 || parts.some(n => !isFinite(n))) return null;
  if (parts[2] <= 0 || parts[3] <= 0) return null;
  return [parts[0], parts[1], parts[2], parts[3]];
}

/**
 * Intrinsic size of the SVG: explicit width/height attributes when they use
 * absolute units, otherwise the viewBox extents, otherwise a square fallback.
 */
export function getSvgIntrinsicSize(source: string): SvgSize {
  const root = parseSvgRoot(source);
  if (!root) return { width: DEFAULT_SVG_SIZE, height: DEFAULT_SVG_SIZE };

  const attrWidth = parseLength(root.getAttribute('width'));
  const attrHeight = parseLength(root.getAttribute('height'));
  if (attrWidth && attrHeight) return { width: attrWidth, height: attrHeight };

  const viewBox = readViewBox(root);
  if (viewBox) {
    // A single absolute dimension still wins; derive the other from the viewBox ratio.
    const ratio = viewBox[2] / viewBox[3];
    if (attrWidth) return { width: attrWidth, height: attrWidth / ratio };
    if (attrHeight) return { width: attrHeight * ratio, height: attrHeight };
    return { width: viewBox[2], height: viewBox[3] };
  }

  const single = attrWidth || attrHeight;
  if (single) return { width: single, height: single };
  return { width: DEFAULT_SVG_SIZE, height: DEFAULT_SVG_SIZE };
}

/**
 * Rewrite the markup so canvg can scale it deterministically:
 *  - guarantee a viewBox exists (canvg divides by it when scaling)
 *  - set width/height to the viewBox extents so relative units inside the
 *    document resolve against user-space coordinates
 *  - drop <script> elements, which have no business in a rendered asset
 */
export function normalizeSvgSource(source: string): string {
  const cached = normalizeCache.get(source);
  if (cached) return cached;

  const root = parseSvgRoot(source);
  if (!root) return source;

  root.querySelectorAll('script').forEach(node => node.remove());

  let viewBox = readViewBox(root);
  if (!viewBox) {
    const { width, height } = getSvgIntrinsicSize(source);
    viewBox = [0, 0, width, height];
    root.setAttribute('viewBox', viewBox.join(' '));
  }

  root.setAttribute('width', String(viewBox[2]));
  root.setAttribute('height', String(viewBox[3]));

  const normalized = new XMLSerializer().serializeToString(root);
  cacheSet(normalizeCache, source, normalized, NORMALIZE_CACHE_LIMIT);
  return normalized;
}

/** True when a paint value means "don't paint this" and should be left alone. */
function isNonePaint(value: string | null | undefined): boolean {
  return !!value && value.trim().toLowerCase() === 'none';
}

/**
 * Force paint properties onto every element in the document.
 *
 * Values are written as inline styles rather than presentation attributes: inline
 * style outranks attributes, `<style>` block rules and inheritance all at once, so
 * a single pass wins against however the artwork happened to declare its paint.
 * That matters for Illustrator/Figma exports, which typically paint via `style=`
 * or a class rule rather than a `fill` attribute.
 *
 * Elements painted `none` keep that: forcing a fill onto an outline icon would
 * turn it into a solid blob.
 */
export function applyPaintOverrides(root: SVGSVGElement, overrides: SvgPaintOverrides): void {
  const { fill, fillOpacity, stroke, strokeOpacity, strokeWidth } = overrides;
  const hasAny =
    fill !== undefined || fillOpacity !== undefined || stroke !== undefined ||
    strokeOpacity !== undefined || strokeWidth !== undefined;
  if (!hasAny) return;

  const elements: Element[] = [root, ...Array.from(root.querySelectorAll('*'))];

  for (const element of elements) {
    const style = (element as SVGElement).style;
    if (!style) continue;
    // Masks are evaluated by luminance and filters by their own primitives —
    // repainting their contents would change what they mask/filter, not the artwork.
    if (element !== root && element.closest('mask, filter')) continue;

    if (fill !== undefined) {
      const current = style.getPropertyValue('fill') || element.getAttribute('fill');
      if (!isNonePaint(current)) style.setProperty('fill', fill);
    }
    if (stroke !== undefined) {
      const current = style.getPropertyValue('stroke') || element.getAttribute('stroke');
      if (!isNonePaint(current)) style.setProperty('stroke', stroke);
    }
    if (fillOpacity !== undefined) {
      style.setProperty('fill-opacity', String(fillOpacity));
    }
    if (strokeOpacity !== undefined) {
      style.setProperty('stroke-opacity', String(strokeOpacity));
    }
    if (strokeWidth !== undefined) {
      style.setProperty('stroke-width', String(strokeWidth));
    }
  }
}

/** Stable cache signature for a set of overrides (key order independent). */
function overrideSignature(overrides?: SvgPaintOverrides): string {
  if (!overrides) return '';
  const keys = Object.keys(overrides).sort() as (keyof SvgPaintOverrides)[];
  return keys
    .filter(key => overrides[key] !== undefined)
    .map(key => `${key}:${overrides[key]}`)
    .join(',');
}

/**
 * Render SVG markup into an offscreen canvas sized to `width` x `height`
 * (supersampled for sharpness). Results are cached per source + size + paint
 * overrides, so repeated renders of the same object are free.
 *
 * Rejects when the markup can't be parsed as SVG.
 */
export async function rasterizeSvg(
  source: string,
  width: number,
  height: number,
  overrides?: SvgPaintOverrides,
): Promise<HTMLCanvasElement> {
  const targetWidth = Math.max(1, Math.round(width));
  const targetHeight = Math.max(1, Math.round(height));
  const key = `${hashSource(source)}|${targetWidth}x${targetHeight}|${overrideSignature(overrides)}`;

  const cached = rasterCache.get(key);
  if (cached) return cached;

  const inFlight = pendingRasters.get(key);
  if (inFlight) return inFlight;

  const task = (async () => {
    const normalized = normalizeSvgSource(source);
    const root = parseSvgRoot(normalized);
    if (!root) {
      throw new Error('Invalid SVG source');
    }

    // normalizeSvgSource guarantees width/height match the viewBox extents
    const userWidth = parseLength(root.getAttribute('width')) || DEFAULT_SVG_SIZE;
    const userHeight = parseLength(root.getAttribute('height')) || DEFAULT_SVG_SIZE;

    let markup = normalized;
    if (overrides) {
      applyPaintOverrides(root, overrides);
      markup = new XMLSerializer().serializeToString(root);
    }

    let ratio = SUPERSAMPLE;
    const largest = Math.max(targetWidth, targetHeight);
    if (largest * ratio > MAX_RASTER_DIM) {
      ratio = MAX_RASTER_DIM / largest;
    }

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(targetWidth * ratio));
    canvas.height = Math.max(1, Math.round(targetHeight * ratio));

    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not acquire a 2D context for SVG rasterization');

    // Stretch user-space coordinates onto the canvas ourselves rather than via
    // canvg's scaleWidth/scaleHeight, which routes through a transform-origin
    // dependent root transform. canvg renders into the context as-is, so the
    // document fills the canvas exactly on both axes.
    ctx.scale(canvas.width / userWidth, canvas.height / userHeight);

    const renderer = Canvg.fromString(ctx, markup, {
      ignoreMouse: true,
      ignoreAnimation: true,
      // Our canvas is already sized and empty; don't let the document resize or clear it.
      ignoreDimensions: true,
      ignoreClear: true,
    });
    await renderer.render();

    ctx.setTransform(1, 0, 0, 1, 0, 0);

    cacheSet(rasterCache, key, canvas, RASTER_CACHE_LIMIT);
    return canvas;
  })();

  pendingRasters.set(key, task);
  try {
    return await task;
  } finally {
    pendingRasters.delete(key);
  }
}
