/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { ObjectProps } from '@/engine/Types';

/**
 * Timing rules shared by audio and video objects, used by both the editor
 * preview and the exporter so a frame looks the same in each.
 *
 * Three properties place a clip against the timeline:
 *  - `mediaDelay`       when on the timeline the clip starts playing (s)
 *  - `mediaStartOffset` where inside the source file that playback begins (s)
 *  - `mediaStopAt`      when on the timeline playback freezes/ends (s)
 *
 * `audioDelay` / `audioStopAt` are legacy aliases kept for older projects.
 */

export function getMediaDelay(props: Partial<ObjectProps>): number {
  return props.mediaDelay ?? props.audioDelay ?? 0;
}

export function getMediaStartOffset(props: Partial<ObjectProps>): number {
  return props.mediaStartOffset || 0;
}

/** Returns null when the clip runs to the end of the timeline. */
export function getMediaStopAt(props: Partial<ObjectProps>): number | null {
  const stopAt = props.mediaStopAt ?? props.audioStopAt;
  return stopAt === undefined || stopAt === null ? null : stopAt;
}

/**
 * Maps a timeline position to the source-media position that should be shown.
 *
 * Before `mediaDelay` the clip holds its first frame, and after `mediaStopAt`
 * it holds its last — matching how a paused clip reads on the timeline.
 *
 * `frozenSec` is time the clip spent held by videoFreeze animations, which
 * doesn't advance the source media.
 */
export function timelineToSourceTime(
  props: Partial<ObjectProps>,
  timelineSec: number,
  frozenSec = 0,
): number {
  const delay = getMediaDelay(props);
  const startOffset = getMediaStartOffset(props);
  const stopAt = getMediaStopAt(props);

  if (timelineSec < delay) return Math.max(0, startOffset);

  const elapsed = stopAt !== null && timelineSec >= stopAt
    ? Math.max(0, stopAt - delay)
    : timelineSec - delay;

  return Math.max(0, startOffset + Math.max(0, elapsed - frozenSec));
}

/**
 * The position in the file a looping clip is actually at.
 *
 * A source position accumulates along the timeline — across freezes, across an
 * export that starts partway in — while a looping file only ever holds
 * `duration` seconds. Web Audio does not wrap for you: a looping node handed a
 * start offset at or past the end of its buffer begins at `loopStart` instead,
 * so the resume position was discarded and the soundtrack restarted at the top
 * of the file while the picture carried on.
 */
export function loopedSourceTime(sourceTime: number, sourceDuration: number): number {
  if (!Number.isFinite(sourceDuration) || sourceDuration <= 0) return Math.max(0, sourceTime);
  if (!Number.isFinite(sourceTime)) return 0;

  const wrapped = sourceTime % sourceDuration;
  return wrapped < 0 ? wrapped + sourceDuration : wrapped;
}

/**
 * Timeline second at which a clip has no more media left to play.
 *
 * `mediaStopAt` ends it outright. Otherwise the clip runs from its delay for
 * whatever the source has left after the head trim. A clip whose source
 * duration is not known yet reports its delay, which is the earliest honest
 * answer — the alternative, treating it as endless, is what kept playback
 * running forever on any scene holding a video.
 */
export function getMediaEnd(props: Partial<ObjectProps>): number {
  const stopAt = getMediaStopAt(props);
  if (stopAt !== null) return Math.max(0, stopAt);
  const remaining = Math.max(0, (props.duration || 0) - getMediaStartOffset(props));
  return getMediaDelay(props) + remaining;
}

/** Whether the clip is within its own play window at this timeline position. */
export function isMediaActive(props: Partial<ObjectProps>, timelineSec: number): boolean {
  const stopAt = getMediaStopAt(props);
  return timelineSec >= getMediaDelay(props) && (stopAt === null || timelineSec < stopAt);
}

/** Effective playback volume, accounting for mute. */
export function getEffectiveVolume(props: Partial<ObjectProps>): number {
  if (props.muted) return 0;
  return props.volume === undefined ? 1 : Math.max(0, Math.min(1, props.volume));
}

/**
 * The property writes that move a clip along the timeline without resizing it.
 *
 * A move used to write only the delay. `getMediaEnd` answers with `mediaStopAt`
 * whenever one is set, so the clip's right edge stayed where it was and the
 * clip grew or shrank by however far it had been dragged — five seconds to the
 * right turned a four-second clip into a hundred milliseconds. The stop time
 * has to travel with the delay.
 *
 * `mediaStartOffset` deliberately does not move: where playback begins inside
 * the source file is not a function of where the clip sits on the timeline.
 *
 * A clip with no stop time runs to the end of its media, so there is nothing to
 * shift and writing one would truncate it.
 */
export function movedMediaWindow(
  props: Partial<ObjectProps>,
  newDelaySec: number,
): Partial<ObjectProps> {
  const delay = Math.max(0, newDelaySec);
  // The applied shift, not the requested one: a clip dragged past zero is
  // clamped, and its stop time has to be clamped by the same amount or the
  // length changes after all.
  const shift = delay - getMediaDelay(props);

  const patch: Partial<ObjectProps> = { mediaDelay: delay, audioDelay: delay };

  const stopAt = getMediaStopAt(props);
  if (stopAt === null) return patch;

  const shifted = Math.max(0, stopAt + shift);
  patch.mediaStopAt = shifted;
  patch.audioStopAt = shifted;
  return patch;
}
