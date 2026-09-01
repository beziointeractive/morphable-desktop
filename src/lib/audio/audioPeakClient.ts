/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type {
  AudioPeaksRequest,
  AudioPeaksResponse,
  AudioPeaksSuccessResponse,
} from '../../workers/audioPeaks.worker';

export interface AudioPeaksResult {
  minPeaks: Float32Array;
  maxPeaks: Float32Array;
}

let peakWorkerInstance: Worker | null = null;
let peakReqId = 0;
const pendingPeakRequests = new Map<
  number,
  { resolve: (res: AudioPeaksResult) => void; reject: (err: Error) => void }
>();

function getPeakWorker(): Worker | null {
  if (typeof window === 'undefined' || typeof Worker === 'undefined') {
    return null;
  }
  if (!peakWorkerInstance) {
    try {
      peakWorkerInstance = new Worker(
        new URL('../../workers/audioPeaks.worker.ts', import.meta.url),
        { type: 'module' }
      );
      peakWorkerInstance.onmessage = (e: MessageEvent<AudioPeaksResponse>) => {
        const handler = pendingPeakRequests.get(e.data.id);
        if (!handler) return;
        pendingPeakRequests.delete(e.data.id);
        if ('error' in e.data) {
          handler.reject(new Error(e.data.error));
        } else {
          const success = e.data as AudioPeaksSuccessResponse;
          handler.resolve({
            minPeaks: success.minPeaks,
            maxPeaks: success.maxPeaks,
          });
        }
      };
      peakWorkerInstance.onerror = (err) => {
        const message = err instanceof ErrorEvent ? err.message : 'Audio peak worker failed';
        for (const { reject } of pendingPeakRequests.values()) {
          reject(new Error(message));
        }
        pendingPeakRequests.clear();
        peakWorkerInstance?.terminate();
        peakWorkerInstance = null;
      };
    } catch {
      return null;
    }
  }
  return peakWorkerInstance;
}

/**
 * Computes min/max audio waveform peaks synchronously on the main thread (fallback).
 */
export function extractAudioPeaksSync(
  channels: Float32Array[],
  samplesPerBucket: number
): AudioPeaksResult {
  const numChannels = channels.length;
  if (numChannels === 0 || samplesPerBucket <= 0) {
    return { minPeaks: new Float32Array(0), maxPeaks: new Float32Array(0) };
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

  return { minPeaks, maxPeaks };
}

/**
 * Computes min/max audio waveform peaks off the UI thread via a Web Worker.
 */
export async function extractAudioPeaksAsync(
  channels: Float32Array[],
  samplesPerBucket: number
): Promise<AudioPeaksResult> {
  const worker = getPeakWorker();
  if (!worker) {
    return extractAudioPeaksSync(channels, samplesPerBucket);
  }

  const id = ++peakReqId;
  const transferables: ArrayBuffer[] = [];
  const clonedChannels: Float32Array[] = [];

  for (const ch of channels) {
    const copy = new Float32Array(ch);
    clonedChannels.push(copy);
    transferables.push(copy.buffer);
  }

  const payload: AudioPeaksRequest = {
    id,
    channels: clonedChannels,
    samplesPerBucket,
  };

  return new Promise<AudioPeaksResult>((resolve, reject) => {
    pendingPeakRequests.set(id, { resolve, reject });
    try {
      worker.postMessage(payload, transferables);
    } catch (err) {
      pendingPeakRequests.delete(id);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}
