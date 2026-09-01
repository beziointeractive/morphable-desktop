/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cn, formatTime, clamp, lerp, debounce, throttle, getFileName, generateId } from './utils';

describe('cn', () => {
  it('merges class names and resolves tailwind conflicts', () => {
    expect(cn('p-2', 'p-4')).toBe('p-4');
    expect(cn('text-sm', undefined, 'font-bold')).toBe('text-sm font-bold');
  });
});

describe('formatTime', () => {
  it('formats zero as 00:00.00', () => {
    expect(formatTime(0)).toBe('00:00.00');
  });

  it('formats minutes, seconds and centiseconds', () => {
    expect(formatTime(61_230)).toBe('01:01.23');
  });

  it('pads single digits', () => {
    expect(formatTime(9_050)).toBe('00:09.05');
  });
});

describe('clamp', () => {
  it('returns the value when inside the range', () => {
    expect(clamp(5, 0, 10)).toBe(5);
  });

  it('clamps below and above', () => {
    expect(clamp(-1, 0, 10)).toBe(0);
    expect(clamp(11, 0, 10)).toBe(10);
  });
});

describe('lerp', () => {
  it('interpolates linearly', () => {
    expect(lerp(0, 10, 0)).toBe(0);
    expect(lerp(0, 10, 0.5)).toBe(5);
    expect(lerp(0, 10, 1)).toBe(10);
  });
});

describe('debounce', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('only invokes once after the wait elapses', () => {
    vi.useFakeTimers();
    const fn = vi.fn();
    const debounced = debounce(fn, 100);

    debounced();
    debounced();
    debounced();
    expect(fn).not.toHaveBeenCalled();

    vi.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('throttle', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('invokes immediately then suppresses until the limit passes', () => {
    vi.useFakeTimers();
    const fn = vi.fn();
    const throttled = throttle(fn, 100);

    throttled();
    throttled();
    expect(fn).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(100);
    throttled();
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

describe('getFileName', () => {
  it('extracts the file name from posix and windows paths', () => {
    expect(getFileName('/foo/bar/baz.mp4')).toBe('baz.mp4');
    expect(getFileName('C:\\foo\\bar\\baz.mp4')).toBe('baz.mp4');
  });

  it('strips query strings and fragments', () => {
    expect(getFileName('https://x/y/video.webm?token=1#t=2')).toBe('video.webm');
  });

  it('decodes percent-escapes and tolerates malformed ones', () => {
    expect(getFileName('/a/b/My%20File.png')).toBe('My File.png');
    expect(getFileName('/a/b/100%.png')).toBe('100%.png');
  });

  it('returns empty string for empty input', () => {
    expect(getFileName('')).toBe('');
  });
});

describe('generateId', () => {
  it('produces unique, non-empty ids', () => {
    const a = generateId();
    const b = generateId();
    expect(a).toBeTruthy();
    expect(a).not.toBe(b);
  });
});
