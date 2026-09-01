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
 * How a keyboard shortcut is written on the platform the editor is running on.
 *
 * The handlers already take either modifier — they ask `ctrlKey || metaKey` —
 * so this is about what the menus and tooltips *say*. A menu that offers
 * `Ctrl+C` on a Mac names a key the user would have to reach for deliberately
 * and which is, on that platform, the secondary click.
 *
 * Detection is a property of the machine and cannot change while the editor is
 * open, so it is read once. Every function still takes the answer as a
 * parameter, which is what keeps the labels testable without a browser.
 */

interface PlatformSource {
    platform?: string;
    userAgent?: string;
    userAgentData?: { platform?: string };
}

const APPLE_PLATFORM = /mac|iphone|ipad|ipod/i;

/**
 * Whether the command key stands in for control here.
 *
 * `userAgentData` first because `platform` is deprecated and some engines have
 * begun freezing it; the user agent string is the last resort rather than the
 * first, since it names the engine as well as the machine and matches more
 * loosely than either.
 */
export function isApplePlatform(source?: PlatformSource): boolean {
    const nav = source ?? (typeof navigator === 'undefined' ? undefined : navigator as PlatformSource);
    if (!nav) return false;
    return APPLE_PLATFORM.test(nav.userAgentData?.platform || nav.platform || nav.userAgent || '');
}

/** Read once: the machine the editor opened on is the machine it closes on. */
export const IS_APPLE_PLATFORM = isApplePlatform();

/**
 * Whether the association toggle is real here.
 *
 * The `.mrp` association is genuinely user-controllable only on Windows, where
 * the running application writes the keys and can remove them. On macOS it is
 * fixed by the bundle declaration, and on Linux by the package — neither has a
 * runtime write path, so showing a toggle that flips a flag the shell ignores
 * would be worse than showing nothing.
 */
const WINDOWS_SOURCE_PLATFORM = /win/i;

export function isWindowsPlatform(source?: PlatformSource): boolean {
    const nav = source ?? (typeof navigator === 'undefined' ? undefined : navigator as PlatformSource);
    if (!nav) return false;
    return (
        WINDOWS_SOURCE_PLATFORM.test(nav.userAgentData?.platform || nav.platform || '') ||
        WINDOWS_SOURCE_PLATFORM.test(nav.userAgent || '')
    );
}

/** Read once, like `IS_APPLE_PLATFORM`. */
export const IS_WINDOWS_PLATFORM = isWindowsPlatform();

/** What the modifier that runs the editor's own commands is called. */
export function commandKeyLabel(apple: boolean = IS_APPLE_PLATFORM): string {
    return apple ? '\u2318' : 'Ctrl';
}

/**
 * A chord as the platform writes it: `Ctrl+Shift+S`, or `\u21e7\u2318S` on a Mac.
 *
 * Apple's order is fixed — control, option, shift, command, then the key — and
 * its modifiers are written without separators.
 */
export function shortcutLabel(
    key: string,
    options: { shift?: boolean } = {},
    apple: boolean = IS_APPLE_PLATFORM,
): string {
    if (apple) return `${options.shift ? '\u21e7' : ''}\u2318${key}`;
    return `Ctrl+${options.shift ? 'Shift+' : ''}${key}`;
}

/**
 * What the key that removes things is called.
 *
 * A Mac keyboard's `delete` is the backspace key, and its symbol is the one
 * printed on that key rather than the forward-delete it is not.
 */
export function deleteKeyLabel(apple: boolean = IS_APPLE_PLATFORM): string {
    return apple ? '\u232b' : 'Del';
}

/** A modifier-click, for the hints that describe pointer gestures. */
export function commandClickLabel(apple: boolean = IS_APPLE_PLATFORM): string {
    return `${commandKeyLabel(apple)} + Click`;
}
