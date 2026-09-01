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
  commandClickLabel,
  commandKeyLabel,
  deleteKeyLabel,
  isApplePlatform,
  shortcutLabel,
} from './shortcuts';

describe('isApplePlatform', () => {
  it('recognises a Mac however the platform is reported', () => {
    expect(isApplePlatform({ userAgentData: { platform: 'macOS' } })).toBe(true);
    expect(isApplePlatform({ platform: 'MacIntel' })).toBe(true);
    expect(isApplePlatform({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' })).toBe(true);
    expect(isApplePlatform({ platform: 'iPhone' })).toBe(true);
  });

  it('does not mistake anything else for one', () => {
    expect(isApplePlatform({ platform: 'Win32' })).toBe(false);
    expect(isApplePlatform({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' })).toBe(false);
    expect(isApplePlatform({ platform: 'Linux x86_64' })).toBe(false);
  });

  it('prefers the modern field over the deprecated one', () => {
    // `platform` is frozen to a lie by some engines, so the structured answer
    // wins wherever the engine offers one.
    expect(isApplePlatform({ userAgentData: { platform: 'Windows' }, platform: 'MacIntel' })).toBe(false);
  });

  it('assumes not, given nothing to go on', () => {
    expect(isApplePlatform({})).toBe(false);
  });
});

describe('shortcutLabel', () => {
  it('names the key each platform actually asks for', () => {
    expect(shortcutLabel('C', {}, false)).toBe('Ctrl+C');
    expect(shortcutLabel('C', {}, true)).toBe('\u2318C');
  });

  it('writes a Mac chord in the order a Mac writes it, without separators', () => {
    expect(shortcutLabel('S', { shift: true }, false)).toBe('Ctrl+Shift+S');
    expect(shortcutLabel('S', { shift: true }, true)).toBe('\u21e7\u2318S');
  });

  it('labels the restacking chords the way every editor spells them', () => {
    // A menu that names a key it does not have is worse than one naming none,
    // and these four are the only chords built out of punctuation.
    expect(shortcutLabel(']', {}, false)).toBe('Ctrl+]');
    expect(shortcutLabel('[', { shift: true }, false)).toBe('Ctrl+Shift+[');
    expect(shortcutLabel(']', {}, true)).toBe('\u2318]');
    expect(shortcutLabel('[', { shift: true }, true)).toBe('\u21e7\u2318[');
  });
});

describe('the remaining labels', () => {
  it('names the modifier', () => {
    expect(commandKeyLabel(false)).toBe('Ctrl');
    expect(commandKeyLabel(true)).toBe('\u2318');
  });

  it('names the key that removes things', () => {
    // A Mac keyboard's `delete` is the backspace key, so it gets that symbol
    // rather than the forward-delete it is not.
    expect(deleteKeyLabel(false)).toBe('Del');
    expect(deleteKeyLabel(true)).toBe('\u232b');
  });

  it('names a modifier-click for the pointer hints', () => {
    expect(commandClickLabel(false)).toBe('Ctrl + Click');
    expect(commandClickLabel(true)).toBe('\u2318 + Click');
  });
});
