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
import {
  KEYFRAME_INTERVAL_SEC,
  isKeyFrame,
    MAX_CANVAS_DIMENSION,
    MIN_EXPORT_DIMENSION,
    avcCodecCandidates,
    computeBitrate,
    isRasterisable,
    MUX_PROGRESS_FLOOR,
    mediaWarningMessage,
    muxProgressPercent,
    resolveEncoderConfig,
    resolveExportPipeline,
    vp9CodecCandidates,
    withExportExtension,
    resolveExportRange,
    toEncodableSize,
} from './exportEncoding';

describe('toEncodableSize', () => {
    it('leaves an already-even size alone', () => {
        expect(toEncodableSize(1920, 1080)).toEqual({ width: 1920, height: 1080 });
    });

    it('rounds odd dimensions down, which 4:2:0 chroma requires', () => {
        expect(toEncodableSize(1921, 1081)).toEqual({ width: 1920, height: 1080 });
    });

    it('rounds down rather than up, so the frame still fits its canvas', () => {
        expect(toEncodableSize(101, 101)).toEqual({ width: 100, height: 100 });
    });

    it('floors at a size the encoder will accept', () => {
        expect(toEncodableSize(1, 0)).toEqual({ width: MIN_EXPORT_DIMENSION, height: MIN_EXPORT_DIMENSION });
    });

    it('survives a non-finite dimension instead of propagating NaN', () => {
        expect(toEncodableSize(NaN, Infinity)).toEqual({
            width: MIN_EXPORT_DIMENSION,
            height: MIN_EXPORT_DIMENSION,
        });
    });
});

describe('isRasterisable', () => {
    it('accepts ordinary export sizes', () => {
        expect(isRasterisable(3840, 2160)).toBe(true);
    });

    it('rejects a frame past what a canvas can allocate', () => {
        expect(isRasterisable(MAX_CANVAS_DIMENSION + 2, 1080)).toBe(false);
        expect(isRasterisable(1920, MAX_CANVAS_DIMENSION + 2)).toBe(false);
    });
});

describe('avcCodecCandidates', () => {
    it('picks a level that admits 1080p30', () => {
        // Level 4.0 is the smallest that fits; anything lower would encode
        // cleanly and then play back as garbage.
        expect(avcCodecCandidates(1920, 1080, 30)[0]).toBe('avc1.640028');
    });

    it('moves up a level when the frame rate doubles', () => {
        const at30 = avcCodecCandidates(1920, 1080, 30)[0];
        const at60 = avcCodecCandidates(1920, 1080, 60)[0];
        expect(at60).not.toBe(at30);
        expect(at60).toBe('avc1.64002a');
    });

    it('does not claim a 1080p level for a 4K frame', () => {
        const codec = avcCodecCandidates(3840, 2160, 30)[0];
        expect(codec).not.toBe('avc1.640028');
        expect(codec).toBe('avc1.640033');
    });

    it('offers higher levels as fallbacks for encoders that reject the tightest fit', () => {
        const candidates = avcCodecCandidates(1280, 720, 30);
        expect(candidates.length).toBeGreaterThan(1);
        expect(new Set(candidates).size).toBe(candidates.length);
    });

    it('still returns something for a frame no level covers', () => {
        expect(avcCodecCandidates(30000, 30000, 120)).toHaveLength(1);
    });
});

describe('computeBitrate', () => {
    it('keeps the familiar 1080p30 default near 12 Mbps', () => {
        const bitrate = computeBitrate(1920, 1080, 30, 80);
        expect(bitrate).toBeGreaterThan(11_000_000);
        expect(bitrate).toBeLessThan(13_000_000);
    });

    it('scales with pixel count, so 4K is not starved at the same setting', () => {
        const hd = computeBitrate(1920, 1080, 30, 80);
        const uhd = computeBitrate(3840, 2160, 30, 80);
        expect(uhd).toBeGreaterThan(hd * 3.5);
    });

    it('rises with quality', () => {
        expect(computeBitrate(1920, 1080, 30, 100)).toBeGreaterThan(computeBitrate(1920, 1080, 30, 20));
    });

    it('never returns a bitrate the encoder would reject', () => {
        // A quality of zero produced a bitrate of zero under the old formula,
        // which fails configure() outright.
        expect(computeBitrate(64, 64, 30, 0)).toBeGreaterThan(0);
        expect(computeBitrate(64, 64, 1, -50)).toBeGreaterThan(0);
        expect(computeBitrate(1920, 1080, 30, NaN)).toBeGreaterThan(0);
    });

    it('caps runaway sizes', () => {
        expect(computeBitrate(MAX_CANVAS_DIMENSION, MAX_CANVAS_DIMENSION, 120, 100)).toBeLessThanOrEqual(200_000_000);
    });
});

describe('avcCodecCandidates — bitrate limits', () => {
    it('declares a level that admits the bitrate, not just the frame', () => {
        // 1080p30 fits level 4.0 by frame size, but 4.0 caps High profile at
        // 25 Mbps; a 56 Mbps stream has to declare 4.2 or higher.
        expect(avcCodecCandidates(1920, 1080, 30)[0]).toBe('avc1.640028');
        expect(avcCodecCandidates(1920, 1080, 30, 56_000_000)[0]).toBe('avc1.64002a');
    });

    it('leaves the delivery path unchanged, since it never nears a level cap', () => {
        const delivery = computeBitrate(1920, 1080, 30, 80);
        expect(avcCodecCandidates(1920, 1080, 30, delivery)[0]).toBe('avc1.640028');
    });
});

describe('resolveExportRange', () => {
    it('resolves a plain frame range', () => {
        expect(resolveExportRange(0, 90, 30, 5000)).toEqual({
            startTimeSec: 0,
            endTimeSec: 3,
            totalFrames: 90,
        });
    });

    it('falls back to the project duration when no end frame is given', () => {
        expect(resolveExportRange(0, undefined, 30, 2000).totalFrames).toBe(60);
    });

    it('honours a start offset', () => {
        const range = resolveExportRange(30, 90, 30, 5000);
        expect(range.startTimeSec).toBe(1);
        expect(range.totalFrames).toBe(60);
    });

    it('rejects an inverted range instead of writing an empty container', () => {
        expect(() => resolveExportRange(90, 30, 30, 5000)).toThrow(/empty/i);
    });

    it('rejects a zero-length range', () => {
        expect(() => resolveExportRange(60, 60, 30, 5000)).toThrow(/empty/i);
    });

    it('rejects a nonsensical frame rate', () => {
        expect(() => resolveExportRange(0, 90, 0, 5000)).toThrow(/frame rate/i);
        expect(() => resolveExportRange(0, 90, -30, 5000)).toThrow(/frame rate/i);
    });

    it('always renders at least one frame for a range that rounds below one', () => {
        expect(resolveExportRange(0, undefined, 30, 1).totalFrames).toBe(1);
    });

    it('refuses a start frame that is not a number', () => {
        // The end was checked for finiteness and the start was not, and
        // `NaN <= NaN` is false — so this walked past the empty-range guard,
        // the frame count became NaN, the render loop never ran once, and the
        // container was finalised holding no frames at all.
        expect(() => resolveExportRange(NaN, 90, 30, 5000)).toThrow();
        expect(() => resolveExportRange(Infinity, 90, 30, 5000)).toThrow();
    });

    it('refuses a fallback duration that is not a number', () => {
        // Reached when the project names no end frame: `sceneDuration` falls
        // back through two `??` and neither is guaranteed to be a number.
        expect(() => resolveExportRange(0, undefined, 30, NaN)).toThrow();
        expect(() => resolveExportRange(0, undefined, 30, Infinity)).toThrow();
    });

    it('clamps a negative start frame to the beginning', () => {
        expect(resolveExportRange(-90, 90, 30, 5000).startTimeSec).toBe(0);
    });

});

describe('resolveEncoderConfig', () => {
    it('normalises the frame size before handing it to the encoder', async () => {
        const config = await resolveEncoderConfig({ width: 1921, height: 1081, fps: 30 });
        expect(config.width).toBe(1920);
        expect(config.height).toBe(1080);
    });

    it('returns the first candidate the platform reports as supported', async () => {
        const probed: string[] = [];
        const config = await resolveEncoderConfig(
            { width: 1920, height: 1080, fps: 30 },
            async (c) => {
                probed.push(c.codec);
                return { supported: c.codec === 'avc1.640033' };
            }
        );
        expect(config.codec).toBe('avc1.640033');
        expect(probed[0]).toBe('avc1.640028');
    });

    it('reports a resolution no encoder accepts rather than failing mid-export', async () => {
        await expect(
            resolveEncoderConfig({ width: 1920, height: 1080, fps: 30 }, async () => ({ supported: false }))
        ).rejects.toThrow(/No H.264 encoder/);
    });

    it('treats a probe that throws as an unsupported candidate', async () => {
        await expect(
            resolveEncoderConfig({ width: 1920, height: 1080, fps: 30 }, async () => {
                throw new Error('probe exploded');
            })
        ).rejects.toThrow(/No H.264 encoder/);
    });

    it('refuses a frame larger than a canvas can hold', async () => {
        await expect(
            resolveEncoderConfig({ width: 20000, height: 1080, fps: 30 })
        ).rejects.toThrow(/beyond what this system can render/);
    });
});

describe('vp9CodecCandidates', () => {
    it('declares a level large enough for the frame', () => {
        // 1080p30 is 62,208,000 luma samples per second, past level 4.0's
        // 83,558,400 only in picture size terms — 4.0 is the first that fits.
        const [first] = vp9CodecCandidates(1920, 1080, 30);
        expect(first).toBe('vp09.00.40.08');
    });

    it('steps up for a frame a lower level cannot hold', () => {
        const [first] = vp9CodecCandidates(3840, 2160, 60);
        expect(first).toBe('vp09.00.51.08');
    });

    it('offers the largest level rather than nothing for an outsized frame', () => {
        expect(vp9CodecCandidates(16384, 16384, 120)).toEqual(['vp09.00.61.08']);
    });

    it('uses profile 0 and 8-bit depth, which every WebM player decodes', () => {
        for (const codec of vp9CodecCandidates(1280, 720, 30)) {
            expect(codec).toMatch(/^vp09\.00\.\d{2}\.08$/);
        }
    });
});

describe('resolveEncoderConfig — codec family', () => {
    it('configures VP9 when the container asks for it', async () => {
        const config = await resolveEncoderConfig(
            { width: 1920, height: 1080, fps: 30, codecFamily: 'vp9' },
            async () => ({ supported: true }),
        );
        expect(config.codec.startsWith('vp09.')).toBe(true);
    });

    it('defaults to H.264 so the MP4 path is unchanged', async () => {
        const config = await resolveEncoderConfig(
            { width: 1920, height: 1080, fps: 30 },
            async () => ({ supported: true }),
        );
        expect(config.codec.startsWith('avc1.')).toBe(true);
    });

    it('names the codec it could not find an encoder for', async () => {
        await expect(
            resolveEncoderConfig(
                { width: 1920, height: 1080, fps: 30, codecFamily: 'vp9' },
                async () => ({ supported: false }),
            )
        ).rejects.toThrow(/VP9/);
    });
});

describe('resolveExportPipeline', () => {
    it('encodes WebM as VP9 so FFmpeg never has to transcode', () => {
        expect(resolveExportPipeline('webm', false)).toEqual({
            container: 'webm',
            codecFamily: 'vp9',
            needsFfmpeg: false,
        });
    });

    it('runs FFmpeg for WebM only to add an audio track', () => {
        expect(resolveExportPipeline('webm', true).needsFfmpeg).toBe(true);
    });

    it('writes MP4 straight out when there is no audio', () => {
        expect(resolveExportPipeline('mp4', false)).toEqual({
            container: 'mp4',
            codecFamily: 'avc',
            needsFfmpeg: false,
        });
    });

    it('always remuxes for MOV, because the muxer writes an MP4', () => {
        expect(resolveExportPipeline('mov', false).needsFfmpeg).toBe(true);
        expect(resolveExportPipeline('mov', false).container).toBe('mp4');
    });
});

describe('withExportExtension', () => {
    it('rewrites an extension that disagrees with the format', () => {
        expect(withExportExtension('C:\\videos\\clip.mp4', 'webm')).toBe('C:\\videos\\clip.webm');
        expect(withExportExtension('/home/a/clip.webm', 'mov')).toBe('/home/a/clip.mov');
    });

    it('appends one when the path has none', () => {
        expect(withExportExtension('/home/a/clip', 'mp4')).toBe('/home/a/clip.mp4');
    });

    it('gives MOV its extension', () => {
        expect(withExportExtension('/home/a/clip.mp4', 'mov')).toBe('/home/a/clip.mov');
    });

    it('leaves a dot in a directory name alone', () => {
        expect(withExportExtension('/home/a.b/clip', 'mp4')).toBe('/home/a.b/clip.mp4');
        expect(withExportExtension('C:\\my.folder\\clip', 'webm')).toBe('C:\\my.folder\\clip.webm');
    });

    it('passes an empty path through rather than inventing a file name', () => {
        expect(withExportExtension('', 'mp4')).toBe('');
    });
});

describe('muxProgressPercent', () => {
    it('starts where the render left off', () => {
        expect(muxProgressPercent(0, 10)).toBe(MUX_PROGRESS_FLOOR);
    });

    it('advances across the reserved tail', () => {
        expect(muxProgressPercent(5, 10)).toBeCloseTo(97.5, 6);
    });

    it('never reports a finished bar while the process is still running', () => {
        expect(muxProgressPercent(10, 10)).toBeLessThan(100);
        // FFmpeg's last block can report slightly past the requested duration.
        expect(muxProgressPercent(11, 10)).toBeLessThan(100);
    });

    it('never runs backwards past the floor', () => {
        expect(muxProgressPercent(-1, 10)).toBe(MUX_PROGRESS_FLOOR);
    });

    it('holds at the floor rather than dividing by an unusable duration', () => {
        expect(muxProgressPercent(5, 0)).toBe(MUX_PROGRESS_FLOOR);
        expect(muxProgressPercent(5, NaN)).toBe(MUX_PROGRESS_FLOOR);
        expect(muxProgressPercent(Infinity, 10)).toBe(MUX_PROGRESS_FLOOR);
    });
});

describe('resolveExportRange — an end frame of zero', () => {
    it('rejects it as an empty range rather than rendering everything', () => {
        // `parseInt('') || 0` turned an emptied End Frame box into zero, and
        // zero read as "no end frame given" — so clearing the field silently
        // exported the whole project instead of reporting the empty range the
        // check three lines below was written for.
        expect(() => resolveExportRange(0, 0, 30, 10_000)).toThrow(/empty/i);
    });

    it('still treats an absent end frame as the project duration', () => {
        const range = resolveExportRange(0, undefined, 30, 10_000);
        expect(range.endTimeSec).toBeCloseTo(10, 6);
    });

    it('treats a start frame of zero as frame zero, not as absent', () => {
        const range = resolveExportRange(0, 60, 30, 10_000);
        expect(range.startTimeSec).toBe(0);
        expect(range.endTimeSec).toBeCloseTo(2, 6);
    });
})

describe('mediaWarningMessage', () => {
    it('says nothing when every source was used', () => {
        expect(mediaWarningMessage([], [])).toBeNull();
    });

    it('names the audio it dropped, by file name rather than by URL', () => {
        const message = mediaWarningMessage(
            ['https://asset.localhost/C%3A%5Cclips%5Ctheme.mp3'],
            [],
        );

        expect(message).toContain('theme.mp3');
        expect(message).not.toContain('asset.localhost');
    });

    it('reports both failures in one message', () => {
        // An export that lost its soundtrack *and* froze a clip should
        // interrupt once, not twice.
        const message = mediaWarningMessage(['/a/theme.mp3'], ['/a/clip.mp4']);

        expect(message).toContain('theme.mp3');
        expect(message).toContain('clip.mp4');
    });

    it('reports a frozen video on its own without mentioning audio', () => {
        const message = mediaWarningMessage([], ['/a/clip.mp4']);

        expect(message).toContain('clip.mp4');
        expect(message).not.toContain('soundtrack');
    });
});

describe('isKeyFrame', () => {
    it('keys the first frame whatever the rate', () => {
        for (const fps of [15, 25, 30, 60, 120]) {
            expect(isKeyFrame(0, fps)).toBe(true);
        }
    });

    it('keys on the same wall-clock interval at every rate', () => {
        // The defect this replaces: a bare frame count of 60 meant four seconds
        // between keyframes at 15fps and half a second at 120 — one export
        // setting producing an eightfold difference in how seekable the file is.
        for (const fps of [15, 25, 30, 60, 120]) {
            expect(isKeyFrame(KEYFRAME_INTERVAL_SEC * fps, fps)).toBe(true);
            expect(isKeyFrame(KEYFRAME_INTERVAL_SEC * fps - 1, fps)).toBe(false);
        }
    });

    it('keys every frame at a rate slower than the interval', () => {
        // One frame every three seconds with a two-second interval: rounding
        // the count down would key none of them at all.
        expect(isKeyFrame(1, 0.33)).toBe(true);
        expect(isKeyFrame(2, 0.33)).toBe(true);
    });

    it('keys only the first frame at a rate that means nothing', () => {
        for (const fps of [0, -30, Number.NaN, Number.POSITIVE_INFINITY]) {
            expect(isKeyFrame(0, fps)).toBe(true);
            expect(isKeyFrame(7, fps)).toBe(false);
        }
    });
});
