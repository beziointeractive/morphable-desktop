/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

export interface AudioPeaksRequest {
  id: number;
  channels: Float32Array[];
  samplesPerBucket: number;
}

export interface AudioPeaksSuccessResponse {
  id: number;
  minPeaks: Float32Array;
  maxPeaks: Float32Array;
}

export interface AudioPeaksErrorResponse {
  id: number;
  error: string;
}

export type AudioPeaksResponse = AudioPeaksSuccessResponse | AudioPeaksErrorResponse;

self.onmessage = (e: MessageEvent<AudioPeaksRequest>) => {
  const { id, channels, samplesPerBucket } = e.data;
  try {
    const numChannels = channels.length;
    if (numChannels === 0 || samplesPerBucket <= 0) {
      const emptyMin = new Float32Array(0);
      const emptyMax = new Float32Array(0);
      self.postMessage(
        { id, minPeaks: emptyMin, maxPeaks: emptyMax } as AudioPeaksSuccessResponse,
        { transfer: [emptyMin.buffer, emptyMax.buffer] }
      );
      return;
    }

    const channelLength = channels[0].length;
    const numBuckets = Math.ceil(channelLength / samplesPerBucket);
    const minPeaks = new Float32Array(numBuckets);
    const maxPeaks = new Float32Array(numBuckets);

    for (let b = 0; b < numBuckets; b++) {
      const start = b * samplesPerBucket;
      const end = Math.min(channelLength, start + samplesPerBucket);
      let minVal = 1.0;
      let maxVal = -1.0;

      for (let ch = 0; ch < numChannels; ch++) {
        const data = channels[ch];
        for (let i = start; i < end; i++) {
          const val = data[i];
          if (val < minVal) minVal = val;
          if (val > maxVal) maxVal = val;
        }
      }

      minPeaks[b] = minVal > 1.0 ? 0 : minVal;
      maxPeaks[b] = maxVal < -1.0 ? 0 : maxVal;
    }

    self.postMessage(
      { id, minPeaks, maxPeaks } as AudioPeaksSuccessResponse,
      { transfer: [minPeaks.buffer, maxPeaks.buffer] }
    );
  } catch (error) {
    self.postMessage({
      id,
      error: error instanceof Error ? error.message : String(error),
    } as AudioPeaksErrorResponse);
  }
};
