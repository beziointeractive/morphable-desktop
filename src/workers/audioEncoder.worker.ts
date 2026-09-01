/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { encodeWavBytes, type PcmSource } from '../lib/audio/wavEncoding';

export interface EncodeWavWorkerRequest {
  id: number;
  sampleRate: number;
  length: number;
  channels: Float32Array[];
}

export interface EncodeWavWorkerSuccessResponse {
  id: number;
  bytes: ArrayBuffer;
}

export interface EncodeWavWorkerErrorResponse {
  id: number;
  error: string;
}

export type EncodeWavWorkerResponse = EncodeWavWorkerSuccessResponse | EncodeWavWorkerErrorResponse;

self.onmessage = (e: MessageEvent<EncodeWavWorkerRequest>) => {
  const { id, sampleRate, length, channels } = e.data;
  try {
    const source: PcmSource = {
      sampleRate,
      length,
      numberOfChannels: channels.length,
      channelData: (index: number) => channels[index],
    };

    const bytes = encodeWavBytes(source);
    self.postMessage({ id, bytes } as EncodeWavWorkerSuccessResponse, {
      transfer: [bytes],
    });
  } catch (error) {
    self.postMessage({
      id,
      error: error instanceof Error ? error.message : String(error),
    } as EncodeWavWorkerErrorResponse);
  }
};
