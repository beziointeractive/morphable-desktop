/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { EncodeWavWorkerRequest, EncodeWavWorkerResponse } from '../../workers/audioEncoder.worker';

let workerInstance: Worker | null = null;
let reqId = 0;
const pendingRequests = new Map<
  number,
  { resolve: (buf: ArrayBuffer) => void; reject: (err: Error) => void }
>();

function getWorker(): Worker | null {
  if (typeof window === 'undefined' || typeof Worker === 'undefined') {
    return null;
  }
  if (!workerInstance) {
    try {
      workerInstance = new Worker(
        new URL('../../workers/audioEncoder.worker.ts', import.meta.url),
        { type: 'module' }
      );
      workerInstance.onmessage = (e: MessageEvent<EncodeWavWorkerResponse>) => {
        const handler = pendingRequests.get(e.data.id);
        if (!handler) return;
        pendingRequests.delete(e.data.id);
        if ('error' in e.data) {
          handler.reject(new Error(e.data.error));
        } else {
          handler.resolve(e.data.bytes);
        }
      };
      workerInstance.onerror = (err) => {
        const message = err instanceof ErrorEvent ? err.message : 'Audio worker failed';
        for (const { reject } of pendingRequests.values()) {
          reject(new Error(message));
        }
        pendingRequests.clear();
        workerInstance?.terminate();
        workerInstance = null;
      };
    } catch {
      return null;
    }
  }
  return workerInstance;
}

/**
 * Encodes audio buffer channels to WAV bytes inside a background Web Worker.
 * Returns null if worker environment is unavailable (e.g. Node tests).
 */
export async function encodeWavInWorker(
  sampleRate: number,
  length: number,
  channelBuffers: Float32Array[]
): Promise<ArrayBuffer | null> {
  const worker = getWorker();
  if (!worker) return null;

  const id = ++reqId;
  const transferables: ArrayBuffer[] = [];
  const channels: Float32Array[] = [];

  for (const ch of channelBuffers) {
    // Clone Float32Array buffer so it can be transferred without altering caller
    const copy = new Float32Array(ch);
    channels.push(copy);
    transferables.push(copy.buffer);
  }

  const payload: EncodeWavWorkerRequest = {
    id,
    sampleRate,
    length,
    channels,
  };

  return new Promise<ArrayBuffer>((resolve, reject) => {
    pendingRequests.set(id, { resolve, reject });
    try {
      worker.postMessage(payload, transferables);
    } catch (err) {
      pendingRequests.delete(id);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}
