/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { CodecFamily, ExportPipeline } from '@/lib/export/exportEncoding';

/**
 * The part of a muxer the export loop uses.
 *
 * `mp4-muxer` and `webm-muxer` are separate packages with no shared type, but
 * the three members below have identical shapes in both, so the loop can be
 * written once against this rather than branching on the container per frame.
 */
export interface ExportMuxer {
    addVideoChunk(chunk: EncodedVideoChunk, metadata?: EncodedVideoChunkMetadata): void;
    finalize(): void | Promise<void>;
    readonly target: { buffer: ArrayBuffer };
}

export interface ExportMuxerVideoConfig {
    width: number;
    height: number;
    frameRate: number;
}

/**
 * What each muxer calls the codec the pipeline chose.
 */
const MP4_CODEC: Record<CodecFamily, 'avc' | 'vp9'> = { avc: 'avc', vp9: 'vp9' };
const WEBM_CODEC: Record<CodecFamily, string> = { avc: 'V_MPEG4/ISO/AVC', vp9: 'V_VP9' };

class WorkerExportMuxer implements ExportMuxer {
    private worker: Worker;
    private targetBuffer: ArrayBuffer = new ArrayBuffer(0);
    private finalizePromise: Promise<void>;
    private finalizeResolve!: () => void;
    private finalizeReject!: (err: Error) => void;
    private error: Error | null = null;

    constructor(worker: Worker) {
        this.worker = worker;
        this.finalizePromise = new Promise((resolve, reject) => {
            this.finalizeResolve = resolve;
            this.finalizeReject = reject;
        });

        this.worker.onmessage = (e: MessageEvent) => {
            const { type, buffer, error } = e.data;
            if (type === 'finalized') {
                this.targetBuffer = buffer;
                this.finalizeResolve();
                this.worker.terminate();
            } else if (type === 'error') {
                this.error = new Error(error);
                this.finalizeReject(this.error);
                this.worker.terminate();
            }
        };

        this.worker.onerror = (err) => {
            this.error = new Error(err.message || 'Muxer worker error');
            this.finalizeReject(this.error);
            this.worker.terminate();
        };
    }

    addVideoChunk(chunk: EncodedVideoChunk, metadata?: EncodedVideoChunkMetadata): void {
        if (this.error) throw this.error;
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        this.worker.postMessage({
            type: 'addChunk',
            payload: {
                chunkType: chunk.type,
                timestamp: chunk.timestamp,
                duration: chunk.duration,
                data,
                metadata,
            },
        }, { transfer: [data.buffer] });
    }

    async finalize(): Promise<void> {
        this.worker.postMessage({ type: 'finalize' });
        await this.finalizePromise;
    }

    get target(): { buffer: ArrayBuffer } {
        return { buffer: this.targetBuffer };
    }
}

/**
 * Opens the muxer for a container, utilizing a dedicated Web Worker when
 * available, and falling back to main-thread dynamic import in test environments.
 */
export async function createExportMuxer(
    pipeline: Pick<ExportPipeline, 'container' | 'codecFamily'>,
    video: ExportMuxerVideoConfig,
): Promise<ExportMuxer> {
    if (typeof window !== 'undefined' && typeof Worker !== 'undefined') {
        try {
            const worker = new Worker(
                new URL('../../workers/containerMuxer.worker.ts', import.meta.url),
                { type: 'module' }
            );

            await new Promise<void>((resolve, reject) => {
                const onMsg = (e: MessageEvent) => {
                    if (e.data.type === 'init-ready') {
                        worker.removeEventListener('message', onMsg);
                        resolve();
                    } else if (e.data.type === 'error') {
                        worker.removeEventListener('message', onMsg);
                        reject(new Error(e.data.error));
                    }
                };
                worker.addEventListener('message', onMsg);
                worker.postMessage({
                    type: 'init',
                    payload: {
                        container: pipeline.container,
                        codecFamily: pipeline.codecFamily,
                        ...video,
                    },
                });
            });

            return new WorkerExportMuxer(worker);
        } catch (err) {
            console.warn('[ExportMuxer] Worker creation failed, falling back to direct muxer', err);
        }
    }

    if (pipeline.container === 'webm') {
        const { Muxer, ArrayBufferTarget } = await import('webm-muxer');
        return new Muxer({
            target: new ArrayBufferTarget(),
            video: { codec: WEBM_CODEC[pipeline.codecFamily], ...video },
        });
    }

    const { Muxer, ArrayBufferTarget } = await import('mp4-muxer');
    return new Muxer({
        target: new ArrayBufferTarget(),
        video: { codec: MP4_CODEC[pipeline.codecFamily], ...video },
        fastStart: 'in-memory',
    });
}
