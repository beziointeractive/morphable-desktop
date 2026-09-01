/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
declare global {
  interface Window {
    /** Legacy Safari prefix; not in lib.dom. */
    webkitAudioContext?: typeof AudioContext;
  }
}

export interface VolumeSample {
  /** Seconds from the start of the exported range */
  time: number;
  /** Gain 0..1 at that moment */
  value: number;
}

import { planPlaybackSegments, type FreezeInterval } from '../timeline/videoFreeze';
import { loopedSourceTime } from '../timeline/mediaTiming';
import { placeTrack } from './audioSchedule';
import { encodeWavBytes } from './wavEncoding';
import { encodeWavInWorker } from './audioWorkerClient';

export interface AudioTrackInfo {
  src: string;
  delay: number;
  stopAt: number;
  loop: boolean;
  volume: number;
  startOffset?: number;
  /**
   * Gain envelope sampled from the object's volume animations, in export-range
   * time. When present it replaces the static `volume`.
   */
  volumeAutomation?: VolumeSample[];
  /**
   * Spans, in export-range seconds, where a video clip's picture is held on one
   * frame. The soundtrack holds with it, otherwise everything after the first
   * freeze runs ahead of the picture.
   */
  freezes?: FreezeInterval[];
}

/** What a mix produced, and what it could not. */
export interface MixResult {
  /** Null when nothing playable was found. */
  buffer: AudioBuffer | null;
  /**
   * Sources that could not be decoded and are missing from the mix.
   *
   * Reported rather than only logged. These were dropped with a
   * `console.warn`, which is stripped from production builds — so an export
   * whose soundtrack failed to decode completed successfully, silently, with
   * nothing anywhere to say the video had lost its audio.
   */
  undecodable: string[];
}

/**
 * How long one track is given to arrive before the mix goes on without it.
 *
 * A local file answers in milliseconds; anything that has not answered in this
 * long is not going to. The number is generous because the alternative to
 * waiting is losing that track from the export, not failing it.
 */
const TRACK_FETCH_TIMEOUT_MS = 30_000;

/**
 * Fetches one track, and gives up rather than waiting for ever.
 *
 * The bare `fetch` had no deadline and no abort, and the loop that calls it is
 * sequential — so one asset that never answered stalled the whole export before
 * the first frame. That was worse than it sounds: the editor's export guard is
 * cleared in a `finally` on the export promise, and a promise that never
 * settles never reaches it, so the guard stayed raised and every later attempt
 * was refused with a console warning the user never sees. One unreachable file
 * cost the session its ability to export at all.
 *
 * The caller's own signal is honoured alongside the deadline, so cancelling an
 * export stops the mix rather than waiting for it to finish first.
 */
async function fetchWithDeadline(src: string, signal?: AbortSignal): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TRACK_FETCH_TIMEOUT_MS);
    const onCancel = () => controller.abort();
    signal?.addEventListener('abort', onCancel);

    try {
        return await fetch(src, { signal: controller.signal });
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onCancel);
    }
}

export class AudioMixer {
  /**
   * Mix all audio/video tracks into a single stereo AudioBuffer.
   * Returns a null buffer if no audio tracks have valid data.
   */
  static async mix(
    tracks: AudioTrackInfo[],
    exportStartSec: number,
    exportDurationSec: number,
    sampleRate = 44100,
    signal?: AbortSignal,
  ): Promise<MixResult> {
    if (tracks.length === 0) return { buffer: null, undecodable: [] };

    const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextCtor) return { buffer: null, undecodable: [] };
    const audioCtx = new AudioContextCtor();
    const buffers = new Map<string, AudioBuffer>();
    const undecodable: string[] = [];
    for (const track of tracks) {
      if (buffers.has(track.src)) continue;
      if (signal?.aborted) break;
      try {
        const response = await fetchWithDeadline(track.src, signal);
        const arrayBuffer = await response.arrayBuffer();
        buffers.set(track.src, await audioCtx.decodeAudioData(arrayBuffer));
      } catch (error) {
        // A track that fails to decode is dropped from the mix rather than
        // failing the whole export; the video still renders without it. The
        // caller is told which, so it can say so.
        console.warn(`[AudioMixer] Failed to decode ${track.src}:`, error);
        undecodable.push(track.src);
      }
    }
    await audioCtx.close();

    const offlineCtx = new OfflineAudioContext(
      2,
      Math.max(1, Math.ceil(sampleRate * exportDurationSec)),
      sampleRate,
    );

    let hasNodes = false;
    for (const track of tracks) {
      const decodedBuffer = buffers.get(track.src);
      if (!decodedBuffer) continue;

      // Asked before anything is built, so a clip contributing nothing to this
      // range costs no gain node — and so the three ways it could contribute
      // nothing are one decision rather than three scattered `continue`s.
      const placement = placeTrack(track, exportStartSec, exportDurationSec);
      if (!placement) continue;

      const gain = offlineCtx.createGain();
      const envelope = track.volumeAutomation;
      if (envelope && envelope.length > 0) {
        gain.gain.setValueAtTime(envelope[0].value, 0);
        for (const point of envelope) {
          gain.gain.linearRampToValueAtTime(point.value, Math.max(0, point.time));
        }
      } else {
        gain.gain.setValueAtTime(track.volume, 0);
      }
      gain.connect(offlineCtx.destination);

      const { when, offset, duration } = placement;

      // A start offset past the end of the source has nothing left to play.
      // Asked here rather than in `placeTrack`, because only the decoded buffer
      // knows how long the source is.
      if (!track.loop && offset >= decodedBuffer.duration) {
        console.warn(`[AudioMixer] Start offset ${offset}s is beyond the ${decodedBuffer.duration}s source: ${track.src}`);
        continue;
      }

      // A buffer source can only be started once, so a clip broken up by
      // freezes needs one node per stretch that actually plays.
      const segments = planPlaybackSegments(when, when + duration, offset, track.freezes || []);
      for (const segment of segments) {
        const source = offlineCtx.createBufferSource();
        source.buffer = decodedBuffer;
        source.loop = track.loop;
        source.connect(gain);
        // The planner accumulates an absolute source position and has no idea
        // how long the file is, which is right for a clip that plays once. A
        // looping clip outlives its own buffer, and an offset past the end is
        // not clamped — it restarts the loop instead, losing the position the
        // picture is at.
        const offsetIntoSource = track.loop
          ? loopedSourceTime(segment.offset, decodedBuffer.duration)
          : segment.offset;
        source.start(segment.when, offsetIntoSource, segment.duration);
        hasNodes = true;
      }
    }

    return { buffer: hasNodes ? await offlineCtx.startRendering() : null, undecodable };
  }

  /**
   * Encode an AudioBuffer to a WAV Blob.
   *
   * The bytes are written by `encodeWavBytes`, which takes the four numbers it
   * needs rather than the buffer itself. That is the whole of this method's
   * job: an `AudioBuffer` exists only in a browser, so the forty-four bytes of
   * exact little-endian header could not otherwise be checked anywhere — and
   * they are handed to FFmpeg at the end of a render that may have taken
   * minutes, where a wrong field is a file that will not open or one that plays
   * as noise.
   */
  static encodeWav(buffer: AudioBuffer): Blob {
    const bytes = encodeWavBytes({
      sampleRate: buffer.sampleRate,
      length: buffer.length,
      numberOfChannels: buffer.numberOfChannels,
      channelData: (index) => buffer.getChannelData(index),
    });

    return new Blob([bytes], { type: 'audio/wav' });
  }

  /**
   * Encodes an AudioBuffer to a WAV Blob off the main UI thread via a Web Worker
   * where available, falling back to main-thread encoding if workers cannot run.
   */
  static async encodeWavAsync(buffer: AudioBuffer): Promise<Blob> {
    const channels: Float32Array[] = [];
    for (let i = 0; i < buffer.numberOfChannels; i++) {
      channels.push(buffer.getChannelData(i));
    }

    try {
      const workerBytes = await encodeWavInWorker(
        buffer.sampleRate,
        buffer.length,
        channels
      );
      if (workerBytes) {
        return new Blob([workerBytes], { type: 'audio/wav' });
      }
    } catch (err) {
      console.warn('[AudioMixer] Web worker encoding failed, falling back to main thread', err);
    }

    return this.encodeWav(buffer);
  }
}
