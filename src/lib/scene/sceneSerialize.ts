/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { Animation, ObjectProps, SerializableAnimation, SerializedScene } from '@/engine/Types';
import { unknownKeys } from '../core/unknownKeys';

/**
 * What belongs in a project file, and what only ever belonged to one session.
 *
 * The runtime holds more per animation and per object than a document needs. Some
 * of it is meaningless once the process that measured it has exited — a
 * `performance.now()` reading is a duration since a clock that no longer exists —
 * and some is rebuilt from scratch on every evaluation. All of it used to reach
 * disk, because the writer copied whatever the runtime happened to be holding.
 *
 * These rules are a blocklist rather than a whitelist, which is the opposite of
 * `serializeAnimation` in `animationClipboard.ts` and deliberately so. A field
 * added to `Animation` later should be *saved* by default and excluded here on
 * purpose; the clipboard wants the reverse, because a payload crossing into
 * another document should carry only what was thought about.
 *
 * Kept apart from the runtime so the rules can be read and tested without
 * constructing one — the same reason `projectSettings`, `projectView` and
 * `sceneMigration` sit out here.
 */

/**
 * Keys that reach `props` but do not belong in a document.
 *
 * `textAnimations` is the renderer's list of the text animations standing on the
 * current frame. Saving it wrote a `progress` frozen at whatever the playhead
 * happened to be on, which the next evaluation immediately overwrote.
 *
 * `motionSmear` is the same kind of thing one step further on: the streak a move
 * animation leaves on the frame being drawn, rebuilt from the animation on every
 * evaluation. Stored, it would reopen the project with whatever blur the playhead
 * was sitting in baked into the object's authored properties.
 *
 * `layer` is not part of the format at all any more — stacking is the order of
 * the object record. It is listed because a document written before that still
 * carries one, and the runtime holds whatever it was given: without this, an old
 * project would keep re-saving the field forever.
 */
const DROPPED_PROPS = ['textAnimations', 'motionSmear', 'layer'] as const;

/**
 * Everything a scene record means to this build.
 *
 * A scene is the one part of the document rebuilt from named fields rather than
 * copied through — the runtime holds it as maps, not as the record on disk — so
 * unlike `props` and an animation it cannot simply keep what it was not
 * expecting. Anything outside this list is a field a later release added; it is
 * set aside on load and written back underneath, so a round trip through this
 * build does not delete it.
 */
/**
 * Written against the type rather than beside it: a field added to
 * `SerializedScene` and forgotten here is a compile error, and so is a name
 * left here after the reader stopped handling it. The second is the direction
 * that costs something — a key still listed is a key excluded from the
 * leftovers, so a later release's data under that name is quietly dropped on
 * the next save with nothing on screen to say so.
 */
const SCENE_RECORD_FIELDS: Record<keyof SerializedScene, true> = {
  id: true, name: true, x: true, y: true, duration: true, aspectRatio: true,
  objects: true, paths: true, animations: true,
};

const SCENE_RECORD_KEYS: readonly string[] = Object.keys(SCENE_RECORD_FIELDS);

/** Whatever a stored scene carries that this build has no reader for. */
export function sceneLeftovers(stored: unknown): Record<string, unknown> {
  return unknownKeys(stored, SCENE_RECORD_KEYS);
}

/**
 * The `initialProps` keys a reader can still reach outside `from` and `to`.
 *
 * `paths` is a morph's starting geometry, and `x`/`y` are the point the animation
 * path editor draws its arrow from when the animation pins neither.
 */
const INITIAL_PROPS_EXTRA_KEYS = ['x', 'y', 'paths'] as const;

/**
 * An object's properties as they belong on disk.
 *
 * Returns a copy: the runtime is still holding the original, and a save must not
 * be able to change what is on screen.
 */
export function serializableProps(props: ObjectProps): ObjectProps {
  const copy = { ...props } as ObjectProps & Record<string, unknown>;
  for (const key of DROPPED_PROPS) delete copy[key];
  return copy;
}

/**
 * An animation's snapshot of its object, reduced to the keys a reader consults.
 *
 * It stored the object's entire property bag, once per animation, and almost none
 * of it is reachable. The interpolator names `initialProps` as the third of four
 * fallbacks, but the tier above it is pre-seeded with
 * `{...ANIMATABLE_PROP_DEFAULTS, ...baseProps}` for every animated object, so that
 * tier answers first for anything the object actually carries. What is left are
 * the two readers that ask for a fixed handful: `paths` for a morph's starting
 * geometry, and `x`/`y` for the point the path editor draws its arrow from.
 *
 * The keys the animation itself names are kept as well. They are covered by the
 * baseline today, but they are the ones the interpolator would reach for if that
 * seeding ever changed, and keeping them costs a handful of bytes.
 *
 * Narrowed on the way out only. The live snapshot keeps growing as the user edits
 * the object, exactly as it did, so nothing about this session changes.
 */
function serializableInitialProps(anim: Animation): Partial<ObjectProps> | undefined {
  if (!anim.initialProps) return undefined;

  const readable = new Set<string>([
    ...Object.keys(anim.from ?? {}),
    ...Object.keys(anim.to ?? {}),
    ...INITIAL_PROPS_EXTRA_KEYS,
  ]);

  const narrowed: Partial<ObjectProps> = {};
  for (const [key, value] of Object.entries(anim.initialProps)) {
    if (readable.has(key)) {
      (narrowed as Record<string, unknown>)[key] = value;
    }
  }
  return narrowed;
}

/**
 * An animation as it belongs on disk.
 *
 * The three functions cannot survive JSON at all. The five clock fields could,
 * but they describe a playback that ended when the file was written: the restore
 * overwrites every one of them, so what was stored was never anything but noise.
 */
export function serializableAnimation(anim: Animation): SerializableAnimation {
  const {
    easing: _easing,
    onComplete: _onComplete,
    path: _path,
    done: _done,
    paused: _paused,
    initialProps: _initialProps,
    ...rest
  } = anim;

  const narrowed = serializableInitialProps(anim);
  return narrowed ? { ...rest, initialProps: narrowed } : rest;
}

