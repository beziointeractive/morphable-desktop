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
 * Whether a lookup table really carries an entry of its own under this key.
 *
 * Every constant table in this codebase is a plain object literal, so it
 * inherits `Object.prototype`: `'toString' in ASPECT_RATIOS` is true, and
 * `ASPECT_RATIOS['toString']` is a function. A document and a clipboard payload
 * both choose these key strings, and every fallback meant to catch an
 * unrecognised name — `?? default`, `|| default`, `if (!entry)` — tests for
 * undefined, which an inherited member never is. So a hostile name was not
 * refused: it resolved to a member of the wrong type and arrived downstream as
 * a NaN-sized stage, or as a prototype method called with no receiver.
 *
 * The tables stay object literals rather than becoming null-prototype objects
 * or Maps, because `AspectRatio` and `EasingName` are `keyof typeof` them:
 * `Object.create(null)` types as `any` and a Map would need a second key list
 * to drift against. Only the read changes — and because this narrows, the
 * `as keyof typeof` casts that stood in for the missing check go with it.
 *
 * `Object.prototype.hasOwnProperty.call` rather than `Object.hasOwn`, which is
 * ES2022 and outside the `lib` this project targets.
 */
export function hasOwnKey<T extends object>(table: T, key: PropertyKey): key is keyof T {
  return Object.prototype.hasOwnProperty.call(table, key);
}
