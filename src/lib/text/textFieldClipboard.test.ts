/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { describe, it, expect } from 'vitest';
import {
    isEditorClipboardPayload,
    replaceSelection,
    selectedText,
} from './textFieldClipboard';
import { encodeClipboard } from '../scene/objectClipboard';
import { encodeAnimationClipboard } from '../animation/animationClipboard';

const field = (value: string, start: number, end = start) => ({ value, start, end });

describe('selectedText', () => {
    it('takes what is selected and nothing else', () => {
        expect(selectedText(field('Logo Title', 5, 10))).toBe('Title');
    });

    it('takes nothing when the caret is a point', () => {
        // Copy leaves the clipboard alone in this case; swallowing the key would
        // look like it worked while the clipboard still held something else.
        expect(selectedText(field('Logo', 2))).toBe('');
    });

    it('reads a selection made backwards', () => {
        // Dragging right to left reports a start past its end, and slicing with
        // them in that order silently returns the empty string.
        expect(selectedText(field('Logo Title', 10, 5))).toBe('Title');
    });
});

describe('replaceSelection', () => {
    it('types over the selection and leaves the caret after it', () => {
        expect(replaceSelection(field('Logo Title', 5, 10), 'Name'))
            .toEqual({ value: 'Logo Name', caret: 9 });
    });

    it('inserts at a caret that has no selection', () => {
        expect(replaceSelection(field('Logo', 4), ' Title'))
            .toEqual({ value: 'Logo Title', caret: 10 });
    });

    it('deletes the selection when there is nothing to insert', () => {
        // How cut removes what it took, so it does not need a second path.
        expect(replaceSelection(field('Logo Title', 4, 10), ''))
            .toEqual({ value: 'Logo', caret: 4 });
    });

    it('handles a selection made backwards', () => {
        expect(replaceSelection(field('Logo Title', 10, 5), 'Name'))
            .toEqual({ value: 'Logo Name', caret: 9 });
    });
});

describe('isEditorClipboardPayload', () => {
    it('recognises a copy of objects or animations', () => {
        // Those travel as JSON, so pasting one into a name field would drop a
        // wall of braces into it — the user copied a thing, not text.
        expect(isEditorClipboardPayload(encodeClipboard([{
            type: 'box', props: { x: 0, y: 0 }, animations: [],
        }]))).toBe(true);
        expect(isEditorClipboardPayload(encodeAnimationClipboard([{
            from: {}, to: {}, delay: 0, duration: 500,
        }]))).toBe(true);
    });

    it('lets ordinary text through, including text that merely looks like JSON', () => {
        expect(isEditorClipboardPayload('Hello World')).toBe(false);
        expect(isEditorClipboardPayload('{"width": 240}')).toBe(false);
        expect(isEditorClipboardPayload('')).toBe(false);
        expect(isEditorClipboardPayload(null)).toBe(false);
    });
});
