/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

/** Floor on a collapsed group's span while scaling it, in ms. */
export const MIN_GROUP_SPAN = 250;
/** Floor on any single animation's duration after a group scale, in ms. */
export const MIN_ITEM_DURATION = 50;

/** A drag or resize acting on a whole collapsed track rather than one clip. */
export interface GroupGesture {
  trackId: string;
  mode: 'move' | 'resize-start' | 'resize-end';
  /** The group's span when the gesture began, which the remap measures from. */
  start: number;
  end: number;
}

export interface TimeSpan {
  start: number;
  end: number;
}

/**
 * The shortest this particular group may become.
 *
 * `MIN_GROUP_SPAN` normally, but never longer than the group already is —
 * the same rule, and the same reason, as `clipBounds.floorFor`. Stated as an
 * absolute bound instead, both edges inverted on a group shorter than the
 * floor: a track spanning 1000–1150 pinned its left edge at 900 whatever the
 * pointer did, so nudging that edge *right* threw the group 100ms left and
 * stretched every animation inside it.
 */
function floorFor(span: TimeSpan): number {
  return Math.min(MIN_GROUP_SPAN, Math.max(0, span.end - span.start));
}

/** Where the summary bar sits mid-gesture, given how far the pointer has moved. */
export function previewGroupSpan(gesture: GroupGesture, delta: number): TimeSpan {
  const { mode, start, end } = gesture;

  if (mode === 'move') {
    // Clamped so the earliest animation cannot be pushed before zero.
    const shift = Math.max(-start, delta);
    return { start: start + shift, end: end + shift };
  }

  // A span of zero has no ratio to scale by, so `remapGroupTime` maps every
  // point in it onto the new start — a translation wearing a resize's clothes.
  // The panel does not offer the handles for one; this refuses the gesture even
  // if something else asks for it.
  if (end <= start) return { start, end };

  const floor = floorFor(gesture);

  if (mode === 'resize-start') {
    return { start: Math.max(0, Math.min(start + delta, end - floor)), end };
  }

  return { start, end: Math.max(end + delta, start + floor) };
}

/**
 * Rescales one timestamp from the group's old span onto its new one, which is
 * what keeps the animations spaced the same way relative to each other: a move
 * shifts them all equally, a resize stretches the gaps along with the clips.
 */
export function remapGroupTime(time: number, from: TimeSpan, to: TimeSpan): number {
  const sourceSpan = Math.max(1, from.end - from.start);
  return to.start + (time - from.start) * ((to.end - to.start) / sourceSpan);
}

/**
 * The retimed bounds for one clip in a group being moved or scaled.
 * Point keyframes stay points; everything else keeps a usable duration.
 */
export function remapGroupItem(item: TimeSpan, from: TimeSpan, to: TimeSpan): TimeSpan {
  const isPoint = item.end <= item.start;
  const start = Math.max(0, remapGroupTime(item.start, from, to));
  let end = Math.max(start, remapGroupTime(item.end, from, to));
  if (!isPoint) end = Math.max(end, start + MIN_ITEM_DURATION);
  return { start, end };
}
