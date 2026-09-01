/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

/**
 * Keeping the parts of a document this build does not recognise.
 *
 * A reader that rebuilds its object from named fields silently deletes anything
 * it was not expecting, and because the writer then saves the rebuilt object,
 * opening a newer project in an older build and pressing save destroys whatever
 * the newer build had added. The loss is total and there is nothing on screen
 * to suggest it happened.
 *
 * The two big records already avoid this by listing what to *drop* rather than
 * what to keep — see `sceneSerialize`, which says so outright. The blocks that
 * cannot use a blocklist, because they are rebuilt from live editor state rather
 * than copied through, use this instead: the leftovers are set aside on the way
 * in and spread back underneath on the way out.
 *
 * This is what OOXML calls `mc:Ignorable` — a reader may skip what it does not
 * understand, but skipping is not the same as deleting.
 */

/** True for a JSON object, which is the only thing that can carry extra keys. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Whatever `source` carries beyond `known`.
 *
 * Empty for anything that is not an object, so a malformed block contributes
 * nothing rather than throwing — this runs on untrusted input, and the caller's
 * own reader is what decides whether the block is usable.
 *
 * `known` is meant to come from something the compiler already checks, never
 * from a list typed out beside the reader — a second copy starts deleting
 * fields the moment the two drift. Where a defaults object exists, `Object.keys`
 * of it is that something (`DEFAULT_PROJECT_VIEW`). Where one does not, the
 * record's own type is (`sceneSerialize`'s `SCENE_RECORD_FIELDS`). One caller
 * has neither and says so in its own comment: a document has no defaults object
 * and no type naming its blocks, so `DOCUMENT_BLOCKS` is hand-written and is
 * the one list nothing checks.
 */
export function unknownKeys(
  source: unknown,
  known: readonly string[],
): Record<string, unknown> {
  if (!isRecord(source)) return {};

  const recognised = new Set(known);
  const leftovers: Record<string, unknown> = {};
  for (const key of Object.keys(source)) {
    if (!recognised.has(key)) leftovers[key] = source[key];
  }
  return leftovers;
}
