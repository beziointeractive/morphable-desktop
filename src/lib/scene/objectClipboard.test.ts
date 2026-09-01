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
  CLIPBOARD_FORMAT,
  CLIPBOARD_VERSION,
  decodeClipboard,
  encodeClipboard,
} from './objectClipboard';
import type { ClipboardItem } from '@/engine/commands/PasteObjectsCommand';

const box = (id: string): ClipboardItem => ({
  sourceId: id,
  type: 'box',
  props: { x: 10, y: 20, width: 100, height: 50, name: 'Box' },
  animations: [
    { from: { x: 0 }, to: { x: 100 }, delay: 0, duration: 1000, easingName: 'linear' },
  ],
});

/** Clipboard text as some other application would leave it. */
const foreign = (text: string) => text;

describe('objectClipboard', () => {
  it('round-trips a selection through clipboard text', () => {
    const items = [box('obj-1'), { ...box('obj-2'), type: 'circle' as const }];
    const decoded = decodeClipboard(encodeClipboard(items));
    expect(decoded).toEqual(items);
  });

  it('keeps the group link a member was copied with', () => {
    const member: ClipboardItem = { ...box('child'), props: { x: 0, y: 0, groupId: 'group-1' } };
    const decoded = decodeClipboard(encodeClipboard([member]));
    expect(decoded?.[0].props.groupId).toBe('group-1');
  });

  it('reports nothing to paste for clipboard text from elsewhere', () => {
    expect(decodeClipboard(foreign('just some copied words'))).toBeNull();
    expect(decodeClipboard(foreign('https://example.com/page'))).toBeNull();
    expect(decodeClipboard(foreign('{"not":"ours"}'))).toBeNull();
    expect(decodeClipboard(foreign('C:\Users\someone\art.png'))).toBeNull();
  });

  it('reports nothing to paste for an empty or absent clipboard', () => {
    expect(decodeClipboard('')).toBeNull();
    expect(decodeClipboard(null)).toBeNull();
    expect(decodeClipboard(undefined)).toBeNull();
  });

  it('refuses a payload written by a newer format version', () => {
    const envelope = JSON.stringify({
      format: CLIPBOARD_FORMAT,
      version: CLIPBOARD_VERSION + 1,
      appVersion: '99.0.0',
      items: [box('obj-1')],
    });
    expect(decodeClipboard(envelope)).toBeNull();
  });

  it('drops entries that could not be pasted and keeps the rest', () => {
    const envelope = JSON.stringify({
      format: CLIPBOARD_FORMAT,
      version: CLIPBOARD_VERSION,
      appVersion: '26.1.0',
      items: [
        { type: 'nonsense', props: {}, animations: [] },
        { type: 'box' },
        box('obj-1'),
      ],
    });
    const decoded = decodeClipboard(envelope);
    expect(decoded).toHaveLength(1);
    expect(decoded?.[0].sourceId).toBe('obj-1');
  });

  it('reports nothing to paste when every entry was unusable', () => {
    const envelope = JSON.stringify({
      format: CLIPBOARD_FORMAT,
      version: CLIPBOARD_VERSION,
      appVersion: '26.1.0',
      items: [{ type: 'nonsense', props: {} }],
    });
    expect(decodeClipboard(envelope)).toBeNull();
  });

  it('substitutes an empty animation list for a malformed one', () => {
    const envelope = JSON.stringify({
      format: CLIPBOARD_FORMAT,
      version: CLIPBOARD_VERSION,
      appVersion: '26.1.0',
      items: [{ type: 'text', props: { x: 0, y: 0, text: 'Hi' }, animations: 'broken' }],
    });
    expect(decodeClipboard(envelope)?.[0].animations).toEqual([]);
  });

  it('drops an animation that could not be replayed', () => {
    const envelope = JSON.stringify({
      format: CLIPBOARD_FORMAT,
      version: CLIPBOARD_VERSION,
      appVersion: '26.1.0',
      items: [{
        type: 'box',
        props: { x: 0, y: 0 },
        animations: [
          { from: { x: 0 }, to: { x: 10 } },
          { from: { x: 0 }, to: { x: 10 }, delay: 0, duration: 500 },
        ],
      }],
    });
    expect(decodeClipboard(envelope)?.[0].animations).toEqual([
      { from: { x: 0 }, to: { x: 10 }, delay: 0, duration: 500 },
    ]);
  });

  it('drops an object that carries no position', () => {
    const envelope = JSON.stringify({
      format: CLIPBOARD_FORMAT,
      version: CLIPBOARD_VERSION,
      appVersion: '26.1.0',
      items: [{ type: 'box', props: { width: 10 }, animations: [] }],
    });
    expect(decodeClipboard(envelope)).toBeNull();
  });
});
