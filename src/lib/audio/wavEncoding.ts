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
 * The part of an `AudioBuffer` a WAV encoder needs.
 *
 * Taken as this rather than as the buffer itself so the encoding can be tested
 * at all: `AudioBuffer` is a Web Audio type and the suite runs under node,
 * where it does not exist. Everything below is arithmetic over typed arrays,
 * which node has — so the untestable half is the one line that adapts a real
 * buffer to this shape, and it is in the mixer where the buffer comes from.
 */
export interface PcmSource {
    readonly sampleRate: number;
    /** Frames, not bytes and not samples: one per channel per frame follows. */
    readonly length: number;
    readonly numberOfChannels: number;
    channelData(index: number): Float32Array;
}

/** Bytes of one sample, per channel. 16-bit PCM throughout. */
const BYTES_PER_SAMPLE = 2;

/** The fixed RIFF/WAVE preamble: everything before the sample data. */
export const WAV_HEADER_BYTES = 44;

/** Little-endian FourCCs, as `DataView.setUint32` writes them. */
const RIFF = 0x46464952;
const WAVE = 0x45564157;
const FMT = 0x20746d66;
const DATA = 0x61746164;

/** Size of a PCM `fmt ` chunk's body. */
const PCM_FMT_CHUNK_BYTES = 16;

/** The only format code this writes. */
const PCM_FORMAT = 1;

const BITS_PER_SAMPLE = 16;

/**
 * Encode PCM frames as a RIFF/WAVE byte stream.
 *
 * Forty-four bytes of exact little-endian fields, and every one of them has to
 * be right: the file this produces is handed to FFmpeg as the export's audio
 * input, at the end of a render that may have taken minutes. A wrong byte does
 * not raise anything here — it produces a file that FFmpeg refuses, or worse,
 * one it accepts and plays as noise at the wrong rate.
 *
 * Sample conversion is asymmetric on purpose. A signed 16-bit sample runs from
 * −32768 to 32767, so the two directions do not scale by the same factor; using
 * 32768 for both would clip every peak at full amplitude, and 32767 for both
 * would leave the negative rail unreachable.
 */
export function encodeWavBytes(source: PcmSource): ArrayBuffer {
    const channelCount = source.numberOfChannels;
    const dataBytes = source.length * channelCount * BYTES_PER_SAMPLE;
    const total = dataBytes + WAV_HEADER_BYTES;

    const bytes = new ArrayBuffer(total);
    const view = new DataView(bytes);
    let at = 0;
    const u16 = (value: number) => { view.setUint16(at, value, true); at += 2; };
    const u32 = (value: number) => { view.setUint32(at, value, true); at += 4; };

    u32(RIFF);
    // Everything after this field, which is the file minus the two fields
    // preceding the payload it describes.
    u32(total - 8);
    u32(WAVE);

    u32(FMT);
    u32(PCM_FMT_CHUNK_BYTES);
    u16(PCM_FORMAT);
    u16(channelCount);
    u32(source.sampleRate);
    // Byte rate, then block align: bytes per second and bytes per frame.
    u32(source.sampleRate * BYTES_PER_SAMPLE * channelCount);
    u16(channelCount * BYTES_PER_SAMPLE);
    u16(BITS_PER_SAMPLE);

    u32(DATA);
    u32(dataBytes);

    const channels: Float32Array[] = [];
    for (let channel = 0; channel < channelCount; channel++) {
        channels.push(source.channelData(channel));
    }

    // Interleaved, frame by frame: WAV stores one sample per channel together
    // rather than one channel after another.
    for (let frame = 0; frame < source.length; frame++) {
        for (let channel = 0; channel < channelCount; channel++) {
            const clamped = Math.max(-1, Math.min(1, channels[channel][frame]));
            const scaled = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
            view.setInt16(at, scaled, true);
            at += 2;
        }
    }

    return bytes;
}
