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
import { extractAudioPeaksSync, extractAudioPeaksAsync } from './audioPeakClient';

describe('extractAudioPeaks', () => {
  it('returns empty buffers when channels are empty', () => {
    const res = extractAudioPeaksSync([], 100);
    expect(res.minPeaks.length).toBe(0);
    expect(res.maxPeaks.length).toBe(0);
  });

  it('correctly calculates min and max peaks per bucket for mono audio', () => {
    const samples = new Float32Array([0.1, 0.5, -0.3, -0.8, 0.2, 0.9, -0.1, 0.0]);
    const res = extractAudioPeaksSync([samples], 4);
    expect(res.minPeaks.length).toBe(2);
    expect(res.maxPeaks.length).toBe(2);
    // Bucket 0: [0.1, 0.5, -0.3, -0.8] -> min: -0.8, max: 0.5
    expect(res.minPeaks[0]).toBeCloseTo(-0.8);
    expect(res.maxPeaks[0]).toBeCloseTo(0.5);
    // Bucket 1: [0.2, 0.9, -0.1, 0.0] -> min: -0.1, max: 0.9
    expect(res.minPeaks[1]).toBeCloseTo(-0.1);
    expect(res.maxPeaks[1]).toBeCloseTo(0.9);
  });

  it('combines stereo channels into single peak bounds per bucket', () => {
    const left = new Float32Array([0.2, 0.4]);
    const right = new Float32Array([-0.7, 0.1]);
    const res = extractAudioPeaksSync([left, right], 2);
    expect(res.minPeaks.length).toBe(1);
    expect(res.maxPeaks.length).toBe(1);
    expect(res.minPeaks[0]).toBeCloseTo(-0.7);
    expect(res.maxPeaks[0]).toBeCloseTo(0.4);
  });

  it('async version works identically in fallback environment', async () => {
    const samples = new Float32Array([0.1, -0.5, 0.8, -0.2]);
    const res = await extractAudioPeaksAsync([samples], 2);
    expect(res.minPeaks.length).toBe(2);
    expect(res.maxPeaks.length).toBe(2);
    expect(res.minPeaks[0]).toBeCloseTo(-0.5);
    expect(res.maxPeaks[0]).toBeCloseTo(0.1);
    expect(res.minPeaks[1]).toBeCloseTo(-0.2);
    expect(res.maxPeaks[1]).toBeCloseTo(0.8);
  });
});
