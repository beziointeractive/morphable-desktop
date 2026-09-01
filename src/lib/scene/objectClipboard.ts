/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { OBJECT_TYPES, type ObjectProps, type ObjectType } from '@/engine/Types';
import type { ClipboardItem, SerializedAnimation } from '@/engine/commands/PasteObjectsCommand';
import { parseSerializedAnimation } from '../animation/animationClipboard';
import { APP_VERSION } from '../core/constants';
import { MAX_SVG_SOURCE_BYTES } from '../project/projectValidation';
import { sanitizeSvg } from '../svg/svgSanitizer';
import { readSystemText, writeSystemText } from '../platform/systemClipboard';

/**
 * Copy and paste of scene objects through the operating system clipboard.
 *
 * The clipboard is the system's, not the application's, for one reason that no
 * amount of in-process state can substitute for: every editor window is its own
 * webview with its own stores, so a copy held in a Zustand field can only ever
 * be pasted back into the window it came from. Routing through the OS makes a
 * copy in one project paste into another, and survives closing the source
 * window entirely.
 *
 * Only text can cross that boundary, so a selection travels as JSON wrapped in
 * an envelope that names the format. Reading is therefore an untrusted parse:
 * the clipboard usually holds something else — a URL, a paragraph, a file path —
 * and anything that is not recognisably ours is reported as "nothing to paste"
 * rather than fed to the paste command.
 *
 * Assets are referenced by absolute path in the object's props, so an image
 * pasted into another project keeps resolving from disk; a file that has since
 * moved falls to the usual missing-asset placeholder.
 */

/** Names the payload as ours, so foreign clipboard text is ignored on paste. */
export const CLIPBOARD_FORMAT = 'morphable/objects';

/** Bumped only when the envelope shape changes in a way older builds misread. */
export const CLIPBOARD_VERSION = 1;

interface ClipboardEnvelope {
  format: typeof CLIPBOARD_FORMAT;
  version: number;
  /** Informational: names the build that wrote the copy, for diagnostics. */
  appVersion: string;
  items: ClipboardItem[];
}

/**
 * Holds the last copy when the platform clipboard is unreachable — a browser
 * dev session without clipboard permission, most commonly. It is consulted only
 * when a *read* fails outright, never when the read succeeds and returns text
 * belonging to something else, so a copy made elsewhere still wins.
 */
let unreachableClipboardFallback: string | null = null;

const OBJECT_TYPE_SET: ReadonlySet<string> = new Set<string>(OBJECT_TYPES);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A clipboard entry the paste command can consume, or null if it cannot. */
function parseItem(value: unknown): ClipboardItem | null {
  if (!isRecord(value)) return null;
  if (typeof value.type !== 'string' || !OBJECT_TYPE_SET.has(value.type)) return null;

  // A position is the one thing every object type has and the paste offset
  // needs, so props without it could not be placed on the canvas at all.
  const props = value.props;
  if (!isRecord(props)) return null;
  if (typeof props.x !== 'number' || typeof props.y !== 'number') return null;

  // The one boundary `sanitizeSvg` was not applied at. `readSystemText` reads
  // the real system clipboard, so this markup can have been written by anything
  // on the machine — a page offering "copy this into Morphable" reaches here on
  // Ctrl+V, and the load path sanitises the same field for the same reason.
  if (typeof props.svgSource === 'string') {
    if (props.svgSource.length > MAX_SVG_SOURCE_BYTES) return null;
    props.svgSource = sanitizeSvg(props.svgSource).markup;
  }

  const animations = Array.isArray(value.animations)
    ? value.animations.map(parseSerializedAnimation).filter((a): a is SerializedAnimation => a !== null)
    : [];

  return {
    type: value.type as ObjectType,
    props: props as unknown as ObjectProps,
    animations,
    ...(typeof value.sourceId === 'string' ? { sourceId: value.sourceId } : {}),
  };
}

export function encodeClipboard(items: ClipboardItem[]): string {
  const envelope: ClipboardEnvelope = {
    format: CLIPBOARD_FORMAT,
    version: CLIPBOARD_VERSION,
    appVersion: APP_VERSION,
    items,
  };
  return JSON.stringify(envelope);
}

/**
 * The objects carried by `text`, or null when it holds anything else.
 *
 * A payload from a newer format version is refused rather than read as far as
 * it parses: a partial paste would land objects with silently dropped fields,
 * which is worse than not pasting at all.
 */
export function decodeClipboard(text: string | null | undefined): ClipboardItem[] | null {
  if (!text) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }

  if (!isRecord(parsed)) return null;
  if (parsed.format !== CLIPBOARD_FORMAT) return null;
  if (typeof parsed.version !== 'number' || parsed.version > CLIPBOARD_VERSION) return null;
  if (!Array.isArray(parsed.items)) return null;

  const items = parsed.items.map(parseItem).filter((item): item is ClipboardItem => item !== null);
  return items.length > 0 ? items : null;
}

/** Puts a selection on the system clipboard. Resolves false if it could not. */
export async function writeObjectsToClipboard(items: ClipboardItem[]): Promise<boolean> {
  const encoded = encodeClipboard(items);
  unreachableClipboardFallback = encoded;
  return writeSystemText(encoded);
}

/** The objects currently on the system clipboard, or null if there are none. */
export async function readObjectsFromClipboard(): Promise<ClipboardItem[] | null> {
  const { readable, text } = await readSystemText();
  if (!readable) return decodeClipboard(unreachableClipboardFallback);
  return decodeClipboard(text);
}

/**
 * Whether a paste would do anything, for enabling the menu item.
 *
 * Answering costs a clipboard read, so this is called when a menu opens rather
 * than kept live: the shortcut path reads the clipboard itself at the moment
 * the key is pressed and never consults this.
 */
export async function clipboardHasObjects(): Promise<boolean> {
  return (await readObjectsFromClipboard()) !== null;
}
