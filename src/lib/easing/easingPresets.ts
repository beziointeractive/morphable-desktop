/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { EasingName, EasingPoints } from '../core/constants';
import { EASING_CACHE_KEY_SEPARATOR } from '../core/constants';
import { hasOwnKey } from '../interaction/ownKey';

/**
 * A curve the user saved, held as one file under the application data
 * directory. The identifier is derived from the name once and never changes,
 * because it is also the file name and the key its cached render hangs off.
 */
export interface EasingPreset {
  id: string;
  name: string;
  points: EasingPoints;
  createdAt: string;
  updatedAt: string;
}

export const MAX_EASING_PRESET_NAME_LENGTH = 48;

/** Longest identifier built from a name, leaving room for a collision suffix. */
const MAX_EASING_PRESET_ID_LENGTH = 40;

/** Used when a name has no characters an identifier can be built from. */
const FALLBACK_PRESET_ID = 'easing';

const DEFAULT_PRESET_NAME = 'Custom easing';

/** Decimal places kept for a control point. */
const POINT_PRECISION = 3;

/**
 * The vertical band a control point may sit in.
 *
 * The horizontal axis is time and cannot run backwards, so it stays within
 * [0, 1]. The vertical axis carries overshoot, and this is the band the editor
 * can actually *draw* — exported so the graph derives its scale from it rather
 * than keeping a second opinion. It used to be a symmetric 3 while the graph
 * could only reach about 1.33, so a handle dragged past that pinned at the edge
 * while the value kept moving, and grabbing it again jumped by everything that
 * had accumulated out of sight.
 *
 * Asymmetric because overshoot is: a curve anticipates a little below zero and
 * carries further above one. `easeInOutBack` is the furthest of the standard
 * curves at -0.55 and 1.55, and this clears it at both ends. Narrower than a
 * symmetric bound would be, which is what lets the graph stay square without
 * flattening the unit box into a strip.
 */
export const MIN_POINT_Y = -0.7;
export const MAX_POINT_Y = 1.7;

/** Suffix appended when duplicating, before any numeric disambiguation. */
const DUPLICATE_SUFFIX = 'copy';

/**
 * Curves that CSS names rather than spells out. Pasting a timing function
 * copied from a stylesheet is the common case, and half the stylesheets in
 * existence use the keyword form.
 */
const CSS_EASING_KEYWORDS: Record<string, EasingPoints> = {
  linear: [0, 0, 1, 1],
  ease: [0.25, 0.1, 0.25, 1],
  'ease-in': [0.42, 0, 1, 1],
  'ease-out': [0, 0, 0.58, 1],
  'ease-in-out': [0.42, 0, 0.58, 1],
};

/** Version stamped into cache keys so a change to the drawing invalidates
 *  every render made by the previous one. */
export const EASING_CURVE_RENDER_VERSION = 'v1';

/** Signature used for curves whose shape is fixed by their name. */
const BUILTIN_SIGNATURE = 'builtin';

const roundPoint = (value: number, limit: number): number =>
  roundInto(value, -limit, limit);

const roundInto = (value: number, min: number, max: number): number => {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** POINT_PRECISION;
  return Math.round(Math.max(min, Math.min(max, value)) * factor) / factor;
};

/** Bring loose numbers into the range a curve can actually be drawn from. */
export function normalizeEasingPoints(points: readonly number[]): EasingPoints {
  return [
    Math.max(0, roundPoint(points[0], 1)),
    roundInto(points[1], MIN_POINT_Y, MAX_POINT_Y),
    Math.max(0, roundPoint(points[2], 1)),
    roundInto(points[3], MIN_POINT_Y, MAX_POINT_Y),
  ];
}

export function easingPointsEqual(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

export function sanitizeEasingPresetName(name: string): string {
  const collapsed = name.replace(/\s+/g, ' ').trim();
  return collapsed.slice(0, MAX_EASING_PRESET_NAME_LENGTH) || DEFAULT_PRESET_NAME;
}

/**
 * Build an identifier for a new preset.
 *
 * Derived from the name so the folder is browsable rather than a pile of
 * opaque keys, and disambiguated against the identifiers already taken so two
 * curves called the same thing cannot overwrite one another.
 */
export function makeEasingPresetId(name: string, takenIds: readonly string[]): string {
  const slug = sanitizeEasingPresetName(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_EASING_PRESET_ID_LENGTH)
    .replace(/-+$/g, '');

  const base = slug || FALLBACK_PRESET_ID;
  if (!takenIds.includes(base)) return base;

  let suffix = 2;
  while (takenIds.includes(`${base}-${suffix}`)) suffix++;
  return `${base}-${suffix}`;
}

/** Name a copy so the original stays recognisable in the list beside it. */
export function makeEasingDuplicateName(name: string, takenNames: readonly string[]): string {
  const base = sanitizeEasingPresetName(`${name} ${DUPLICATE_SUFFIX}`);
  if (!takenNames.includes(base)) return base;

  let suffix = 2;
  while (takenNames.includes(`${base} ${suffix}`)) suffix++;
  return sanitizeEasingPresetName(`${base} ${suffix}`);
}

/**
 * Read a preset off disk, returning null for anything that is not one.
 *
 * The files are plain JSON in a folder the user can open, so a hand-edited or
 * truncated file is an ordinary occurrence rather than an attack, and dropping
 * it is better than letting it break the list.
 */
export function parseEasingPreset(value: unknown): EasingPreset | null {
  if (typeof value !== 'object' || value === null) return null;

  const record = value as Record<string, unknown>;
  const { id, name, points, createdAt, updatedAt } = record;

  if (typeof id !== 'string' || !id) return null;
  if (typeof name !== 'string' || !name) return null;
  if (!Array.isArray(points) || points.length !== 4) return null;
  if (!points.every((point) => typeof point === 'number' && Number.isFinite(point))) return null;

  const stored = typeof createdAt === 'string' ? createdAt : '';

  return {
    id,
    name: sanitizeEasingPresetName(name),
    points: normalizeEasingPoints(points as number[]),
    createdAt: stored,
    updatedAt: typeof updatedAt === 'string' ? updatedAt : stored,
  };
}

export function formatEasingValues(points: readonly number[]): string {
  return points.join(', ');
}

export function formatEasingCss(points: readonly number[]): string {
  return `cubic-bezier(${formatEasingValues(points)})`;
}

/**
 * Recover control points from whatever the clipboard holds.
 *
 * Accepts the shapes an easing realistically arrives in — a CSS timing
 * function with or without its property, a bare list of numbers, the JSON of
 * an exported preset — because the user pasting has no way to know which one
 * this application prefers.
 */
export function parseEasingClipboard(text: string): EasingPoints | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const cssKeyword = trimmed.replace(/;$/, '').toLowerCase();
  if (hasOwnKey(CSS_EASING_KEYWORDS, cssKeyword)) {
    return [...CSS_EASING_KEYWORDS[cssKeyword]];
  }

  const fromPreset = parseEasingJson(trimmed);
  if (fromPreset) return fromPreset;

  const bezier = trimmed.match(/cubic-bezier\s*\(([^)]*)\)/i);
  const source = bezier ? bezier[1] : trimmed;

  const numbers = source
    .replace(/[[\]]/g, '')
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number);

  if (numbers.length !== 4 || numbers.some((value) => !Number.isFinite(value))) return null;

  return normalizeEasingPoints(numbers);
}

function parseEasingJson(text: string): EasingPoints | null {
  if (!text.startsWith('{')) return null;

  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const points = parsed.points;
    if (!Array.isArray(points) || points.length !== 4) return null;
    if (!points.every((point) => typeof point === 'number' && Number.isFinite(point))) return null;
    return normalizeEasingPoints(points as number[]);
  } catch {
    return null;
  }
}

/** The subject a cached render belongs to, for a curve fixed by its name. */
export function defaultEasingCacheOwner(name: EasingName): string {
  return `default-${name}`;
}

/** The subject a cached render belongs to, for a saved preset. */
export function presetEasingCacheOwner(id: string): string {
  return `preset-${id}`;
}

/**
 * The file name a render is stored under. The signature half changes whenever
 * the curve does, so an edited preset asks for a render nobody has yet rather
 * than being served the picture of its previous shape.
 */
export function easingCacheKey(owner: string, signature: string): string {
  return `${owner}${EASING_CACHE_KEY_SEPARATOR}${EASING_CURVE_RENDER_VERSION}-${signature}`;
}

export function defaultEasingCacheKey(name: EasingName): string {
  return easingCacheKey(defaultEasingCacheOwner(name), BUILTIN_SIGNATURE);
}

export function presetEasingCacheKey(id: string, points: readonly number[]): string {
  return easingCacheKey(presetEasingCacheOwner(id), easingPointsSignature(points));
}

/**
 * A short, filename-safe digest of a set of control points (FNV-1a). Only
 * needs to differ when the points do; it guards a picture, not a secret.
 */
export function easingPointsSignature(points: readonly number[]): string {
  const source = formatEasingValues(points);
  let hash = 0x811c9dc5;

  for (let index = 0; index < source.length; index++) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }

  return (hash >>> 0).toString(36);
}
