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
  previewGroupSpan,
  remapGroupItem,
  MIN_GROUP_SPAN,
  MIN_ITEM_DURATION,
  type GroupGesture,
} from './groupTiming';

const gesture = (mode: GroupGesture['mode'], start: number, end: number): GroupGesture =>
  ({ trackId: 'track_a', mode, start, end });

describe('previewGroupSpan', () => {
  it('shifts both edges by the same amount when moving', () => {
    expect(previewGroupSpan(gesture('move', 1000, 3000), 500)).toEqual({ start: 1500, end: 3500 });
  });

  it('stops a move at zero rather than pushing animations negative', () => {
    expect(previewGroupSpan(gesture('move', 400, 2000), -900)).toEqual({ start: 0, end: 1600 });
  });

  it('holds the far edge still when resizing', () => {
    expect(previewGroupSpan(gesture('resize-end', 1000, 3000), 800)).toEqual({ start: 1000, end: 3800 });
    expect(previewGroupSpan(gesture('resize-start', 1000, 3000), -600)).toEqual({ start: 400, end: 3000 });
  });

  it('refuses to collapse the span past the floor from either edge', () => {
    expect(previewGroupSpan(gesture('resize-end', 1000, 3000), -5000))
      .toEqual({ start: 1000, end: 1000 + MIN_GROUP_SPAN });
    expect(previewGroupSpan(gesture('resize-start', 1000, 3000), 5000))
      .toEqual({ start: 3000 - MIN_GROUP_SPAN, end: 3000 });
  });
});

describe('remapGroupItem', () => {
  const from = { start: 1000, end: 3000 };

  it('moves every clip by the same offset, preserving durations and gaps', () => {
    const to = { start: 1500, end: 3500 };
    expect(remapGroupItem({ start: 1000, end: 1400 }, from, to)).toEqual({ start: 1500, end: 1900 });
    expect(remapGroupItem({ start: 2200, end: 3000 }, from, to)).toEqual({ start: 2700, end: 3500 });
  });

  it('scales clips and the gaps between them proportionally on resize', () => {
    const to = { start: 1000, end: 5000 }; // 2x
    const first = remapGroupItem({ start: 1000, end: 1400 }, from, to);
    const second = remapGroupItem({ start: 2200, end: 3000 }, from, to);

    expect(first).toEqual({ start: 1000, end: 1800 });
    expect(second).toEqual({ start: 3400, end: 5000 });
    // The 800ms gap between them doubles along with the clips.
    expect(second.start - first.end).toBe(1600);
  });

  it('keeps the group anchored to the edge that did not move', () => {
    const to = { start: 2000, end: 3000 }; // dragged the left edge right
    expect(remapGroupItem({ start: 1000, end: 1400 }, from, to).start).toBe(2000);
    expect(remapGroupItem({ start: 2200, end: 3000 }, from, to).end).toBe(3000);
  });

  it('leaves point keyframes as points', () => {
    const to = { start: 1000, end: 5000 };
    const point = remapGroupItem({ start: 2000, end: 2000 }, from, to);
    expect(point.start).toBe(3000);
    expect(point.end).toBe(3000);
  });

  it('gives a heavily squeezed clip a usable minimum duration', () => {
    const to = { start: 1000, end: 1000 + MIN_GROUP_SPAN };
    const squeezed = remapGroupItem({ start: 1000, end: 1100 }, from, to);
    expect(squeezed.end - squeezed.start).toBeGreaterThanOrEqual(MIN_ITEM_DURATION);
  });

  it('never produces a negative start', () => {
    const to = { start: 0, end: 2000 };
    expect(remapGroupItem({ start: 1000, end: 1400 }, from, to).start).toBe(0);
  });
});

describe('previewGroupSpan on a group shorter than the floor', () => {
    /** 150ms wide, which is inside MIN_GROUP_SPAN. */
    const short = { trackId: 't', mode: 'resize-start', start: 1000, end: 1150 } as const;

    it('leaves the left edge where it is rather than throwing it backwards', () => {
        // Expressed as an absolute bound, the left edge pinned at 900 whatever
        // the pointer did — so nudging it right threw the group 100ms left and
        // stretched every animation inside it.
        expect(previewGroupSpan(short, 10)).toEqual({ start: 1000, end: 1150 });
        expect(previewGroupSpan(short, -10)).toEqual({ start: 990, end: 1150 });
    });

    it('leaves the right edge where it is on the same group', () => {
        const rightward = { ...short, mode: 'resize-end' } as const;

        expect(previewGroupSpan(rightward, -10)).toEqual({ start: 1000, end: 1150 });
        expect(previewGroupSpan(rightward, 10)).toEqual({ start: 1000, end: 1160 });
    });

    it('still holds a group wider than the floor to it', () => {
        const wide = { trackId: 't', mode: 'resize-start', start: 1000, end: 3000 } as const;

        expect(previewGroupSpan(wide, 5000)).toEqual({ start: 2750, end: 3000 });
        expect(previewGroupSpan({ ...wide, mode: 'resize-end' }, -5000))
            .toEqual({ start: 1000, end: 1250 });
    });
});

describe('a collapsed group with no span', () => {
    it('refuses to resize a cluster of keyframes at one instant', () => {
        // remapGroupTime divides by max(1, 0) and multiplies by 0, so every
        // point mapped onto the new start whatever the pointer did — a
        // translation wearing a resize's clothes, in a batch labelled
        // 'Retime N animations'.
        const degenerate = { trackId: 't', mode: 'resize-start', start: 3000, end: 3000 } as const;

        expect(previewGroupSpan(degenerate, -250)).toEqual({ start: 3000, end: 3000 });
        expect(previewGroupSpan(degenerate, 250)).toEqual({ start: 3000, end: 3000 });
        expect(previewGroupSpan({ ...degenerate, mode: 'resize-end' }, 250))
            .toEqual({ start: 3000, end: 3000 });
    });

    it('still lets one be moved', () => {
        const degenerate = { trackId: 't', mode: 'move', start: 3000, end: 3000 } as const;

        expect(previewGroupSpan(degenerate, 500)).toEqual({ start: 3500, end: 3500 });
    });
});
