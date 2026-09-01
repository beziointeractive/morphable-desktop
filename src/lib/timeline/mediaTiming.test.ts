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
  getMediaDelay,
  getMediaStartOffset,
  getMediaStopAt,
  getMediaEnd,
  timelineToSourceTime,
  isMediaActive,
  getEffectiveVolume,
  loopedSourceTime,
  movedMediaWindow,
} from './mediaTiming';

describe('getMediaDelay', () => {
  it('prefers mediaDelay, falls back to the legacy audioDelay, then 0', () => {
    expect(getMediaDelay({ mediaDelay: 2, audioDelay: 5 })).toBe(2);
    expect(getMediaDelay({ audioDelay: 5 })).toBe(5);
    expect(getMediaDelay({})).toBe(0);
  });
});

describe('getMediaStartOffset', () => {
  it('defaults to 0 when unset', () => {
    expect(getMediaStartOffset({})).toBe(0);
    expect(getMediaStartOffset({ mediaStartOffset: 2.5 })).toBe(2.5);
  });
});

describe('getMediaStopAt', () => {
  it('returns null when the clip runs to the end', () => {
    expect(getMediaStopAt({})).toBeNull();
  });

  it('honours the legacy audioStopAt alias', () => {
    expect(getMediaStopAt({ audioStopAt: 8 })).toBe(8);
    expect(getMediaStopAt({ mediaStopAt: 4, audioStopAt: 8 })).toBe(4);
  });
});

describe('timelineToSourceTime', () => {
  it('holds the first frame before the delay', () => {
    expect(timelineToSourceTime({ mediaDelay: 3, mediaStartOffset: 1 }, 2)).toBe(1);
  });

  it('advances with the timeline after the delay', () => {
    expect(timelineToSourceTime({ mediaDelay: 3, mediaStartOffset: 1 }, 5)).toBe(3);
  });

  it('freezes at the stop position after mediaStopAt', () => {
    const props = { mediaDelay: 1, mediaStopAt: 4 };
    expect(timelineToSourceTime(props, 10)).toBe(3);
  });

  it('subtracts time spent frozen', () => {
    expect(timelineToSourceTime({ mediaDelay: 0 }, 6, 2)).toBe(4);
  });

  it('never returns a negative source time', () => {
    expect(timelineToSourceTime({}, 1, 10)).toBe(0);
  });
});

describe('isMediaActive', () => {
  it('is inactive before the delay and after stopAt', () => {
    const props = { mediaDelay: 2, mediaStopAt: 5 };
    expect(isMediaActive(props, 1)).toBe(false);
    expect(isMediaActive(props, 2)).toBe(true);
    expect(isMediaActive(props, 4.9)).toBe(true);
    expect(isMediaActive(props, 5)).toBe(false);
  });

  it('stays active forever when no stop is set', () => {
    expect(isMediaActive({ mediaDelay: 0 }, 9999)).toBe(true);
  });
});

describe('getEffectiveVolume', () => {
  it('returns 0 when muted regardless of volume', () => {
    expect(getEffectiveVolume({ muted: true, volume: 0.8 })).toBe(0);
  });

  it('defaults to full volume and clamps to [0, 1]', () => {
    expect(getEffectiveVolume({})).toBe(1);
    expect(getEffectiveVolume({ volume: 1.7 })).toBe(1);
    expect(getEffectiveVolume({ volume: -0.5 })).toBe(0);
    expect(getEffectiveVolume({ volume: 0.25 })).toBe(0.25);
  });
});

describe('getMediaEnd', () => {
  it('runs from the delay for whatever the source holds', () => {
    expect(getMediaEnd({ mediaDelay: 2, duration: 8 })).toBe(10);
  });

  it('takes the head trim off what is left to play', () => {
    expect(getMediaEnd({ mediaDelay: 2, duration: 8, mediaStartOffset: 3 })).toBe(7);
  });

  it('honours an explicit stop timestamp over the source length', () => {
    expect(getMediaEnd({ mediaDelay: 0, duration: 60, mediaStopAt: 5 })).toBe(5);
    expect(getMediaEnd({ audioStopAt: 4 })).toBe(4);
  });

  it('reports the delay for a clip whose source length is not known yet', () => {
    // Reporting infinity here is what kept the playback loop running for the
    // rest of the session on any scene holding a video.
    expect(getMediaEnd({ mediaDelay: 3 })).toBe(3);
  });

  it('never reports a negative end', () => {
    expect(getMediaEnd({ mediaStopAt: -5 })).toBe(0);
    expect(getMediaEnd({ duration: 2, mediaStartOffset: 10 })).toBe(0);
  });
});

describe('loopedSourceTime', () => {
    it('wraps a position that has run past the end of the file', () => {
        // B-13: the segment planner accumulates an absolute position and never
        // sees the buffer length. Web Audio does not clamp a looping node's
        // offset — it restarts the loop — so the picture and the sound parted.
        expect(loopedSourceTime(11, 4)).toBe(3);
        expect(loopedSourceTime(8, 4)).toBe(0);
    });

    it('leaves a position inside the file alone', () => {
        expect(loopedSourceTime(2.5, 4)).toBe(2.5);
        expect(loopedSourceTime(0, 4)).toBe(0);
    });

    it('refuses to hand back a negative or unusable position', () => {
        // A zero-length or still-decoding buffer must not turn into NaN, which
        // would silently drop the track from the mix.
        expect(loopedSourceTime(-3, 4)).toBe(1);
        expect(loopedSourceTime(5, 0)).toBe(5);
        expect(loopedSourceTime(5, Number.NaN)).toBe(5);
        expect(loopedSourceTime(Number.NaN, 4)).toBe(0);
    });
});

describe('movedMediaWindow', () => {
    it('carries the stop time along, so a move does not resize the clip', () => {
        // B-56: writing only the delay left the right edge where it was, so a
        // 2s-6s video dragged one second right landed 3s-6s instead of 3s-7s.
        const props = { mediaDelay: 2, mediaStopAt: 6 };

        expect(movedMediaWindow(props, 3)).toMatchObject({
            mediaDelay: 3,
            mediaStopAt: 7,
        });
    });

    it('keeps the length when the drag is clamped at the start of the timeline', () => {
        // The shift applied is the clamped one, or the clamp would resize the
        // clip after all.
        const props = { mediaDelay: 2, mediaStopAt: 6 };

        expect(movedMediaWindow(props, -5)).toMatchObject({
            mediaDelay: 0,
            mediaStopAt: 4,
        });
    });

    it('writes no stop time for a clip that runs to the end of its media', () => {
        // Inventing one here would truncate the clip.
        const patch = movedMediaWindow({ mediaDelay: 1 }, 4);

        expect(patch).toMatchObject({ mediaDelay: 4 });
        expect('mediaStopAt' in patch).toBe(false);
    });

    it('leaves the source offset alone', () => {
        // Where playback begins inside the file is not a function of where the
        // clip sits on the timeline.
        const patch = movedMediaWindow({ mediaDelay: 1, mediaStartOffset: 2.5, mediaStopAt: 5 }, 4);

        expect('mediaStartOffset' in patch).toBe(false);
    });

    it('keeps the legacy aliases in step with the modern names', () => {
        const patch = movedMediaWindow({ audioDelay: 1, audioStopAt: 5 }, 3);

        expect(patch).toMatchObject({
            mediaDelay: 3,
            audioDelay: 3,
            mediaStopAt: 7,
            audioStopAt: 7,
        });
    });
});
