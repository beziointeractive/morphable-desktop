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
 * Portable asset references for the project document.
 *
 * At runtime an asset is addressed by the URL `convertFileSrc` produces, which
 * embeds the absolute filesystem path of the file. Writing that URL straight
 * into a saved project has a consequence the format's sharing purpose makes
 * unacceptable: the document then carries the author's operating system user
 * name and home directory layout, so publishing a template also publishes
 * `C:\Users\<real name>\<client>\...` to everyone who opens it.
 *
 * The document therefore stores a portable form. An asset inside the project's
 * own directory tree is recorded relative to the project file and carries no
 * machine-specific information at all; an asset outside it falls back to an
 * absolute record, because the reference has to resolve somehow. Conversion runs
 * at the file boundary in both directions, so the runtime continues to hold
 * ordinary asset URLs and no other subsystem is aware of the distinction.
 *
 * Every function here is a pure string operation, which keeps the rules
 * testable without a filesystem.
 */

/** Marks a reference resolved against the project file's own directory. */
export const RELATIVE_PREFIX = 'asset-rel:';
/** Marks a reference that could not be made relative. */
export const ABSOLUTE_PREFIX = 'asset-abs:';

/** Windows drive-letter root, e.g. `C:\` or `C:/`. */
const WINDOWS_ROOT = /^[a-zA-Z]:[\\/]/;
/** UNC network root, e.g. `\\server\share`. */
const UNC_ROOT = /^\\\\[^\\]/;

function isUncPath(path: string): boolean {
  return UNC_ROOT.test(path);
}

function isWindowsPath(path: string): boolean {
  // A network path is a Windows path even though it carries no drive letter.
  // Treating it as POSIX would rebuild it with a single leading separator,
  // turning \\server\share\art.png into /server/share/art.png, which resolves
  // nowhere.
  return WINDOWS_ROOT.test(path) || isUncPath(path);
}

/** Split on either separator so one implementation serves both platforms. */
function segments(path: string): string[] {
  return path.split(/[\\/]+/).filter((s) => s.length > 0);
}

/** Windows path comparison is case-insensitive; POSIX is not. */
function comparable(segment: string, windows: boolean): string {
  return windows ? segment.toLowerCase() : segment;
}

/**
 * Recover the filesystem path from an asset URL.
 *
 * `convertFileSrc` yields `https://asset.localhost/<encoded>` on Windows and
 * `asset://localhost/<encoded>` elsewhere. A value that is already a plain path
 * is returned unchanged, which keeps the function total over the inputs a
 * project document can legitimately contain.
 */
export function decodeAssetUrl(src: string): string | null {
  if (!src) return null;

  const withoutScheme = src
    .replace(/^https?:\/\/asset\.localhost\//, '')
    .replace(/^asset:\/\/localhost\//, '')
    .replace(/^asset:\/\//, '');

  if (withoutScheme === src) {
    // Not an asset URL. Data URIs and remote URLs are left alone; anything else
    // is treated as a path already.
    if (/^(data|https?|blob):/.test(src)) return null;
    return src;
  }

  try {
    return decodeURIComponent(withoutScheme);
  } catch {
    return withoutScheme;
  }
}

/**
 * Longest name shown before it is cut short.
 *
 * A source is not always a path: a data URI has no file name, and its payload
 * is base64 — an alphabet that contains the separator — so splitting one can
 * yield an arbitrarily long "name". The cap is what makes the fallback safe to
 * put in a message.
 */
const MAX_DISPLAY_NAME = 48;

/**
 * The file name a source refers to, for showing to the user.
 *
 * Sources reach the UI as asset URLs — percent-encoded, and prefixed with a
 * scheme and host nobody wants to read in a message about their soundtrack. The
 * decoded path is used when there is one; anything else falls back to its last
 * segment, so a data URI degrades to something short rather than to a wall of
 * base64.
 */
export function fileNameOf(src: string): string {
  const path = decodeAssetUrl(src) ?? src;
  const separator = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  const name = (separator === -1 ? path : path.slice(separator + 1)) || src;
  return name.length > MAX_DISPLAY_NAME ? `${name.slice(0, MAX_DISPLAY_NAME)}…` : name;
}

/**
 * Whether a relative reference climbs out of the tree it is relative to.
 *
 * Not `startsWith('..')`, which is also true of a file *named* `..notes.png` —
 * an ordinary name, and one that sits inside the project. Reading it as an
 * escape cost twice over: the writer fell back to an absolute path and wrote
 * the user's home directory into a document meant for sharing, and the reader
 * refused to resolve a file lying beside the project it belongs to.
 */
export function escapesBase(relative: string): boolean {
  return relative === '..' || relative.startsWith('../');
}

/**
 * Express `target` relative to `baseDir`, or return null when no relative form
 * exists, which today means only a Windows path on another volume.
 *
 * A *relative* `target` is not detected. On POSIX it comes back expressed as an
 * ascent out of the base; on Windows it happens to return null, but through the
 * volume comparison rather than through any test for it.
 */
export function toRelativePath(baseDir: string, target: string): string | null {
  if (!baseDir || !target) return null;

  const windows = isWindowsPath(baseDir) || isWindowsPath(target);
  const baseSegments = segments(baseDir);
  const targetSegments = segments(target);

  if (baseSegments.length === 0 || targetSegments.length === 0) return null;

  // A path on another volume has no relative expression.
  if (windows && comparable(baseSegments[0], true) !== comparable(targetSegments[0], true)) {
    return null;
  }

  let common = 0;
  while (
    common < baseSegments.length &&
    common < targetSegments.length &&
    comparable(baseSegments[common], windows) === comparable(targetSegments[common], windows)
  ) {
    common++;
  }

  const ascent = baseSegments.length - common;
  const descent = targetSegments.slice(common);

  // Forward slashes throughout: the stored form is portable between platforms,
  // and both Windows and POSIX resolve them.
  const parts = [...Array(ascent).fill('..'), ...descent];
  return parts.length > 0 ? parts.join('/') : '.';
}

/** Resolve a stored relative reference against the project directory. */
export function fromRelativePath(baseDir: string, relative: string): string {
  const windows = isWindowsPath(baseDir);
  const separator = windows ? '\\' : '/';

  const baseSegments = segments(baseDir);
  const relativeSegments = segments(relative);
  const resolved = [...baseSegments];

  for (const segment of relativeSegments) {
    if (segment === '.') continue;
    if (segment === '..') {
      if (resolved.length > 0) resolved.pop();
      continue;
    }
    resolved.push(segment);
  }

  const joined = resolved.join(separator);
  if (isUncPath(baseDir)) return `\\\\${joined}`;
  return windows ? joined : `${separator}${joined}`;
}

/**
 * Convert a runtime asset URL into the form stored in the document.
 *
 * `projectDir` is the directory containing the project file. When it is unknown,
 * because the project has never been saved, the absolute form is used.
 */
export function toPortableSrc(src: string, projectDir: string | null): string {
  const path = decodeAssetUrl(src);
  if (!path) return src;

  if (projectDir) {
    const relative = toRelativePath(projectDir, path);
    // Only prefer the relative form when it does not climb out of the project
    // tree. A reference that ascends is no more portable than an absolute one
    // and is harder to reason about.
    if (relative && !escapesBase(relative)) {
      return `${RELATIVE_PREFIX}${relative}`;
    }
  }

  return `${ABSOLUTE_PREFIX}${path}`;
}

/**
 * Whether a resolved reference still sits inside the project's own tree.
 *
 * `toPortableSrc` refuses to record a relative reference that climbs out of the
 * project, falling back to the absolute form — so a document carrying one was
 * not written by this application. Reading it anyway resolved to a path with no
 * relationship to the project at all: `fromRelativePath` runs out of base
 * segments and simply drops the remaining ascents, so
 * `asset-rel:../../../../../../etc/passwd` resolves to exactly that.
 *
 * The filesystem scope refuses such a path today, so this is not what stands
 * between a document and the user's files. It is the reader keeping the promise
 * the writer makes, without which the relative form means nothing.
 *
 * Resolved-then-compared rather than a `startsWith('..')` test on the stored
 * string, because `a/../../b` escapes without beginning with an ascent.
 */
function staysInsideProject(baseDir: string, resolved: string): boolean {
  const back = toRelativePath(baseDir, resolved);
  return back !== null && !escapesBase(back);
}

/**
 * Convert a stored reference back into a filesystem path.
 *
 * Documents written before portable references were introduced hold a raw asset
 * URL, which is decoded unchanged; this is what keeps older projects loadable.
 *
 * Null for a reference that resolves outside the project. The caller leaves the
 * source as it found it, so the missing-asset placeholder reports the object
 * rather than the load failing.
 */
export function fromPortableSrc(stored: string, projectDir: string | null): string | null {
  if (!stored) return null;

  if (stored.startsWith(RELATIVE_PREFIX)) {
    if (!projectDir) return null;
    const resolved = fromRelativePath(projectDir, stored.slice(RELATIVE_PREFIX.length));
    return staysInsideProject(projectDir, resolved) ? resolved : null;
  }

  if (stored.startsWith(ABSOLUTE_PREFIX)) {
    return stored.slice(ABSOLUTE_PREFIX.length);
  }

  return decodeAssetUrl(stored);
}

/**
 * True when the reference carries machine-specific information.
 *
 * **Nothing calls this.** `toPortableSrc` takes the absolute fallback silently
 * for every asset outside the project tree, which is the ordinary arrangement —
 * media in Pictures, project in Documents — so a document meant for sharing
 * names the user's home directory and nobody is told. The check is kept because
 * it is the only place the module's own privacy claim is written down as code;
 * wiring it to a warning at the save is its own piece of work.
 */
export function leaksLocalPath(stored: string): boolean {
  if (!stored) return false;
  if (stored.startsWith(RELATIVE_PREFIX)) return false;
  return decodeAssetUrl(stored) !== null;
}
