/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { MIN_FPS, MAX_FPS } from '../core/constants';
import { OBJECT_TYPES } from '@/engine/Types';
import type { RuntimeState } from '@/engine/Types';

/**
 * Validation of untrusted `.mrp` documents.
 *
 * A project file is designed to be shared, so the application cannot assume it
 * wrote the file it is opening. Every field arriving from disk is treated as
 * attacker-controlled until it has passed through here.
 *
 * The policy is reject-in-full rather than repair. A partially applied load
 * leaves the runtime, the history stack and the timeline mutually inconsistent,
 * and the behaviour of the editor from that point is undefined — a state that is
 * harder to diagnose than a refused file.
 */

/** Beyond this an object collection is malformed or hostile, not authored. */
const MAX_OBJECTS = 10_000;
/** Likewise for scenes; a composition does not approach this. */
const MAX_SCENES = 1_000;
/** Likewise for animations; a hand-built scene does not approach this. */
const MAX_ANIMATIONS = 50_000;
/** Milliseconds. Roughly 24 hours — far past any plausible composition. */
const MAX_DURATION_MS = 86_400_000;
/**
 * Guards against a single embedded SVG exhausting memory on parse.
 *
 * Exported because a document is not the only way markup arrives: the clipboard
 * reads the real system clipboard, so it is the same boundary and takes the
 * same ceiling.
 */
export const MAX_SVG_SOURCE_BYTES = 5 * 1024 * 1024;
/** Likewise for motion paths; one per animation is the natural ceiling. */
const MAX_PATHS = 10_000;
/** A hand-drawn path does not approach this; a generated one is not authored. */
const MAX_PATH_POINTS = 100_000;
/** A cubic bezier is four control points. Not three, and not five. */
const BEZIER_POINT_COUNT = 4;

/**
 * The path kinds a document may carry.
 *
 * `PathType` also admits `'function'`, and the serializer deliberately drops
 * those on the way out — a function cannot survive JSON. Nothing this
 * application writes can therefore contain one, so a file that does is
 * hand-made, and the evaluator calls `data` without checking it is callable
 * ([Runtime.ts](../engine/Runtime.ts) `pathObj.type === 'function'`). That call
 * happens inside the load's own `seekAll`, after `setState` has already replaced
 * the runtime — so it is refused here instead.
 */
const STORABLE_PATH_TYPES: ReadonlySet<string> = new Set(['bezier', 'waypoints']);

/**
 * Derived from the engine's own list rather than restated here. A second copy
 * would drift the moment a new object type was added, and the failure would be
 * silent: every project using the new type would be rejected as malformed.
 */
const KNOWN_OBJECT_TYPES: ReadonlySet<string> = new Set(OBJECT_TYPES);

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Finite, non-negative, and within an explicit ceiling.
 *
 * Exported for the clipboard, which can otherwise paste a timing this refuses —
 * writing a project the application's own reader will not open.
 */
export function isSaneDuration(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_DURATION_MS;
}

/**
 * Validate the scene portion of a project document.
 *
 * Accepts both document shapes, and must: validation runs before migration, by
 * design — a hostile document is rejected on what it actually says rather than
 * on what the migrator made of it — so this sees pre-scenes documents exactly as
 * they were written.
 *
 * Returns every error found rather than stopping at the first, so a user
 * presented with a rejection can see what is actually wrong with the file.
 */
export function validateRuntimeState(input: unknown): ValidationResult {
  if (!isPlainObject(input)) {
    return { valid: false, errors: ['Scene is not an object'] };
  }

  // A document with no `scenes` predates them and carries one scene's contents
  // at its root. Same check either way; only where to look for it differs.
  if ((input as Record<string, unknown>).scenes === undefined) {
    return validateSceneContents(input, 'Scene');
  }

  return validateDocument(input as Record<string, unknown>);
}

/** Validate a multi-scene document: the scene list, then each scene in it. */
function validateDocument(input: Record<string, unknown>): ValidationResult {
  const errors: string[] = [];
  const { scenes, activeSceneId } = input;

  if (!Array.isArray(scenes)) {
    return { valid: false, errors: ['Scene list is not an array'] };
  }
  if (scenes.length === 0) {
    errors.push('Project contains no scenes');
  }
  if (scenes.length > MAX_SCENES) {
    errors.push(`Scene count ${scenes.length} exceeds the permitted maximum of ${MAX_SCENES}`);
  }

  const ids = new Set<string>();
  scenes.forEach((scene, index) => {
    if (!isPlainObject(scene)) {
      errors.push(`Scene at index ${index} is not an object`);
      return;
    }

    const label = typeof scene.name === 'string' ? `Scene "${scene.name}"` : `Scene at index ${index}`;

    if (typeof scene.id !== 'string' || scene.id.length === 0) {
      errors.push(`${label} has no identifier`);
    } else if (ids.has(scene.id)) {
      // Two scenes under one id makes every reference to it ambiguous, starting
      // with which one `activeSceneId` names.
      errors.push(`Duplicate scene identifier "${scene.id}"`);
    } else {
      ids.add(scene.id);
    }

    if (typeof scene.name !== 'string') {
      errors.push(`${label} has no name`);
    }
    for (const axis of ['x', 'y'] as const) {
      if (typeof scene[axis] !== 'number' || !Number.isFinite(scene[axis])) {
        errors.push(`${label} has a non-numeric ${axis} position`);
      }
    }
    if (!isSaneDuration(scene.duration)) {
      errors.push(`${label} has an out-of-range duration`);
    }
    // Only that it is a name, not that it is one this build knows. A preset from
    // a later release is not a malformed document, and `sceneDimensions` already
    // falls back to the default stage rather than producing a NaN-sized one — so
    // refusing the project here would be stricter than the thing the check was
    // guarding. The migration pass reports it instead, and the original name is
    // left on the scene so a newer build reopening the file still finds it.
    if (typeof scene.aspectRatio !== 'string') {
      errors.push(`${label} has no canvas size`);
    }

    const contents = validateSceneContents(scene, label);
    errors.push(...contents.errors);
  });

  if (typeof activeSceneId !== 'string' || !ids.has(activeSceneId)) {
    errors.push(`Active scene "${String(activeSceneId)}" names no scene in the project`);
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Validate one scene's contents.
 *
 * `label` names the scene in every message, so a rejection in a five-scene
 * document says which scene is at fault.
 */
function validateSceneContents(input: unknown, label: string): ValidationResult {
  const errors: string[] = [];

  if (!isPlainObject(input)) {
    return { valid: false, errors: [`${label} is not an object`] };
  }

  const { objects, animations, paths } = input as Record<string, unknown>;

  if (!isPlainObject(objects)) {
    errors.push(`${label} has no object map`);
  } else {
    const ids = Object.keys(objects);
    if (ids.length > MAX_OBJECTS) {
      errors.push(`Object count ${ids.length} exceeds the permitted maximum of ${MAX_OBJECTS}`);
    }
    for (const id of ids) {
      const obj = objects[id];
      if (!isPlainObject(obj)) {
        errors.push(`Object ${id} is not an object`);
        continue;
      }
      if (typeof obj.type !== 'string' || !KNOWN_OBJECT_TYPES.has(obj.type)) {
        errors.push(`Object ${id} has unknown type "${String(obj.type)}"`);
      }
      if (!isPlainObject(obj.props)) {
        errors.push(`Object ${id} has no property set`);
      } else if (oversizedSvg(obj.props)) {
        errors.push(`Object ${id} embeds an SVG larger than the permitted maximum`);
      }
      // `baseProps` was checked nowhere at all, so `baseProps: 5` passed and
      // then replaced an object's authored values with a number. It carries the
      // same embedded markup as `props` and needs the same ceiling.
      if (obj.baseProps !== undefined) {
        if (!isPlainObject(obj.baseProps)) {
          errors.push(`Object ${id} has a baseline that is not a property set`);
        } else if (oversizedSvg(obj.baseProps)) {
          errors.push(`Object ${id} embeds an SVG larger than the permitted maximum`);
        }
      }
    }
  }

  // A `layers` list and a per-object `layer` are what a document written before
  // stacking became the object order carries. Neither is checked, and neither is
  // read: they are ignored on load rather than refused, so an old project opens.

  if (animations !== undefined) {
    if (!Array.isArray(animations)) {
      errors.push(`${label} has an animation list that is not an array`);
    } else {
      if (animations.length > MAX_ANIMATIONS) {
        errors.push(`Animation count ${animations.length} exceeds the permitted maximum`);
      }
      animations.forEach((anim, index) => {
        if (!isPlainObject(anim)) {
          errors.push(`Animation at index ${index} is not an object`);
          return;
        }
        if (typeof anim.type !== 'string') {
          errors.push(`Animation at index ${index} has no type`);
        }
        // Only that it names something. Whether that something exists is the
        // migrator's business: it already repairs a dangling `groupId` one step
        // later, and refusing to open a whole project over one orphaned
        // animation was the harsher of two answers to the same question.
        // `dropDanglingAnimations` removes it and reports the count, so it is
        // not the silent corruption this check was written to prevent.
        if (typeof anim.objId !== 'string') {
          errors.push(`Animation at index ${index} names no object`);
        }
        if (!isSaneDuration(anim.delay)) {
          errors.push(`Animation at index ${index} has an out-of-range delay`);
        }
        if (!isSaneDuration(anim.duration)) {
          errors.push(`Animation at index ${index} has an out-of-range duration`);
        }
        // The sum, not only the parts. Two values each inside the ceiling can
        // end well past it, and the timeline draws against the furthest end an
        // animation reaches — so a pair at the limit put the ruler at twice the
        // ceiling and asked it for a tick every 125ms across two days.
        if (isSaneDuration(anim.delay) && isSaneDuration(anim.duration)
          && !isSaneDuration(anim.delay + anim.duration)) {
          errors.push(`Animation at index ${index} ends beyond the longest project allowed`);
        }
      });
    }
  }

  if (paths !== undefined) {
    if (!isPlainObject(paths)) {
      errors.push(`${label} has a path map that is not an object`);
    } else {
      errors.push(...pathMapErrors(paths));
    }
  }

  return { valid: errors.length === 0, errors };
}

/** True when either property bag carries markup past the ceiling. */
function oversizedSvg(props: Record<string, unknown>): boolean {
  return typeof props.svgSource === 'string' && props.svgSource.length > MAX_SVG_SOURCE_BYTES;
}

/** Finite coordinates on a plain object — what every path consumer indexes into. */
function isPoint(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  return ['x', 'y'].every(axis => typeof value[axis] === 'number' && Number.isFinite(value[axis]));
}

/**
 * Validate the motion paths a scene carries.
 *
 * Every entry was previously accepted on the strength of the map being an
 * object, and the evaluator then indexed and called its contents on trust.
 */
function pathMapErrors(paths: Record<string, unknown>): string[] {
  const errors: string[] = [];
  const ids = Object.keys(paths);
  if (ids.length > MAX_PATHS) {
    errors.push(`Path count ${ids.length} exceeds the permitted maximum of ${MAX_PATHS}`);
  }

  for (const id of ids) {
    const path = paths[id];
    if (!isPlainObject(path)) {
      errors.push(`Path ${id} is not an object`);
      continue;
    }
    if (typeof path.type !== 'string' || !STORABLE_PATH_TYPES.has(path.type)) {
      errors.push(`Path ${id} has unknown type "${String(path.type)}"`);
      continue;
    }
    errors.push(...pathDataErrors(id, path.type, path.data));
  }

  return errors;
}

/** The point list a path of this kind must carry. */
function pathDataErrors(id: string, type: string, data: unknown): string[] {
  if (!Array.isArray(data)) return [`Path ${id} has no point list`];
  if (data.length === 0) return [`Path ${id} has an empty point list`];
  if (data.length > MAX_PATH_POINTS) {
    return [`Path ${id} has more than the permitted maximum of ${MAX_PATH_POINTS} points`];
  }
  if (type === 'bezier' && data.length !== BEZIER_POINT_COUNT) {
    return [`Path ${id} is a bezier with ${data.length} control points rather than ${BEZIER_POINT_COUNT}`];
  }
  if (!data.every(isPoint)) return [`Path ${id} has a point with no finite coordinates`];
  return [];
}

/**
 * Validate the settings portion of a project document.
 *
 * Only the two values that would produce an unusable project are checked, and
 * both are optional: a document written before a setting existed simply omits
 * it, and `normaliseProjectSettings` supplies the rest on the way in. What this
 * catches is a file asserting something impossible — a frame rate no encoder
 * will accept, a timeline longer than a day — which is worth refusing with a
 * reason rather than silently clamping to something the user did not ask for.
 *
 * The field names are the ones the file actually carries. They were `fps` and
 * `duration` here for a long time while the writer emitted `defaultFPS` and
 * `defaultDuration`, so neither check ever ran on a real project.
 */
export function validateProjectSettings(input: unknown): ValidationResult {
  const errors: string[] = [];

  if (!isPlainObject(input)) {
    return { valid: false, errors: ['Settings are not an object'] };
  }

  const fps = input.defaultFPS;
  if (fps !== undefined) {
    if (typeof fps !== 'number' || !Number.isFinite(fps) || fps < MIN_FPS || fps > MAX_FPS) {
      errors.push(`Frame rate must be between ${MIN_FPS} and ${MAX_FPS}`);
    }
  }

  if (input.defaultDuration !== undefined && !isSaneDuration(input.defaultDuration)) {
    errors.push('Project duration is out of range');
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Validate a whole `.mrp` document. Call this before any part of the parsed
 * file reaches the runtime.
 *
 * The `view` block is deliberately not checked. It records where the editor was
 * looking — the pan, the zoom, the playhead, the selection — and refusing to
 * open someone's work because its saved scroll position was malformed would be
 * absurd. `normaliseProjectView` reads it instead, falling back to a fitted
 * canvas. The exception stops there: the scene is what the editor has to be able
 * to trust, and a half-applied one leaves the runtime, the history stack and the
 * timeline disagreeing about what exists.
 */
export function validateProjectFile(input: unknown): ValidationResult {
  if (!isPlainObject(input)) {
    return { valid: false, errors: ['Project file is not an object'] };
  }

  const scene = validateRuntimeState((input as { scene?: unknown }).scene);
  const settings = (input as { settings?: unknown }).settings === undefined
    ? { valid: true, errors: [] as string[] }
    : validateProjectSettings((input as { settings?: unknown }).settings);

  return {
    valid: scene.valid && settings.valid,
    errors: [...scene.errors, ...settings.errors],
  };
}

/** Convenience guard for call sites that only need a boolean. */
export function isValidRuntimeState(input: unknown): input is RuntimeState {
  return validateRuntimeState(input).valid;
}
