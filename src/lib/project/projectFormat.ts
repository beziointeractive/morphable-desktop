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
 * The `.mrp` container.
 *
 * A project document is a JSON scene graph. Earlier releases wrote that JSON to
 * disk verbatim, which had two consequences: files carrying embedded SVG markup
 * grew large, and the document invited direct editing in a text editor, where a
 * malformed hand edit produces a file the application must then reject.
 *
 * The container addresses both. The payload is DEFLATE-compressed and Base64
 * encoded behind a magic header, which typically reduces a scene with embedded
 * vector artwork to a fraction of its former size and incidentally makes the
 * file opaque to casual inspection.
 *
 * What this is not: encryption. No key is involved, the algorithm is documented
 * here, and the source implementing it is published under the GPL. Anyone who
 * wants the JSON can obtain it with standard tools in one step, and that is a
 * deliberate property rather than an oversight — Section 1.7.4 of the project
 * documentation commits to a format the user can read independently of the
 * application, and a container that could not be opened without Morphable would
 * break that commitment. The purpose is size and accident-resistance, not
 * confidentiality, and the documentation states this in the same terms.
 *
 * Three forms are readable, which is what allows the format to change without
 * stranding existing work:
 *
 *   MRPK1:<base64>   DEFLATE-compressed payload   (current)
 *   MRPK0:<base64>   uncompressed payload         (fallback)
 *   {...}            bare JSON                    (legacy)
 *
 * A fourth case is named rather than left to fall through: anything carrying the
 * magic under a number this build does not know is a file from a later release,
 * and it is refused as one instead of being reported as damaged.
 *
 * The fallback exists because DEFLATE is provided here by the Compression
 * Streams API, whose availability varies across the three webview
 * implementations the application targets. Where it is missing the container
 * still forms, with encoding but no compression, and the header records which
 * was used so the reader never has to guess.
 */

import { PROJECT_FILE_MAGIC as MAGIC } from '../core/constants';

/**
 * The container could not be opened, and there is a better answer than "damaged".
 *
 * Both cases this covers are files that are perfectly well formed — one written
 * by a later release, one this platform cannot decompress — and the caller's
 * generic handler would otherwise tell the user their project is corrupt and
 * send them looking for a backup instead of an update.
 */
export class ProjectContainerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProjectContainerError';
  }
}

const FORM_COMPRESSED = `${MAGIC}1:`;
const FORM_PLAIN = `${MAGIC}0:`;

/** Chunked conversion; a single spread of a multi-megabyte array overflows the stack. */
const BINARY_CHUNK = 0x8000;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += BINARY_CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + BINARY_CHUNK));
  }
  return btoa(binary);
}

function base64ToBytes(encoded: string): Uint8Array {
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function hasCompressionStreams(): boolean {
  return typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';
}

async function deflate(input: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([input as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function inflate(input: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([input as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Encode a serialised project document into container form. */
export async function encodeProjectFile(json: string): Promise<string> {
  const payload = new TextEncoder().encode(json);

  if (hasCompressionStreams()) {
    try {
      return FORM_COMPRESSED + bytesToBase64(await deflate(payload));
    } catch (error) {
      // A compression failure must not cost the user their save.
      console.warn('[projectFormat] Compression unavailable, storing uncompressed:', error);
    }
  }

  return FORM_PLAIN + bytesToBase64(payload);
}

/**
 * Decode a project file to its JSON text.
 *
 * Accepts every form the format has used. A bare JSON document is returned
 * unchanged, which is what allows projects written by earlier releases to open.
 */
export async function decodeProjectFile(contents: string): Promise<string> {
  const trimmed = contents.trimStart();

  if (trimmed.startsWith(FORM_COMPRESSED)) {
    // Asked before the payload is decoded, not after. Decoding first meant a
    // damaged file on a platform without Compression Streams reported "damaged"
    // — which is true and is not the reason it will not open, so the user goes
    // looking for a backup that will not open either. It also expanded the whole
    // payload twice over, on the one platform certain to discard it.
    if (!hasCompressionStreams()) {
      throw new ProjectContainerError(
        'This project is compressed and this platform cannot decompress it',
      );
    }
    const bytes = base64ToBytes(trimmed.slice(FORM_COMPRESSED.length).trim());
    return new TextDecoder().decode(await inflate(bytes));
  }

  if (trimmed.startsWith(FORM_PLAIN)) {
    return new TextDecoder().decode(base64ToBytes(trimmed.slice(FORM_PLAIN.length).trim()));
  }

  // A container form this build does not know — a file from a later release.
  // Without this it falls through to the legacy branch, `JSON.parse` meets the
  // header and the user is told their project is damaged, which is the wrong
  // diagnosis for a file that is perfectly well formed.
  if (trimmed.startsWith(MAGIC)) {
    throw new ProjectContainerError(
      'This project uses a newer container format than this version of Morphable can read',
    );
  }

  // Legacy: the document is the JSON.
  return contents;
}

/** Which form the contents use. Nothing in the application reads it; the tests do. */
export function containerForm(contents: string): 'compressed' | 'encoded' | 'legacy-json' {
  const trimmed = contents.trimStart();
  if (trimmed.startsWith(FORM_COMPRESSED)) return 'compressed';
  if (trimmed.startsWith(FORM_PLAIN)) return 'encoded';
  return 'legacy-json';
}
