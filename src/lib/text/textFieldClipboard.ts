/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { decodeAnimationClipboard } from '../animation/animationClipboard';
import { decodeClipboard } from '../scene/objectClipboard';
import { readSystemText, writeSystemText } from '../platform/systemClipboard';

/**
 * Copy, cut and paste inside the editor's own text fields.
 *
 * Handled here rather than left to the webview because the editor's clipboard
 * goes through the host: an object copy is written by a Tauri command, and a
 * field that relied on the webview's own copy would be reading and writing a
 * different clipboard than the rest of the application.
 *
 * What a field puts there is plain text with no envelope of its own. A name or a
 * hex colour is not a document, and wrapping it would make it unpasteable
 * anywhere but back into this editor.
 */

/** A text field's contents and what is selected in it. */
export interface FieldSelection {
    value: string;
    start: number;
    end: number;
}

/** The part of a field the user has selected, which is all a copy takes. */
export function selectedText({ value, start, end }: FieldSelection): string {
    return value.slice(Math.min(start, end), Math.max(start, end));
}

/**
 * A field's contents after typing `insert` over the selection, and where the
 * caret lands.
 *
 * An empty insert is a deletion, which is how cut removes what it took.
 */
export function replaceSelection(
    { value, start, end }: FieldSelection,
    insert: string,
): { value: string; caret: number } {
    const from = Math.min(start, end);
    const to = Math.max(start, end);
    return {
        value: value.slice(0, from) + insert + value.slice(to),
        caret: from + insert.length,
    };
}

/**
 * Whether the clipboard is holding a copy of the editor's own objects or
 * animations.
 *
 * Those travel as JSON, so pasting one into a name field would drop a wall of
 * braces into it. The user pressed the key meaning "the thing I copied", and
 * the thing they copied was not text.
 */
export function isEditorClipboardPayload(text: string | null | undefined): boolean {
    return decodeClipboard(text) !== null || decodeAnimationClipboard(text) !== null;
}

/** A text field the caret is in, or null for anything else. */
type TextField = HTMLInputElement | HTMLTextAreaElement;

function asTextField(target: EventTarget | null): TextField | null {
    if (!target || typeof target !== 'object') return null;
    const element = target as Partial<TextField> & { tagName?: string };
    const tag = element.tagName?.toUpperCase();
    if (tag !== 'INPUT' && tag !== 'TEXTAREA') return null;
    return typeof element.selectionStart === 'number' ? (element as TextField) : null;
}

function readSelection(field: TextField): FieldSelection {
    return {
        value: field.value,
        start: field.selectionStart ?? 0,
        end: field.selectionEnd ?? 0,
    };
}

/**
 * Types `insert` over the field's selection.
 *
 * Through `insertText` rather than by assigning `value`, because these fields
 * are React-controlled: a direct assignment is invisible to React, which
 * rewrites it from state on the next render, and it leaves nothing on the
 * field's own undo stack either.
 */
function typeIntoField(field: TextField, insert: string): void {
    if (document.execCommand('insertText', false, insert)) return;

    // Older engines refuse the command. Setting through the prototype's setter
    // is what makes React see the change, since it reads the value back from the
    // node in its own input handler.
    const next = replaceSelection(readSelection(field), insert);
    const prototype = field instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(field, next.value);
    field.setSelectionRange(next.caret, next.caret);
    field.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * Handles a clipboard shortcut aimed at a text field.
 *
 * Resolves true when it took the key, so the caller stops. Anything it does not
 * recognise is left alone rather than swallowed — the field still needs its
 * other keys.
 */
export async function handleTextFieldClipboard(e: KeyboardEvent): Promise<boolean> {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return false;

    const field = asTextField(e.target);
    if (!field) return false;

    const key = e.key.toLowerCase();
    if (key !== 'c' && key !== 'x' && key !== 'v') return false;

    if (key === 'v') {
        if (field.readOnly || field.disabled) return false;
        // Claimed before the read, because preventDefault has to happen while
        // the event is still being dispatched. The cost is that a clipboard the
        // host cannot read — a plain browser session without permission, not the
        // packaged app — pastes nothing rather than falling back to the webview.
        e.preventDefault();
        const { readable, text } = await readSystemText();
        if (!readable) {
            console.warn('[Clipboard] Paste into a field found no readable clipboard');
            return true;
        }
        if (!text || isEditorClipboardPayload(text)) return true;
        typeIntoField(field, text);
        return true;
    }

    const selection = selectedText(readSelection(field));
    // Nothing selected is nothing to copy, and swallowing the key would leave
    // the clipboard holding whatever it had while looking like it had worked.
    if (selection.length === 0) return false;

    e.preventDefault();
    await writeSystemText(selection);
    if (key === 'x' && !field.readOnly) typeIntoField(field, '');
    return true;
}
