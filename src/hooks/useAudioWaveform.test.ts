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
  extractAudioPeaksAsync,
  reduceFinePeaks,
  displayBucketCount,
  encodeFinePeaks,
  decodeFinePeaks,
} from './useAudioWaveform';

describe('extractAudioPeaksAsync', () => {
  it('extracts min and max peaks for a synthetic AudioBuffer', async () => {
    const length = 44100;
    const channelData = new Float32Array(length);

    // Create a simple sine wave alternating between -0.8 and +0.8
    for (let i = 0; i < length; i++) {
      channelData[i] = Math.sin((i / 100) * Math.PI * 2) * 0.8;
    }

    const result = await extractAudioPeaksAsync([channelData], 100);

    expect(result.minPeaks.length).toBe(441);
    expect(result.maxPeaks.length).toBe(441);

    // Peak values should be within [-0.85, 0.85]
    for (let i = 0; i < 100; i++) {
      expect(result.minPeaks[i]).toBeLessThanOrEqual(0.01);
      expect(result.maxPeaks[i]).toBeGreaterThanOrEqual(-0.01);
    }
  });

  it('handles empty or zero-sample count gracefully', async () => {
    const emptyChannel = new Float32Array(0);
    const result = await extractAudioPeaksAsync([emptyChannel], 50);
    expect(result.minPeaks.length).toBe(0);
    expect(result.maxPeaks.length).toBe(0);
  });
});

describe('reduceFinePeaks', () => {
  it('takes the min of minima and the max of maxima across each display bucket', () => {
    // Four fine buckets reduced to two: the first display bucket spans the
    // first two fine pairs, the second spans the last two.
    const fine = {
      minPeaks: new Float32Array([-0.9, -0.5, -0.2, -0.8]),
      maxPeaks: new Float32Array([0.1, 0.7, 0.4, 0.3]),
    };

    const display = reduceFinePeaks(fine, 2);

    expect(display.minPeaks).toEqual(new Float32Array([-0.9, -0.8]));
    expect(display.maxPeaks).toEqual(new Float32Array([0.7, 0.4]));
  });

  it('returns the fine arrays unchanged when the display asks for more buckets than exist', () => {
    const fine = {
      minPeaks: new Float32Array([-0.5, -0.2]),
      maxPeaks: new Float32Array([0.5, 0.2]),
    };

    expect(reduceFinePeaks(fine, 50)).toBe(fine);
  });
});

describe('displayBucketCount', () => {
  it('scales with duration and zoom, in quantized steps', () => {
    // 60s at zoom 1: 60 * 50 = 3000 → capped at 2000.
    expect(displayBucketCount(60_000, 1)).toBe(2000);
    // 10s at zoom 1: 500 exactly.
    expect(displayBucketCount(10_000, 1)).toBe(500);
    // A long file at deep zoom never exceeds the cap.
    expect(displayBucketCount(1_800_000, 5)).toBe(2000);
  });

  it('never drops below the floor, however short the clip', () => {
    expect(displayBucketCount(100, 1)).toBe(50);
  });
});

describe('fine peak cache format', () => {
  it('round-trips a reduction through encode and decode', () => {
    const peaks = {
      minPeaks: new Float32Array([-0.9, -0.5, 0, 0.25, -1]),
      maxPeaks: new Float32Array([0.9, 0.75, 0.1, 0.5, 1]),
    };

    const decoded = decodeFinePeaks(encodeFinePeaks(peaks, 960));

    expect(decoded).not.toBeNull();
    expect(decoded!.minPeaks).toEqual(peaks.minPeaks);
    expect(decoded!.maxPeaks).toEqual(peaks.maxPeaks);
    expect(decoded!.minPeaks.length).toBe(peaks.minPeaks.length);
  });

  it('refuses bytes that are not a peak cache file', () => {
    const encoded = encodeFinePeaks({ minPeaks: new Float32Array([0]), maxPeaks: new Float32Array([0]) }, 960);

    expect(decodeFinePeaks(new Uint8Array(0))).toBeNull();
    expect(decodeFinePeaks(encoded.slice(0, 10))).toBeNull();

    // Wrong magic: another file's bytes must not become peaks.
    const forged = encoded.slice();
    forged[0] = 'X'.charCodeAt(0);
    expect(decodeFinePeaks(forged)).toBeNull();

    // Truncated payload: a header claiming more pairs than follow.
    expect(decodeFinePeaks(encoded.slice(0, encoded.length - 8))).toBeNull();
  });
});
