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
import { encodeWavBytes, WAV_HEADER_BYTES, type PcmSource } from './wavEncoding';

const source = (channels: number[][], sampleRate = 48000): PcmSource => ({
    sampleRate,
    length: channels[0]?.length ?? 0,
    numberOfChannels: channels.length,
    channelData: (index) => Float32Array.from(channels[index]),
});

/** The four characters a FourCC field spells, read back in file order. */
const fourCC = (bytes: ArrayBuffer, at: number): string =>
    String.fromCharCode(...new Uint8Array(bytes, at, 4));

const u32 = (bytes: ArrayBuffer, at: number): number => new DataView(bytes).getUint32(at, true);
const u16 = (bytes: ArrayBuffer, at: number): number => new DataView(bytes).getUint16(at, true);
const i16 = (bytes: ArrayBuffer, at: number): number => new DataView(bytes).getInt16(at, true);

describe('the RIFF/WAVE header', () => {
    // Stereo, three frames, so every size field has a distinct value and none
    // of them can be right by coincidence.
    const stereo = encodeWavBytes(source([[0, 0, 0], [0, 0, 0]], 44100));

    it('spells the four chunk tags a decoder looks for', () => {
        expect(fourCC(stereo, 0)).toBe('RIFF');
        expect(fourCC(stereo, 8)).toBe('WAVE');
        expect(fourCC(stereo, 12)).toBe('fmt ');
        expect(fourCC(stereo, 36)).toBe('data');
    });

    it('sizes the file as everything after the first two fields', () => {
        // 44 header + 3 frames * 2 channels * 2 bytes = 56, less the 8 bytes
        // that precede the field's own subject.
        expect(stereo.byteLength).toBe(56);
        expect(u32(stereo, 4)).toBe(48);
    });

    it('sizes the sample data as what actually follows it', () => {
        expect(u32(stereo, 40)).toBe(12);
        expect(u32(stereo, 40)).toBe(stereo.byteLength - WAV_HEADER_BYTES);
    });

    it('declares uncompressed 16-bit PCM', () => {
        expect(u32(stereo, 16)).toBe(16);
        expect(u16(stereo, 20)).toBe(1);
        expect(u16(stereo, 34)).toBe(16);
    });

    it('carries the rate and channel count it was given', () => {
        expect(u16(stereo, 22)).toBe(2);
        expect(u32(stereo, 24)).toBe(44100);
    });

    it('derives the byte rate and block align rather than assuming stereo', () => {
        // A player uses these to work out how long the file is and where a
        // frame begins; getting either wrong plays the audio at the wrong
        // speed rather than failing to open.
        expect(u32(stereo, 28)).toBe(44100 * 2 * 2);
        expect(u16(stereo, 32)).toBe(4);

        const mono = encodeWavBytes(source([[0]], 48000));
        expect(u32(mono, 28)).toBe(48000 * 2);
        expect(u16(mono, 32)).toBe(2);
    });
});

describe('the samples', () => {
    it('interleaves the channels frame by frame', () => {
        // Not one channel after the other, which is the other way a stereo file
        // can be written and would play as the left channel at double speed
        // followed by the right.
        const bytes = encodeWavBytes(source([[1, 1, 1], [-1, -1, -1]]));

        expect(i16(bytes, WAV_HEADER_BYTES)).toBe(32767);
        expect(i16(bytes, WAV_HEADER_BYTES + 2)).toBe(-32768);
        expect(i16(bytes, WAV_HEADER_BYTES + 4)).toBe(32767);
        expect(i16(bytes, WAV_HEADER_BYTES + 6)).toBe(-32768);
    });

    it('reaches both rails exactly', () => {
        // The two directions do not scale by the same factor: a signed 16-bit
        // sample runs from -32768 to 32767. Using 32768 for both clips every
        // positive peak; using 32767 for both never reaches the negative rail.
        const bytes = encodeWavBytes(source([[1, -1, 0]]));

        expect(i16(bytes, WAV_HEADER_BYTES)).toBe(32767);
        expect(i16(bytes, WAV_HEADER_BYTES + 2)).toBe(-32768);
        expect(i16(bytes, WAV_HEADER_BYTES + 4)).toBe(0);
    });

    it('clamps a sample the mixer pushed past full scale', () => {
        // Summing several tracks overshoots easily, and an unclamped value
        // wraps through `setInt16` — a loud passage would come back as a
        // crackle at the opposite polarity rather than as distortion.
        const bytes = encodeWavBytes(source([[4, -4]]));

        expect(i16(bytes, WAV_HEADER_BYTES)).toBe(32767);
        expect(i16(bytes, WAV_HEADER_BYTES + 2)).toBe(-32768);
    });

    it('writes silence for a sample that is not a number', () => {
        expect(i16(encodeWavBytes(source([[NaN]])), WAV_HEADER_BYTES)).toBe(0);
    });

    it('rounds toward zero rather than wrapping', () => {
        const bytes = encodeWavBytes(source([[0.5]]));

        expect(i16(bytes, WAV_HEADER_BYTES)).toBe(Math.trunc(0.5 * 0x7fff));
    });
});

describe('degenerate inputs', () => {
    it('writes a header and nothing else for an empty buffer', () => {
        const bytes = encodeWavBytes(source([[]]));

        expect(bytes.byteLength).toBe(WAV_HEADER_BYTES);
        expect(u32(bytes, 40)).toBe(0);
        expect(fourCC(bytes, 0)).toBe('RIFF');
    });

    it('handles more channels than a stereo file', () => {
        const bytes = encodeWavBytes(source([[1], [1], [1], [1]], 48000));

        expect(u16(bytes, 22)).toBe(4);
        expect(u16(bytes, 32)).toBe(8);
        expect(bytes.byteLength).toBe(WAV_HEADER_BYTES + 8);
    });
});
