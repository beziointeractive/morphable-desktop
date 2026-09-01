/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

/** The part of a keyboard event a binding is decided from. */
export interface KeyStroke {
    readonly key: string;
    readonly code: string;
}

/** A letter a shortcut can be bound to, lower case. */
export type ShortcutLetter =
    'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g' | 'h' | 'i' | 'j' | 'k' | 'l' | 'm'
    | 'n' | 'o' | 'p' | 'q' | 'r' | 's' | 't' | 'u' | 'v' | 'w' | 'x' | 'y' | 'z';

/** Whether a `key` value is a single unaccented Latin letter. */
function isLatinLetter(key: string): boolean {
    return key.length === 1 && key >= 'a' && key <= 'z';
}

/**
 * Whether a keystroke is the shortcut bound to `letter`.
 *
 * Reading `key` and `code` as alternatives — `e.key === 'z' || e.code === 'KeyZ'`
 * — binds a shortcut to two different physical keys on any layout that moves the
 * letter, and the two bindings collide:
 *
 *   - **AZERTY.** The key printed W sits where QWERTY's Z is, so it reports
 *     `key: 'w', code: 'KeyZ'`. Undo therefore fired on Ctrl+W, the chord every
 *     other application on the machine uses to close the window.
 *   - **QWERTZ, and this one lost work.** The key printed Z sits where QWERTY's
 *     Y is: `key: 'z', code: 'KeyY'`. `key` matched Undo, `code` matched Redo,
 *     and because the handler tested every chord in sequence both ran. Ctrl+Z on
 *     a German keyboard undid an edit and immediately redid it — so Undo did
 *     nothing at all, silently, and there was no chord that would undo anything.
 *
 * The rule that avoids both: a layout that produces Latin letters is telling the
 * truth about which letter was typed, so `key` decides and `code` is not
 * consulted. `code` is the fallback only where `key` carries no Latin letter to
 * compare — a Cyrillic or Greek layout, where Ctrl+Z would otherwise be
 * unreachable — and there it cannot collide, because no Latin binding matched.
 *
 * Keys whose identity is positional rather than lexical (Space, Delete, F2, the
 * arrows) are matched on `key` directly and do not come through here; `key` is
 * layout-independent for those already.
 */
export function matchesLetter(stroke: KeyStroke, letter: ShortcutLetter): boolean {
    const typed = stroke.key.toLowerCase();
    if (isLatinLetter(typed)) return typed === letter;

    return stroke.code === `Key${letter.toUpperCase()}`;
}

/**
 * Whether a keystroke is one of the bracket keys, in the same spirit.
 *
 * The glyph decides where a layout produces one; the physical key is the
 * fallback for layouts that put the brackets behind a modifier and so report
 * whatever that combination printed.
 */
export function matchesBracket(stroke: KeyStroke, bracket: '[' | ']'): boolean {
    if (stroke.key === '[' || stroke.key === ']') return stroke.key === bracket;

    return stroke.code === (bracket === '[' ? 'BracketLeft' : 'BracketRight');
}
