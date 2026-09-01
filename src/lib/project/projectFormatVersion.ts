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
 * What a project file claims about the reader it needs.
 *
 * Two numbers rather than one, because "the format changed" and "you cannot
 * read this" are different claims and conflating them makes a reader either too
 * strict or too trusting. A build that refused every file with a higher version
 * would strand a user over a grid colour; one that refused nothing would open a
 * document full of objects it cannot draw and show a broken scene.
 *
 * The pair is the same split ZIP draws between its version-made-by and its
 * version-needed-to-extract, and the one OOXML draws between `mc:Ignorable` and
 * `mc:MustUnderstand`. Photoshop and Affinity both refuse a newer document
 * outright; the value of doing so is not the refusal but the honest message,
 * which is only possible with a number the reader actually consults.
 *
 * `metadata.version` on the document is unaffected. That is the name of the
 * build that wrote the file, which is useful in a bug report and useless as a
 * contract — it moves for reasons that have nothing to do with the format.
 */

/**
 * Bumped whenever the writer changes what it emits.
 *
 * Informational: a reader never refuses on it. It is stamped on the document so
 * a file can say which shape of the format it was written in.
 */
export const PROJECT_FORMAT_VERSION = 1;

/**
 * What this build can render — the number a document's `minReader` is measured
 * against.
 *
 * Its own constant, because the one above moves for *any* change to what the
 * writer emits, including changes that cost a reader nothing. Reading it as the
 * reader version as well meant a build that had bumped it for a cosmetic writer
 * change silently claimed to understand a later format: the gate below stays
 * quiet, the load runs on to the validator, and the user is told "Object x has
 * unknown type" — which is exactly the wrong diagnosis this module exists to
 * replace. Bump this only when this build gains the ability to draw something
 * it previously could not.
 */
export const PROJECT_FORMAT_READER = 1;

/**
 * The oldest reader that can render what this build writes.
 *
 * Bump this **only** for a change an older build genuinely cannot draw — a new
 * object type, a new kind of animation — and never for one it can safely ignore
 * or default. Every bump makes files unopenable somewhere, so the bar is that
 * opening the file would misrepresent the user's work rather than merely lose a
 * refinement of it.
 */
export const PROJECT_FORMAT_MIN_READER = 1;

/** Where the two numbers sit on a document, beside `scene`, `settings` and `view`. */
export interface ProjectFormatStamp {
  formatVersion?: number;
  minReader?: number;
}

/**
 * A document written before the stamp existed, which is every project so far.
 *
 * Zero rather than one: the check below is `>`, so nothing already on disk can
 * be refused by a build that starts reading this. The gate can only ever reject
 * a file written after it shipped.
 */
const UNSTAMPED = 0;

/**
 * What a version string is allowed to look like before it reaches a dialog.
 *
 * An allowlist rather than an escape, because the whole of the value is being
 * quoted back to the user and there is no legitimate version outside this
 * shape. A project file is meant to be shared, so the name of the build that
 * wrote one is attacker-controlled text like everything else in the document —
 * without this, a hostile file could put a paragraph, or a line of control
 * characters, in front of the person opening it.
 */
const VERSION_TEXT = /^[\w.+-]{1,32}$/;

/**
 * The build that wrote the document, or null if it does not say usably.
 *
 * Read from `scene.metadata`, which is where the writer has always put it:
 * document-level metadata living inside the scene block for historical reasons.
 * Moving it would break the readers already looking there, for cosmetic gain.
 */
export function writingBuild(document: unknown): string | null {
  if (typeof document !== 'object' || document === null) return null;
  const scene = (document as { scene?: { metadata?: { version?: unknown } } }).scene;
  const version = scene?.metadata?.version;
  if (typeof version !== 'string' || !VERSION_TEXT.test(version)) return null;
  return version;
}

/** The reader version a document demands, whatever it happens to carry. */
export function requiredReader(document: unknown): number {
  if (typeof document !== 'object' || document === null) return UNSTAMPED;
  const stamp = (document as ProjectFormatStamp).minReader;
  return typeof stamp === 'number' && Number.isFinite(stamp) ? stamp : UNSTAMPED;
}

/**
 * Whether this build can be trusted to render the document, and why not.
 *
 * Answered before validation, so a file from a newer build is turned away with
 * the reason it was actually turned away for. Left to the validator it would
 * come back as "Object x has unknown type", which is true of one field and
 * misleading about the file.
 */
export function readerTooOld(document: unknown): string | null {
  const required = requiredReader(document);
  if (required <= PROJECT_FORMAT_READER) return null;

  // Named where the file says which build wrote it. The application ships an
  // updater, so "update" is a step the user can actually take, and knowing
  // which release to look for is the difference between advice and a shrug.
  const build = writingBuild(document);
  return build === null
    ? 'This project was saved by a newer version of Morphable. Update Morphable to open it.'
    : `This project was saved by Morphable ${build}. Update Morphable to open it.`;
}

/** The stamp every save writes. */
export function formatStamp(): Required<ProjectFormatStamp> {
  return {
    formatVersion: PROJECT_FORMAT_VERSION,
    minReader: PROJECT_FORMAT_MIN_READER,
  };
}
