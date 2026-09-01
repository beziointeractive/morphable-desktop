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
 * Magnetic snapping for the timeline: clips and the playhead latch onto the
 * edges of other clips, the playhead, and the ends of the scene.
 *
 * The tolerance is expressed in pixels rather than milliseconds so the feel
 * stays the same at every zoom level — at 500% a clip should not grab an edge
 * that is visibly half a panel away.
 */

/** How close, in pixels, a moving edge must come to a target before it latches. */
export const SNAP_PIXEL_RADIUS = 8;

export type SnapTargetKind =
  | 'clip-start'
  | 'clip-end'
  | 'playhead'
  | 'scene-start'
  | 'scene-end';

export interface SnapTarget {
  time: number;
  kind: SnapTargetKind;
}

/** The part of a timeline item the snapper cares about. */
export interface SnapSpan {
  id: string;
  start: number;
  end: number;
}

export interface SnapCandidateInput {
  items: readonly SnapSpan[];
  /** Items carried by the gesture: their own edges are not targets for themselves. */
  excludeIds?: Iterable<string>;
  /** Omitted while the playhead is the thing being dragged. */
  playhead?: number | null;
  /** Scene length, so a clip can be lined up with the end of the scene. */
  sceneDuration?: number | null;
}

/**
 * Every time position a gesture may latch onto, deduplicated.
 *
 * Built once when a gesture starts rather than per frame: none of these move
 * while a clip is being dragged, and the list is read sixty times a second.
 */
export function collectSnapTargets({
  items,
  excludeIds,
  playhead,
  sceneDuration,
}: SnapCandidateInput): SnapTarget[] {
  const excluded = new Set(excludeIds ?? []);
  const seen = new Set<number>();
  const targets: SnapTarget[] = [];

  const add = (time: number, kind: SnapTargetKind) => {
    if (!Number.isFinite(time) || time < 0 || seen.has(time)) return;
    seen.add(time);
    targets.push({ time, kind });
  };

  add(0, 'scene-start');
  if (sceneDuration != null) add(sceneDuration, 'scene-end');
  if (playhead != null) add(playhead, 'playhead');

  for (const item of items) {
    if (excluded.has(item.id)) continue;
    add(item.start, 'clip-start');
    add(item.end, 'clip-end');
  }

  return targets;
}

export interface SnapResolution {
  /** Shift, in ms, to apply to the whole gesture. Zero when nothing caught. */
  delta: number;
  /** What the gesture landed on, or null when it only met the grid. */
  target: SnapTarget | null;
}

/** A resolution that came from an edge, so it always names what it caught. */
export interface EdgeSnapResolution extends SnapResolution {
  target: SnapTarget;
}

/**
 * The nearest target within reach of any moving edge.
 *
 * A gesture can present several edges — a clip being dragged offers both of
 * its ends — and whichever comes closest to a target wins, so a clip latches
 * by whichever end the user pushed against.
 */
export function findEdgeSnap(
  edges: readonly number[],
  targets: readonly SnapTarget[],
  toleranceMs: number,
): EdgeSnapResolution | null {
  if (toleranceMs <= 0) return null;

  let best: EdgeSnapResolution | null = null;
  let bestDistance = Infinity;

  for (const edge of edges) {
    for (const target of targets) {
      const distance = Math.abs(target.time - edge);
      // Ties keep the earlier candidate, so the edge the caller listed first
      // wins when a clip sits exactly between two targets.
      if (distance > toleranceMs || distance >= bestDistance) continue;
      bestDistance = distance;
      best = { delta: target.time - edge, target };
    }
  }

  return best;
}

export interface SnapRequest {
  /**
   * Positions the gesture is trying to place, in ms. The first is the anchor —
   * the edge the grid rounds — and every entry is offered to the edge snapper.
   */
  edges: readonly number[];
  /** Empty when edge snapping is off. */
  targets: readonly SnapTarget[];
  toleranceMs: number;
  /** Grid step in ms, or null when grid snapping is off. */
  gridInterval: number | null;
}

/**
 * Resolves a gesture's position against both snapping modes.
 *
 * Edges beat the grid whenever both could apply: a target the user can see on
 * screen is a better guess at their intent than one they can only count to.
 */
export function resolveSnap({ edges, targets, toleranceMs, gridInterval }: SnapRequest): SnapResolution {
  const edgeSnap = findEdgeSnap(edges, targets, toleranceMs);
  if (edgeSnap) return edgeSnap;

  if (gridInterval && gridInterval > 0 && edges.length > 0) {
    const anchor = edges[0];
    return { delta: Math.round(anchor / gridInterval) * gridInterval - anchor, target: null };
  }

  return { delta: 0, target: null };
}

/** The snap radius in ms, given how much time one pixel of track covers. */
export function snapToleranceMs(trackWidthPx: number, totalDuration: number): number {
  if (trackWidthPx <= 0) return 0;
  return (SNAP_PIXEL_RADIUS / trackWidthPx) * totalDuration;
}
