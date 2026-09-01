/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { CodecFamily } from '../lib/export/exportEncoding';

const MP4_CODEC: Record<CodecFamily, 'avc' | 'vp9'> = { avc: 'avc', vp9: 'vp9' };
const WEBM_CODEC: Record<CodecFamily, string> = { avc: 'V_MPEG4/ISO/AVC', vp9: 'V_VP9' };

interface MuxerInstance {
  addVideoChunk(chunk: any, metadata?: any): void;
  finalize(): void;
  target: { buffer: ArrayBuffer };
}

let muxer: MuxerInstance | null = null;

self.onmessage = async (e: MessageEvent) => {
  const { type, payload } = e.data;

  try {
    switch (type) {
      case 'init': {
        const { container, codecFamily, width, height, frameRate } = payload;
        if (container === 'webm') {
          const { Muxer, ArrayBufferTarget } = await import('webm-muxer');
          muxer = new Muxer({
            target: new ArrayBufferTarget(),
            video: {
              codec: WEBM_CODEC[codecFamily as CodecFamily],
              width,
              height,
              frameRate,
            },
          });
        } else {
          const { Muxer, ArrayBufferTarget } = await import('mp4-muxer');
          muxer = new Muxer({
            target: new ArrayBufferTarget(),
            video: {
              codec: MP4_CODEC[codecFamily as CodecFamily],
              width,
              height,
              frameRate,
            },
            fastStart: 'in-memory',
          });
        }
        self.postMessage({ type: 'init-ready' });
        break;
      }

      case 'addChunk': {
        if (!muxer) throw new Error('Muxer worker is not initialized');
        const { chunkType, timestamp, duration, data, metadata } = payload;
        const chunk = new EncodedVideoChunk({
          type: chunkType,
          timestamp,
          duration,
          data,
        });
        muxer.addVideoChunk(chunk, metadata);
        break;
      }

      case 'finalize': {
        if (!muxer) throw new Error('Muxer worker is not initialized');
        muxer.finalize();
        const buffer = muxer.target.buffer;
        self.postMessage({ type: 'finalized', buffer }, { transfer: [buffer] });
        muxer = null;
        break;
      }
    }
  } catch (error) {
    self.postMessage({
      type: 'error',
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
