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
 * Text on the platform clipboard, and whether the clipboard could be read at
 * all.
 *
 * The two are distinct: empty text from a readable clipboard means the user
 * copied nothing useful, while an unreadable clipboard means we know nothing
 * and the caller may fall back to whatever it last held itself.
 */
export interface SystemClipboardRead {
  readable: boolean;
  text: string | null;
}

/**
 * Writes text to the platform clipboard, preferring the host over the webview.
 *
 * The Tauri command talks to the real system clipboard on every platform;
 * `navigator.clipboard` is the fallback for a plain browser session, where it
 * is subject to permission and transient-activation rules the host has none of.
 */
export async function writeSystemText(text: string): Promise<boolean> {
  try {
    const { writeText } = await import('@tauri-apps/plugin-clipboard-manager');
    await writeText(text);
    return true;
  } catch {
    // Not running under the host, or the host denied the call.
  }

  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Reads the platform clipboard, by the same preference as writing. */
export async function readSystemText(): Promise<SystemClipboardRead> {
  try {
    const { readText } = await import('@tauri-apps/plugin-clipboard-manager');
    return { readable: true, text: await readText() };
  } catch {
    // Not running under the host, or the host denied the call.
  }

  try {
    return { readable: true, text: await navigator.clipboard.readText() };
  } catch {
    return { readable: false, text: null };
  }
}
