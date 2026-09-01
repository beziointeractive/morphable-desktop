/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

/**
 * Encoder and frame-range decisions for the video export, kept apart from the
 * export loop so each rule can be checked without a WebCodecs implementation.
 *
 * Everything here exists because the encoder rejects — or worse, silently
 * mangles — inputs the editor is perfectly happy to produce: odd pixel
 * dimensions, a 4K frame declared at a 1080p level, a zero-length range.
 */
import type { ExportFormat } from '@/engine/Types';
import { fileNameOf } from '@/lib/media/assetPaths';

/**
 * Widest frame either dimension may reach. Browsers refuse to allocate beyond
 * roughly this and hand back a blank canvas rather than an error, so an export
 * that crossed it would write a video of empty frames.
 */
export const MAX_CANVAS_DIMENSION = 16384;

/** Smallest frame H.264 will accept once rounded to even numbers. */
export const MIN_EXPORT_DIMENSION = 16;

export interface FrameSize {
    width: number;
    height: number;
}

/**
 * Rounds a frame size to even numbers, which 4:2:0 chroma subsampling requires.
 *
 * Rounding down keeps the frame inside whatever the caller sized its canvas to;
 * a dimension of 1 would round to 0, so the floor is applied afterwards.
 */
export function toEncodableSize(width: number, height: number): FrameSize {
    const even = (v: number) => {
        const rounded = Math.floor(Number.isFinite(v) ? v : 0);
        return Math.max(MIN_EXPORT_DIMENSION, rounded - (rounded % 2));
    };
    return { width: even(width), height: even(height) };
}

/** True when a frame of this size can actually be rasterised. */
export function isRasterisable(width: number, height: number): boolean {
    return width > 0 && height > 0
        && width <= MAX_CANVAS_DIMENSION
        && height <= MAX_CANVAS_DIMENSION;
}

/**
 * AVC levels in ascending capability order, as the spec's macroblock limits.
 *
 * `idc` is the byte that ends the codec string. A frame that exceeds the level
 * it claims is the classic cause of an encoder that configures cleanly and then
 * emits garbage, so the level is derived rather than hard-coded.
 */
interface AvcLevel {
    idc: string;
    maxFrameMbs: number;
    maxMbsPerSecond: number;
    /**
     * Bits per second the level admits, as High profile — the spec's MaxBR
     * scaled by the 1.25 factor High profile is given. A stream that exceeds
     * its declared level's bitrate is out of spec even when the frame fits,
     * which the intermediate encode below can easily do.
     */
    maxBitrate: number;
}

const AVC_LEVELS: AvcLevel[] = [
    { idc: '1f', maxFrameMbs: 3600, maxMbsPerSecond: 108000, maxBitrate: 17_500_000 },     // 3.1
    { idc: '20', maxFrameMbs: 5120, maxMbsPerSecond: 216000, maxBitrate: 25_000_000 },     // 3.2
    { idc: '28', maxFrameMbs: 8192, maxMbsPerSecond: 245760, maxBitrate: 25_000_000 },     // 4.0
    { idc: '2a', maxFrameMbs: 8704, maxMbsPerSecond: 522240, maxBitrate: 62_500_000 },     // 4.2
    { idc: '32', maxFrameMbs: 22080, maxMbsPerSecond: 589824, maxBitrate: 168_750_000 },   // 5.0
    { idc: '33', maxFrameMbs: 36864, maxMbsPerSecond: 983040, maxBitrate: 300_000_000 },   // 5.1
    { idc: '34', maxFrameMbs: 36864, maxMbsPerSecond: 2073600, maxBitrate: 300_000_000 },  // 5.2
    { idc: '3c', maxFrameMbs: 139264, maxMbsPerSecond: 4177920, maxBitrate: 300_000_000 }, // 6.0
    { idc: '3e', maxFrameMbs: 139264, maxMbsPerSecond: 16711680, maxBitrate: 1_000_000_000 },// 6.2
];

/**
 * Codec strings to try for this frame, from the tightest level that fits
 * upwards. Later entries are fallbacks for encoders that reject a level they
 * do not implement even though the frame would fit inside it.
 */
export function avcCodecCandidates(
    width: number,
    height: number,
    fps: number,
    bitrate = 0,
): string[] {
    const frameMbs = Math.ceil(width / 16) * Math.ceil(height / 16);
    const mbsPerSecond = frameMbs * Math.max(1, fps);

    const fitting = AVC_LEVELS.filter(
        l => frameMbs <= l.maxFrameMbs
            && mbsPerSecond <= l.maxMbsPerSecond
            && bitrate <= l.maxBitrate,
    );
    // Nothing fits: offer the largest level anyway so the encoder — not this
    // table — gets the final say on an unusual frame.
    const usable = fitting.length > 0 ? fitting : [AVC_LEVELS[AVC_LEVELS.length - 1]];

    return usable.map(l => `avc1.6400${l.idc}`);
}

/**
 * VP9 levels in ascending capability order, from the spec's Annex A limits.
 *
 * Same purpose as the AVC table: the level is part of the codec string, and an
 * encoder handed a frame larger than the level it declares either refuses the
 * configuration or produces a stream players reject.
 */
const VP9_LEVELS: { level: string; maxLumaSamples: number; maxLumaSampleRate: number }[] = [
    { level: '30', maxLumaSamples: 552960, maxLumaSampleRate: 20736000 },        // 3.0
    { level: '31', maxLumaSamples: 983040, maxLumaSampleRate: 36864000 },        // 3.1
    { level: '40', maxLumaSamples: 2228224, maxLumaSampleRate: 83558400 },       // 4.0
    { level: '41', maxLumaSamples: 2228224, maxLumaSampleRate: 160432128 },      // 4.1
    { level: '50', maxLumaSamples: 8912896, maxLumaSampleRate: 311951360 },      // 5.0
    { level: '51', maxLumaSamples: 8912896, maxLumaSampleRate: 588251136 },      // 5.1
    { level: '52', maxLumaSamples: 8912896, maxLumaSampleRate: 1176502272 },     // 5.2
    { level: '60', maxLumaSamples: 35651584, maxLumaSampleRate: 1176502272 },    // 6.0
    { level: '61', maxLumaSamples: 35651584, maxLumaSampleRate: 2353004544 },    // 6.1
];

/**
 * Codec strings to try for a VP9 frame of this size.
 *
 * The form is `vp09.<profile>.<level>.<bit depth>`: profile 0 and 8-bit, which
 * is the 4:2:0 combination every WebM player supports.
 */
export function vp9CodecCandidates(width: number, height: number, fps: number): string[] {
    const lumaSamples = width * height;
    const sampleRate = lumaSamples * Math.max(1, fps);

    const fitting = VP9_LEVELS.filter(
        l => lumaSamples <= l.maxLumaSamples && sampleRate <= l.maxLumaSampleRate,
    );
    const usable = fitting.length > 0 ? fitting : [VP9_LEVELS[VP9_LEVELS.length - 1]];

    return usable.map(l => `vp09.00.${l.level}.08`);
}

/** Lowest bitrate worth writing; below this H.264 produces unusable frames. */
const MIN_BITRATE = 500_000;
/** Ceiling that keeps a long 4K export from filling the user's disk. */
export const MAX_DELIVERY_BITRATE = 200_000_000;

/**
 * Bits per second for this frame size, scaled by the quality slider.
 *
 * Budgeting per pixel rather than per quality-point alone is what keeps a 4K
 * export from being starved at the same setting that looks clean at 1080p.
 * The constants are chosen so 1080p30 at quality 80 lands near 12 Mbps, which
 * is what the fixed formula this replaces produced.
 */
export function computeBitrate(width: number, height: number, fps: number, quality: number): number {
    const q = Math.min(100, Math.max(0, Number.isFinite(quality) ? quality : 80));
    return clampBitrate(width, height, fps, 0.05 + (q / 100) * 0.18, MAX_DELIVERY_BITRATE);
}

function clampBitrate(
    width: number,
    height: number,
    fps: number,
    bitsPerPixel: number,
    ceiling: number,
): number {
    const raw = width * height * Math.max(1, fps) * bitsPerPixel;
    return Math.round(Math.min(ceiling, Math.max(MIN_BITRATE, raw)));
}

export interface ExportRange {
    startTimeSec: number;
    endTimeSec: number;
    totalFrames: number;
}

/**
 * Resolves the frame range to render, rejecting the empty and inverted ranges
 * that would otherwise finalise a container holding no frames — a file that
 * saves without error and then refuses to open.
 */
export function resolveExportRange(
    startFrame: number | undefined,
    endFrame: number | undefined,
    fps: number,
    fallbackDurationMs: number
): ExportRange {
    if (!Number.isFinite(fps) || fps <= 0) {
        throw new Error(`Export frame rate must be a positive number (got ${fps}).`);
    }

    const startTimeSec = Math.max(0, (startFrame ?? 0) / fps);
    // Absent, not falsy. An end frame of zero is a range the user has asked to
    // be rejected as empty; reading it as "no end frame given" silently
    // rendered the whole project instead. `startFrame` shares the idiom and
    // reads as safe there only because zero is its correct meaning.
    const endTimeSec = endFrame !== undefined && Number.isFinite(endFrame)
        ? endFrame / fps
        : fallbackDurationMs / 1000;

    // Both operands, not one. The end was checked for finiteness and the start
    // was not, and `NaN <= NaN` is false — so a non-finite start walked past
    // the guard, `Math.ceil(NaN)` became the frame count, the render loop's
    // `i < NaN` never ran once, and `finalize()` wrote the container holding no
    // frames that this function exists to refuse.
    if (!Number.isFinite(startTimeSec) || !Number.isFinite(endTimeSec) || endTimeSec <= startTimeSec) {
        throw new Error(
            'Export range is empty: the end frame must come after the start frame. ' +
            `Got ${startTimeSec.toFixed(3)}s to ${endTimeSec.toFixed(3)}s.`
        );
    }

    const totalFrames = Math.max(1, Math.ceil((endTimeSec - startTimeSec) * fps));
    return { startTimeSec, endTimeSec, totalFrames };
}

/** Which encoder the container needs; see {@link resolveExportPipeline}. */
export type CodecFamily = 'avc' | 'vp9';

export interface EncoderConfigRequest {
    width: number;
    height: number;
    fps: number;
    quality?: number;
    /** Defaults to AVC, which is what the MP4 and MOV containers take. */
    codecFamily?: CodecFamily;
}

/**
 * Picks a `VideoEncoderConfig` the platform actually accepts.
 *
 * `isConfigSupported` is the only reliable way to know: hardware encoders vary
 * in which levels they implement, and `configure()` with an unsupported one
 * throws asynchronously into the error callback, mid-export.
 */
export async function resolveEncoderConfig(
    request: EncoderConfigRequest,
    isConfigSupported?: (config: VideoEncoderConfig) => Promise<{ supported?: boolean }>
): Promise<VideoEncoderConfig> {
    const { width, height } = toEncodableSize(request.width, request.height);

    if (!isRasterisable(width, height)) {
        throw new Error(
            `Export resolution ${width}x${height} is beyond what this system can render ` +
            `(maximum ${MAX_CANVAS_DIMENSION} pixels per side).`
        );
    }

    const family = request.codecFamily ?? 'avc';
    const bitrate = computeBitrate(width, height, request.fps, request.quality ?? 80);
    // The level is picked after the bitrate, because the bitrate is one of the
    // things a level constrains.
    const codecs = family === 'vp9'
        ? vp9CodecCandidates(width, height, request.fps)
        : avcCodecCandidates(width, height, request.fps, bitrate);
    const candidates = codecs.map(codec => ({
        codec,
        width,
        height,
        bitrate,
        framerate: request.fps,
        hardwareAcceleration: 'no-preference' as const,
    }));

    if (!isConfigSupported) return candidates[0];

    for (const config of candidates) {
        try {
            const support = await isConfigSupported(config);
            if (support?.supported) return config;
        } catch {
            // A probe that throws tells us nothing about the next candidate.
        }
    }

    throw new Error(
        `No ${family === 'vp9' ? 'VP9' : 'H.264'} encoder on this system supports ` +
        `${width}x${height} at ${request.fps}fps. Try a smaller resolution or frame rate.`
    );
}

/**
 * Raised to unwind the render loop when the user cancels.
 *
 * A dedicated type rather than a flag checked after the fact: the loop is
 * several `await`s deep by the time a cancellation arrives, and throwing is
 * what lets the existing cleanup — closing the encoder, releasing the frame
 * buffer, restoring the stage — run on the way out without the success path
 * having to know anything about it.
 */
export class ExportCancelled extends Error {
    constructor() {
        super('Export cancelled');
        this.name = 'ExportCancelled';
    }
}

export interface ExportPipeline {
    /** Container the WebCodecs pass writes, and the codec that container takes. */
    container: 'mp4' | 'webm';
    codecFamily: CodecFamily;
    /**
     * Whether FFmpeg has to run after the encode.
     *
     * False means the encoded bytes are already the finished file and can be
     * written straight to the chosen path. When true, FFmpeg stream-copies the
     * video — no format re-encodes it.
     */
    needsFfmpeg: boolean;
}

/**
 * Decides how a chosen format is produced, in one place.
 *
 * The encoder used to emit H.264 regardless and leave FFmpeg to transcode it to
 * VP9 for WebM — a full software re-encode of every frame, and the slowest step
 * in the export by a wide margin. Encoding VP9 up front removes it: FFmpeg then
 * only ever stream-copies, so it runs at I/O speed for every format.
 *
 * MOV is the one format that always needs FFmpeg even without audio, because
 * the muxer writes an MP4 and the container has to be changed.
 */
export function resolveExportPipeline(format: ExportFormat, hasAudio: boolean): ExportPipeline {
    if (format === 'webm') {
        return { container: 'webm', codecFamily: 'vp9', needsFfmpeg: hasAudio };
    }
    return {
        container: 'mp4',
        codecFamily: 'avc',
        needsFfmpeg: hasAudio || format === 'mov',
    };
}

/** File extension each format is written with. */
export const EXPORT_FORMAT_EXTENSION: Record<ExportFormat, string> = {
    mp4: 'mp4',
    webm: 'webm',
    mov: 'mov',
};

/**
 * Forces an output path to carry the extension its format writes.
 *
 * The format radio and the path field are edited independently, so they can
 * disagree — choosing WebM and saving to `clip.mp4` would have put a VP9 stream
 * in an MP4 container. The format is the one the encoder and muxer are built
 * from, so the path follows it rather than the other way round.
 */
export function withExportExtension(path: string, format: ExportFormat): string {
    if (!path) return path;
    // Only a dot in the file name counts; directories may contain them too.
    const nameStart = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1;
    const dot = path.lastIndexOf('.');
    const stem = dot > nameStart ? path.slice(0, dot) : path;
    return `${stem}.${EXPORT_FORMAT_EXTENSION[format]}`;
}

/**
 * What to tell the user about media the export could not use, or null.
 *
 * Both of these failures used to reach a `console.warn` and stop there — which
 * production builds strip — so an export that lost its soundtrack, or that drew
 * a clip frozen on one frame for its whole length, completed and reported
 * success with nothing to say otherwise.
 *
 * Composed as one message: an export that hit both should interrupt once.
 */
export function mediaWarningMessage(
    undecodableAudio: readonly string[],
    frozenVideo: readonly string[],
): string | null {
    const parts: string[] = [];
    if (undecodableAudio.length > 0) {
        parts.push(
            `these audio sources could not be decoded and are missing from the ` +
            `soundtrack: ${undecodableAudio.map(fileNameOf).join(', ')}`,
        );
    }
    if (frozenVideo.length > 0) {
        parts.push(
            `these videos stopped responding and are frozen on a single frame: ` +
            `${frozenVideo.map(fileNameOf).join(', ')}`,
        );
    }
    return parts.length === 0 ? null : `The export finished, but ${parts.join('; and ')}.`;
}

/**
 * Seconds between keyframes.
 *
 * A duration rather than a frame count, which is what it was: a bare `60` in
 * the encode call meant four seconds between keyframes at 15fps and half a
 * second at 120 — the same export setting producing an eightfold difference in
 * how seekable the result is and how large it comes out. Two seconds is what
 * delivery containers assume, and it is close enough that a scrub lands within
 * a frame or two of where the pointer was let go.
 */
export const KEYFRAME_INTERVAL_SEC = 2;

/** Which frames of an export are keyframes, at a given rate. */
export function isKeyFrame(frameIndex: number, fps: number): boolean {
    if (!Number.isFinite(fps) || fps <= 0) return frameIndex === 0;

    // At least one, so a rate below the interval still keys every frame rather
    // than dividing to nothing and keying none of them.
    const every = Math.max(1, Math.round(KEYFRAME_INTERVAL_SEC * fps));
    return frameIndex % every === 0;
}

/**
 * Percentage the export reports once rendering is done and the mux begins.
 *
 * The last stretch is reserved for FFmpeg rather than reaching 100 when the
 * frames are encoded: the mux — the container change for MOV, the audio encode
 * for the rest — still has work the bar cannot predict.
 */
export const MUX_PROGRESS_FLOOR = 95;

/**
 * Where the frame loop's own progress stops.
 *
 * The same handoff `MUX_PROGRESS_FLOOR` names, so it is derived from it rather
 * than stated again: the two were written separately and disagreed by five
 * points, which put the bar at 90 while the render finished and then left it
 * there through the whole crossing to the host — the longest silent stretch of
 * an export — before the mux picked it up at 95.
 */
export const RENDER_PROGRESS_CEILING = MUX_PROGRESS_FLOOR;

/**
 * Maps FFmpeg's elapsed output time onto the tail of the progress bar.
 *
 * Never reaches 100 — the file is not finished until the process exits and the
 * caller says so, and a bar that sits at 100 while work continues reads as a
 * hang.
 */
export function muxProgressPercent(secondsWritten: number, totalSeconds: number): number {
    if (!Number.isFinite(secondsWritten) || !Number.isFinite(totalSeconds) || totalSeconds <= 0) {
        return MUX_PROGRESS_FLOOR;
    }
    const fraction = Math.min(1, Math.max(0, secondsWritten / totalSeconds));
    const span = 100 - MUX_PROGRESS_FLOOR;
    return Math.min(MUX_PROGRESS_FLOOR + fraction * span, 100 - 1e-9);
}
