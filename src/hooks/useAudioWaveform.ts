/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useEffect, useState, useRef, useMemo } from 'react';
import { extractAudioPeaksAsync, type AudioPeaksResult } from '@/lib/audio/audioPeakClient';
import { decodeAssetUrl } from '@/lib/media/assetPaths';

export { extractAudioPeaksAsync, type AudioPeaksResult };

/**
 * Waveform peaks for timeline clips, built the way editors that handle
 * hour-long files do it (Premiere's `.pek` media cache, Audacity's block
 * summaries, Ardour's cached peak buffers): one fine min/max reduction is
 * computed per source, exactly once, off the UI thread — and every zoom or
 * resize afterwards reduces *from that reduction* instead of touching the
 * audio again.
 *
 * The reduction is also persisted on disk under a digest of the media file's
 * path, size and modification time. The expensive pass — demux, decode, scan —
 * is therefore paid once per file, ever, the way Premiere pays it when it
 * "conforms" a clip at import; every session after the first reads a few
 * hundred kilobytes from the cache instead of decoding the media, and the
 * waveform is on the timeline by the time the eye reaches the track.
 */

// The fine level: 50 min/max pairs per second of audio, computed once. A
// minute of audio costs ~400KB of peak arrays; anything finer buys nothing at
// timeline zoom levels and anything coarser invents blocky peaks.
const FINE_BUCKETS_PER_SECOND = 50;

// Display resolution is bounded by pixels, not by file length: no realistic
// clip paints wider than a few thousand pixels, so no display ever needs more
// than this many buckets, however long the file is.
const MAX_DISPLAY_BUCKETS = 2000;
// Quantized so a resize drag changes the bucket count in steps rather than
// per pointer move — the difference between one cached reduction per gesture
// and one per frame.
const DISPLAY_BUCKET_STEP = 25;
const MIN_DISPLAY_BUCKETS = 50;

// Reduced displays are memoized per (source, bucket count) so re-renders with
// an unchanged shape reuse the same arrays — and the same SVG path — instead
// of re-reducing per frame.
const DISPLAY_CACHE_LIMIT = 32;

const audioBufferCache = new Map<string, Promise<AudioBuffer>>();
const finePeaksCache = new Map<string, Promise<AudioPeaksResult>>();
const displayCache = new Map<string, AudioPeaksResult>();

const PEAKS_CACHE_MAGIC = 'MRPP';
const PEAKS_CACHE_VERSION = 1;
const PEAKS_CACHE_HEADER_BYTES = 20;

/**
 * Serialize a fine reduction for the disk cache: a small header, then the
 * minima and the maxima as little-endian float pairs. A 30-minute file is
 * about 720KB — the decoded audio it stands in for is two orders larger.
 */
export function encodeFinePeaks(peaks: AudioPeaksResult, samplesPerBucket: number): Uint8Array {
  const count = Math.min(peaks.minPeaks.length, peaks.maxPeaks.length);
  const bytes = new Uint8Array(PEAKS_CACHE_HEADER_BYTES + count * 8);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < 4; i++) {
    bytes[i] = PEAKS_CACHE_MAGIC.charCodeAt(i);
  }
  view.setUint32(4, PEAKS_CACHE_VERSION, true);
  view.setUint32(8, count, true);
  view.setFloat64(12, samplesPerBucket, true);

  let offset = PEAKS_CACHE_HEADER_BYTES;
  for (let i = 0; i < count; i++) {
    view.setFloat32(offset, peaks.minPeaks[i], true);
    offset += 4;
  }
  for (let i = 0; i < count; i++) {
    view.setFloat32(offset, peaks.maxPeaks[i], true);
    offset += 4;
  }
  return bytes;
}

/** Parse what {@link encodeFinePeaks} wrote; null for anything else. */
export function decodeFinePeaks(bytes: Uint8Array): AudioPeaksResult | null {
  if (bytes.length < PEAKS_CACHE_HEADER_BYTES) return null;
  for (let i = 0; i < 4; i++) {
    if (bytes[i] !== PEAKS_CACHE_MAGIC.charCodeAt(i)) return null;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(4, true) !== PEAKS_CACHE_VERSION) return null;

  const count = view.getUint32(8, true);
  if (bytes.length < PEAKS_CACHE_HEADER_BYTES + count * 8) return null;

  // The level the pairs were extracted at — recorded for round-trip fidelity,
  // not read: display reduction only needs the pairs to be uniform in time.
  view.getFloat64(12, true);

  const minPeaks = new Float32Array(count);
  const maxPeaks = new Float32Array(count);
  let offset = PEAKS_CACHE_HEADER_BYTES;
  for (let i = 0; i < count; i++) {
    minPeaks[i] = view.getFloat32(offset, true);
    offset += 4;
  }
  for (let i = 0; i < count; i++) {
    maxPeaks[i] = view.getFloat32(offset, true);
    offset += 4;
  }
  return { minPeaks, maxPeaks };
}

/**
 * One host command, answered with null instead of thrown for every way it can
 * be unavailable: outside Tauri (tests, a plain browser) or on any failure.
 * The cache is an accelerant — nothing here may turn its absence into an error
 * the user sees.
 */
async function hostInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T | null> {
  try {
    if (typeof window === 'undefined') return null;
    const { invoke, isTauri } = await import('@tauri-apps/api/core');
    if (!isTauri()) return null;
    return await invoke<T>(cmd, args);
  } catch {
    return null;
  }
}

let sharedAudioContext: AudioContext | null = null;
function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioContextCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextCtor) return null;
  if (!sharedAudioContext || sharedAudioContext.state === 'closed') {
    sharedAudioContext = new AudioContextCtor();
  }
  return sharedAudioContext;
}

async function loadAudioBuffer(src: string): Promise<AudioBuffer> {
  const cached = audioBufferCache.get(src);
  if (cached) return cached;

  const promise = (async () => {
    const audioCtx = getAudioContext();
    if (!audioCtx) throw new Error('AudioContext not available');
    const response = await fetch(src);
    if (!response.ok) throw new Error(`HTTP ${response.status} fetching audio: ${src}`);
    const arrayBuffer = await response.arrayBuffer();
    return await audioCtx.decodeAudioData(arrayBuffer);
  })();

  audioBufferCache.set(src, promise);
  promise.catch(() => {
    audioBufferCache.delete(src);
  });
  return promise;
}

/**
 * The fine reduction for one source.
 *
 * The disk cache is consulted first, and a hit answers without the media ever
 * being fetched or decoded — this is what makes a reopened project's
 * waveforms instant. A miss decodes and scans once, off the UI thread, then
 * stores the reduction for every session after this one; the decoded PCM is
 * dropped either way, since nothing reads it again.
 */
async function loadFinePeaks(src: string): Promise<AudioPeaksResult> {
  const cached = finePeaksCache.get(src);
  if (cached) return cached;

  const promise = (async () => {
    // Only path-addressable sources can be keyed: a fresh import is a blob URL
    // that exists only in this session, so it computes and simply is not
    // cached — after the first save and reopen it is a file like any other.
    const path = decodeAssetUrl(src);
    let key: string | null = null;
    if (path) {
      key = await hostInvoke<string | null>('peaks_cache_key', { path });
      if (key) {
        const stored = await hostInvoke<number[] | null>('load_cached_peaks', { key });
        if (stored) {
          const fine = decodeFinePeaks(new Uint8Array(stored));
          if (fine) return fine;
        }
      }
    }

    const buffer = await loadAudioBuffer(src);
    const channels: Float32Array[] = [];
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      channels.push(buffer.getChannelData(c));
    }
    const samplesPerBucket = Math.max(16, Math.floor(buffer.sampleRate / FINE_BUCKETS_PER_SECOND));
    const fine = await extractAudioPeaksAsync(channels, samplesPerBucket);
    audioBufferCache.delete(src);

    if (key) {
      // Storing is housekeeping, not part of the answer: the caller gets its
      // peaks the moment they exist, and the write lands behind it.
      void hostInvoke('save_cached_peaks', {
        key,
        data: Array.from(encodeFinePeaks(fine, samplesPerBucket)),
      });
    }

    return fine;
  })();

  finePeaksCache.set(src, promise);
  promise.catch(() => {
    finePeaksCache.delete(src);
  });
  return promise;
}

/**
 * Reduce the fine reduction to display resolution: each display bucket takes
 * the min of minima and the max of maxima of the fine pairs it covers. This is
 * the pass every zoom tick pays — an O(fine length) sweep of two typed arrays,
 * microseconds even for an hour of audio — and it never reaches the worker or
 * the decoded audio.
 */
function reduceFinePeaks(fine: AudioPeaksResult, buckets: number): AudioPeaksResult {
  const fineLength = Math.min(fine.minPeaks.length, fine.maxPeaks.length);
  if (buckets >= fineLength) {
    // Already at or finer than display resolution — hand the fine arrays over.
    return fine;
  }

  const minPeaks = new Float32Array(buckets);
  const maxPeaks = new Float32Array(buckets);
  const perBucket = fineLength / buckets;
  for (let b = 0; b < buckets; b++) {
    const start = Math.floor(b * perBucket);
    const end = Math.min(fineLength, Math.max(start + 1, Math.floor((b + 1) * perBucket)));
    let min = fine.minPeaks[start];
    let max = fine.maxPeaks[start];
    for (let i = start + 1; i < end; i++) {
      if (fine.minPeaks[i] < min) min = fine.minPeaks[i];
      if (fine.maxPeaks[i] > max) max = fine.maxPeaks[i];
    }
    minPeaks[b] = min;
    maxPeaks[b] = max;
  }
  return { minPeaks, maxPeaks };
}

function rememberDisplay(key: string, peaks: AudioPeaksResult): AudioPeaksResult {
  displayCache.delete(key);
  displayCache.set(key, peaks);
  if (displayCache.size > DISPLAY_CACHE_LIMIT) {
    const oldest = displayCache.keys().next();
    if (!oldest.done) displayCache.delete(oldest.value);
  }
  return peaks;
}

/** Display bucket count for a clip: roughly one bucket per rendered pixel, bounded and quantized. */
export function displayBucketCount(durationMs: number, zoom: number): number {
  const durationSec = Math.max(0.1, durationMs / 1000);
  const estimatedPixels = Math.round((durationSec * FINE_BUCKETS_PER_SECOND * zoom) / DISPLAY_BUCKET_STEP) * DISPLAY_BUCKET_STEP;
  return Math.min(MAX_DISPLAY_BUCKETS, Math.max(MIN_DISPLAY_BUCKETS, estimatedPixels));
}

export { reduceFinePeaks };

export function useAudioWaveform(
  src: string | undefined,
  durationMs: number,
  zoom = 1,
): { peaks: AudioPeaksResult | null; loading: boolean; error: string | null } {
  const [peaks, setPeaks] = useState<AudioPeaksResult | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const isMountedRef = useRef(true);

  const buckets = useMemo(() => displayBucketCount(durationMs, zoom), [durationMs, zoom]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!src) {
      setPeaks(null);
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    (async () => {
      try {
        // Awaits only the once-per-source fine reduction; every later call —
        // any zoom, any resize — resolves from cache and reduces synchronously.
        const fine = await loadFinePeaks(src);
        if (cancelled || !isMountedRef.current) return;

        const key = `${src}__${buckets}`;
        const display = displayCache.get(key) ?? rememberDisplay(key, reduceFinePeaks(fine, buckets));
        if (cancelled || !isMountedRef.current) return;

        setPeaks(display);
        setLoading(false);
      } catch (err) {
        if (cancelled || !isMountedRef.current) return;
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [src, buckets]);

  return { peaks, loading, error };
}
