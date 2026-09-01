/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { invoke } from '@tauri-apps/api/core';

/**
 * Media format verification by content signature.
 *
 * A file extension is a hint supplied by whoever named the file; it carries no
 * authority. Routing a file to a decoder on the strength of its name is the
 * confusion attack in which content reaches a parser that was never intended to
 * receive it. Every import is therefore checked against the leading bytes of
 * the file itself.
 *
 * The read is performed natively and bounded to the header, so probing a
 * multi-gigabyte video costs the same as probing an icon. The web platform
 * offers no partial-read primitive for a local *path*, which is why this check
 * lives behind an IPC command rather than in the frontend.
 *
 * A file dropped on the window has no path, but it is a `Blob` and slicing one
 * is free — so the dropped case sends the header bytes instead of a path. The
 * identification stays on the host either way. Doing it here for dropped files
 * would put a second signature table in a second language, and this codebase
 * has a documented history of exactly that going out of step.
 */

/**
 * Header bytes the host reads.
 *
 * Must be at least `SIGNATURE_PROBE_BYTES` in `media.rs`, which is what the
 * longest signature there needs; the host ignores the excess, so erring long is
 * free and erring short silently stops matching the longer families.
 */
const HEADER_PROBE_BYTES = 16;

/** Signature families accepted for each import class. */
const ACCEPTED: Record<AssetClass, ReadonlySet<string>> = {
  image: new Set(['png', 'jpeg', 'gif', 'webp']),
  video: new Set(['mp4', 'mov', 'matroska', 'avi']),
  audio: new Set(['mp3', 'wav', 'ogg', 'flac', 'm4a', 'mp4']),
  vector: new Set(['xml']),
};

export type AssetClass = 'image' | 'video' | 'audio' | 'vector';

export interface SignatureCheck {
  /** Whether the content matches the class the caller intends to import it as. */
  ok: boolean;
  /** The signature family detected in the file header. */
  detected: string;
}

/** Ask the native layer to identify a file by its leading bytes. */
export async function detectSignature(path: string): Promise<string> {
  try {
    return await invoke<string>('verify_file_signature', { path });
  } catch (error) {
    console.warn('[fileSignature] Could not probe file:', error);
    return 'unknown';
  }
}

/** Pure predicate, separated from the IPC call so it can be tested directly. */
export function signatureMatchesClass(detected: string, assetClass: AssetClass): boolean {
  return ACCEPTED[assetClass].has(detected);
}

/**
 * Verify that a file's content matches the class it is being imported as.
 *
 * Returns the detected family alongside the verdict so the caller can report
 * what was actually found rather than only that the file was refused.
 */
export async function verifyAssetSignature(
  path: string,
  assetClass: AssetClass,
): Promise<SignatureCheck> {
  const detected = await detectSignature(path);
  return { ok: signatureMatchesClass(detected, assetClass), detected };
}

/** Identify a dropped file by its leading bytes, which is all it can offer. */
export async function detectDroppedSignature(file: Blob): Promise<string> {
  try {
    const header = new Uint8Array(await file.slice(0, HEADER_PROBE_BYTES).arrayBuffer());
    return await invoke<string>('identify_header_signature', { header: Array.from(header) });
  } catch (error) {
    console.warn('[fileSignature] Could not probe dropped file:', error);
    return 'unknown';
  }
}

/**
 * The same verdict for a file that arrived without a path.
 *
 * `File.type` is derived from the extension by the browser, so a `.png` that is
 * something else reaches the drop path claiming to be an image. This is the
 * check the picker has always applied, on the one route that could not use it.
 */
export async function verifyDroppedSignature(
  file: Blob,
  assetClass: AssetClass,
): Promise<SignatureCheck> {
  const detected = await detectDroppedSignature(file);
  return { ok: signatureMatchesClass(detected, assetClass), detected };
}
