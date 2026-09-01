/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useEffect, useRef, useState, useMemo, memo, useCallback } from 'react';
import { useTimelineStore, type TimelineItem, type TimelineTrack } from '@/stores/timelineStore';
import type { SceneObject } from '@/engine/Types';
import { useRuntimeStore, useActiveScene } from '@/stores/runtimeStore';
import { useProjectStore } from '@/stores/projectStore';
import { useEditorStore } from '@/stores/editorStore';
import { AnimationContextMenu, ObjectContextMenu, openContextMenu } from '../shell/ContextMenu';
import { useEditContextProps } from '@/hooks/useEditContext';
import { useResizeObserver } from '@/hooks/useResizeObserver';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { Separator } from '@/components/ui/separator';
import { ScrollArea, ScrollBar } from '@/components/ui/scroll-area';
import {
  Play,
  Pause,
  Square,
  ZoomIn,
  ZoomOut,
  Repeat,
  Magnet,
  BetweenVerticalEnd,
  ChevronRight,
  ChevronDown,
  Layers,
  Lock,
  Unlock,
  SquareDashed,
} from 'lucide-react';
import { SearchInput } from '@/components/ui/search-input';
import { formatTime } from '@/lib/core/utils';
import { isPointSpan } from '@/lib/animation/animationTiming';
import { cn } from '@/lib/core/utils';
import { getAnimationMetadata } from '@/lib/animation/animationMetadata';
import { LANE_HEIGHT, assignLanes, laneCount, laneFromDrag, laneOnDrop, type LaneSpan } from '@/lib/timeline/timelineLanes';
import { useHistoryStore } from '@/stores/historyStore';
import { UpdatePropertyCommand, DISCRETE_EDIT } from '@/engine/commands/UpdatePropertyCommand';
import { UpdateAnimationCommand } from '@/engine/commands/DeleteAnimationCommand';
import { BatchCommand, type Command } from '@/engine/Command';
import { getDescendantIds } from '@/lib/scene/objectHierarchy';
import {
  previewGroupSpan,
  remapGroupItem,
  type GroupGesture,
} from '@/lib/animation/groupTiming';
import { buildTimelineRows, filterTimelineRows, type TimelineRow } from '@/lib/timeline/timelineRows';
import { clampClipEnd, clampClipStart, resolveClipEdge } from '@/lib/spatial/clipBounds';
import { snapTimeToFrame } from '@/lib/timeline/frameGrid';
import { labelAnchor, labelDecimals, tickScale, type LabelAnchor } from '@/lib/timeline/timelineTicks';
import { MS_PER_SECOND, TIMELINE_MAX_ZOOM, TIMELINE_MIN_ZOOM, TIMELINE_ZOOM_STEP } from '@/lib/core/constants';
import { movedMediaWindow } from '@/lib/timeline/mediaTiming';
import { showsAnimations } from '@/lib/core/editorMode';
import { useEscapeClaim } from '@/hooks/useEscapeClaim';
import { useAudioWaveform } from '@/hooks/useAudioWaveform';
import {
  collectSnapTargets,
  findEdgeSnap,
  resolveSnap,
  snapToleranceMs,
  type SnapTarget,
} from '@/lib/timeline/timelineSnap';

/** Guide colour for a latched edge, warm so it never reads as the playhead. */
const SNAP_GUIDE_ACCENT = '#f2b23c';
/** Single accent for every time-position affordance: playhead, ruler handle, active toggles. */
const PLAYHEAD_ACCENT = '#5297ff';
const RULER_HEIGHT = 28;
/** Width of the sticky track-label column (`w-48`) the ruler scrolls underneath. */
const TRACK_LABEL_WIDTH_PX = 192;
/** Past this, a ruler label reads better in minutes than in seconds. */
const MINUTES_LABEL_FROM_MS = 60_000;

/**
 * A ruler label for a moment.
 *
 * Seconds while they stay short enough to read, minutes past that: on a
 * five-minute timeline "180s" is a number the reader has to divide, and the
 * ladder now reaches cadences where that is the common case.
 *
 * `labelMs` is the cadence the labels are drawn at, and it decides how many
 * decimals the label needs. Rounding every label to a whole second — which is
 * what this did — printed the same number for every tick of a sub-second
 * cadence: a screenful of "0s 0s 1s 1s 1s 1s 2s" with no way to tell one mark
 * from the next.
 */
function formatTickLabel(timeMs: number, labelMs: number): string {
  if (timeMs < MINUTES_LABEL_FROM_MS) {
    return `${(timeMs / MS_PER_SECOND).toFixed(labelDecimals(labelMs))}s`;
  }

  const totalSeconds = Math.round(timeMs / 1000);
  const seconds = totalSeconds % 60;
  return seconds === 0
    ? `${totalSeconds / 60}m`
    : `${Math.floor(totalSeconds / 60)}m${String(seconds).padStart(2, '0')}`;
}
/** Width of the sticky track-label column (`w-48`), in px. */
const TRACK_LABEL_WIDTH = 192;
/** How close to a viewport edge a playhead drag must get before auto-scroll kicks in. */
const EDGE_SCROLL_ZONE = 48;
/** Peak auto-scroll speed, in px per animation frame. */
const EDGE_SCROLL_MAX_SPEED = 20;

/** How a label is shifted so it is not clipped against either panel wall. */
const LABEL_TRANSFORM: Record<LabelAnchor, string> = {
  start: 'translateX(0)',
  middle: 'translateX(-50%)',
  end: 'translateX(-100%)',
};

/**
 * How many extra ticks are drawn past either wall of the visible window, so a
 * scroll step lands on already-mounted marks instead of freshly mounting the
 * row it reveals.
 */
const RULER_TICK_OVERSCAN = 8;

/**
 * The time ruler: labelled marks, and the minor ticks between them.
 *
 * Two properties carry the fluidity, and both are the standard answer — every
 * canvas timeline (animation-timeline-control, gravity-ui) windows its marks
 * to the visible range and recomputes from the zoom state in the same commit:
 *
 * - **Only the visible window is rendered.** The ruler used to draw every tick
 *   across the whole scaled content width — up to the two-thousand-mark
 *   budget, the great majority of them scrolled out of view — and rebuilt the
 *   entire row on each zoom step. A long timeline spent its zoom gesture
 *   reconciling thousands of off-screen divs, and the ruler trailed the tracks.
 *   Now the tick indices that intersect the viewport are derived from
 *   `scrollLeftPx` and the cadence, and only those mount; the count is bounded
 *   by the window's width in pixels, not by the timeline's length in time.
 * - **The width is derived, not measured.** Waiting for a ResizeObserver to
 *   report the scaled width put every tick one frame behind the zoom, which at
 *   sixty wheel ticks a second is the lag that was being felt. The wrapper's
 *   width is a pure function of the viewport, the duration and the zoom, so
 *   the cadence is recomputed from the same state change that resized the
 *   tracks and the ruler never repaints a stale scale.
 */
const TimeRuler = memo(({ duration, totalDuration, fps, cellWidthPx, scrollLeftPx, visibleWidthPx }: {
  duration: number;
  totalDuration: number;
  /** Project rate, so the finest marks are the instants the playhead can hold. */
  fps: number;
  /** The ruler cell's own laid-out width: content width less the label column. */
  cellWidthPx: number;
  /** How far into the content the viewport is scrolled, in pixels. */
  scrollLeftPx: number;
  /** How much of the ruler cell the viewport shows, in pixels. */
  visibleWidthPx: number;
}) => {
  const intervals = useMemo(() => {
    if (!(cellWidthPx > 0) || !(visibleWidthPx > 0)) return null;

    // Zoomed in far enough, the ruler marks frames rather than round times: a
    // mark the playhead cannot stop on is a mark that lies about where a moment
    // is. `tickScale` only takes the offer when a frame is wide enough to draw.
    const frameMs = fps > 0 ? MS_PER_SECOND / fps : 0;
    const { tickMs, labelMs, labelEvery, count } = tickScale(totalDuration, cellWidthPx, frameMs);
    if (count <= 0) return null;

    const tickPx = (tickMs / totalDuration) * cellWidthPx;
    if (!(tickPx > 0)) return null;

    const first = Math.max(0, Math.floor(scrollLeftPx / tickPx) - RULER_TICK_OVERSCAN);
    const last = Math.min(count - 1, Math.ceil((scrollLeftPx + visibleWidthPx) / tickPx) + RULER_TICK_OVERSCAN);
    if (first > last) return null;

    return Array.from({ length: last - first + 1 }, (_, idx) => {
      const i = first + idx;
      const time = i * tickMs;
      const fraction = time / totalDuration;
      // Counted in ticks, not `time % labelMs`: a frame is 50/3 ms at 60fps, so
      // the modulo never comes out zero and nothing gets labelled at all.
      const isLabelled = i % labelEvery === 0;
      const isExtended = time > duration;

      return (
        <div
          key={i}
          // -translate-x-1/2 for the same reason the playhead line carries it:
          // the tick is a 1px box laid out from its left edge, so at `left: X%`
          // it covers [X, X+1] while the playhead covers [X-0.5, X+0.5]. Every
          // tick then sat half a pixel right of the time it marked, which the
          // display rounds up to a whole one — enough for the playhead to read
          // as leaning off the tick it is parked on.
          className="absolute bottom-0 flex flex-col items-center -translate-x-1/2"
          style={{ left: `${fraction * 100}%` }}
        >
          {isLabelled && (
            <span
              className={cn(
                "absolute bottom-[11px] left-0 whitespace-nowrap text-[10px] leading-none tabular-nums",
                isExtended ? "text-muted-foreground/40" : "text-muted-foreground"
              )}
              style={{ transform: LABEL_TRANSFORM[labelAnchor(fraction)] }}
            >
              {formatTickLabel(time, labelMs)}
            </span>
          )}
          {/* Ticks hang off the baseline: long on a labelled one, short between. */}
          <div className={cn(
            "w-px",
            isLabelled ? "h-2" : "h-1",
            isExtended ? "bg-foreground/10" : isLabelled ? "bg-foreground/30" : "bg-foreground/15"
          )} />
        </div>
      );
    });
  }, [duration, totalDuration, cellWidthPx, scrollLeftPx, visibleWidthPx, fps]);

  const extendedStartPercent = (duration / totalDuration) * 100;

  return (
    <div
      // h-full, not a hard RULER_HEIGHT: the header row's bottom border eats a
      // pixel of its content box, and a fixed height would push the ticks that
      // last pixel past the sticky label column and into the track area.
      className="sticky top-0 z-10 h-full select-none overflow-visible bg-background"
    >
      {totalDuration > duration && (
        <div
          className="absolute inset-y-0 right-0 bg-foreground/[0.03] pointer-events-none"
          style={{ left: `${extendedStartPercent}%` }}
        />
      )}
      {intervals}
    </div>
  );
});

/**
 * The min/max polygon of a media clip's source, drawn behind the clip's icon.
 *
 * Audio and video both: decodeAudioData decodes whatever audio track the
 * container carries, and a video with no decodable audio track simply produces
 * no peaks and renders nothing. Peaks are computed once per source (a fine
 * min/max reduction; the decoded audio is dropped right after) and every
 * zoom or resize reduces *from that reduction* — the render path never touches
 * the worker or the decoded audio again. The path string is memoized per
 * peaks array, so a re-render that did not change the clip's shape costs
 * nothing, and one SVG path carries the whole polygon.
 */
const WaveformInClip = memo(({ src, durationMs, zoom, colorClass }: {
  src: string;
  durationMs: number;
  zoom: number;
  colorClass?: string;
}) => {
  const { peaks } = useAudioWaveform(src, durationMs, zoom);

  const pathD = useMemo(() => {
    if (!peaks) return null;
    const count = Math.min(peaks.minPeaks.length, peaks.maxPeaks.length);
    if (count === 0) return null;

    const step = 100 / count;
    const y = (v: number) => (50 - v * 50).toFixed(2);
    let d = '';
    // Left to right along the maxima, then right to left along the minima; the
    // staircase verticals come for free from consecutive buckets' line segments.
    for (let i = 0; i < count; i++) {
      const x0 = (i * step).toFixed(2);
      const x1 = ((i + 1) * step).toFixed(2);
      d += `${i === 0 ? 'M' : 'L'}${x0},${y(peaks.maxPeaks[i])} L${x1},${y(peaks.maxPeaks[i])} `;
    }
    for (let i = count - 1; i >= 0; i--) {
      const x0 = (i * step).toFixed(2);
      const x1 = ((i + 1) * step).toFixed(2);
      d += `L${x0},${y(peaks.minPeaks[i])} L${x1},${y(peaks.minPeaks[i])} `;
    }
    return `${d}Z`;
  }, [peaks]);

  if (!pathD) return null;

  return (
    <svg
      className={cn('absolute inset-0 h-full w-full', colorClass)}
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path d={pathD} fill="currentColor" fillOpacity={0.25} />
    </svg>
  );
});

const TrackItemInLane = memo(({
  item,
  lane,
  totalDuration,
  selectedItemId,
  selectedItemIds,
  isDragging,
  isResizing,
  dragDelta,
  resizeStartDelta,
  resizeEndDelta,
  draggingItem,
  draggingItemIds,
  resizingItem,
  resizeEdge,
  onMouseDown,
  onClick,
  onResizeStart,
  onContextMenu,
  primaryType,
}: {
  item: TimelineItem;
  lane: number;
  totalDuration: number;
  selectedItemId: string | null;
  selectedItemIds: string[];
  isDragging: boolean;
  isResizing: boolean;
  dragDelta: number;
  resizeStartDelta: number;
  resizeEndDelta: number;
  draggingItem: string | null;
  draggingItemIds: string[];
  resizingItem: string | null;
  resizeEdge: 'start' | 'end' | null;
  onMouseDown: (e: React.MouseEvent, id: string) => void;
  onClick: (e: React.MouseEvent, id: string) => void;
  onResizeStart: (e: React.MouseEvent, id: string, edge: 'start' | 'end') => void;
  onContextMenu: (e: React.MouseEvent, item: TimelineItem) => void;
  primaryType?: string;
}) => {
  let itemStart = item.start;
  let itemEnd = item.end;

  const isThisItemDragging = isDragging && (draggingItem === item.id || draggingItemIds.includes(item.id));
  const isSelected = selectedItemId === item.id || selectedItemIds.includes(item.id);

  if (isThisItemDragging) {
    const durationOrig = item.end - item.start;
    itemStart = Math.max(0, item.start + dragDelta);
    itemEnd = itemStart + durationOrig;
  }

  if (isResizing && resizingItem === item.id) {
    // Through the same clamps the commit uses. Typed out here instead, the bar
    // drew a bound rather than the pointer: for a clip already shorter than the
    // floor, `item.end - 100` won at a delta of zero, so pressing the left
    // handle jumped the bar backwards before it had been dragged anywhere.
    if (resizeEdge === 'start') {
      itemStart = clampClipStart(item, item.start + resizeStartDelta);
    } else if (resizeEdge === 'end') {
      itemEnd = clampClipEnd(item, item.end + resizeEndDelta);
    }
  }

  const left = (itemStart / totalDuration) * 100;
  const width = ((itemEnd - itemStart) / totalDuration) * 100;
  const laneTop = lane * LANE_HEIGHT;

  const isPointKeyframe = isPointSpan(item);

  const animObj = item.data?.anim || item.data;
  const meta = getAnimationMetadata(animObj, primaryType);
  const Icon = meta.Icon;

  // Media clips — audio and video — draw their source's waveform behind the
  // icon, and carry no text label: a file name across a full-width clip hides
  // the peaks it is there to show. The clip's `title` still names the file on
  // hover. Both selectors return primitives, so the clip memo holds through
  // the panel's per-frame store churn — re-rendering only when the source,
  // the span or the zoom actually moved.
  const isMediaClip = item.data?.mediaType === 'audio' || item.data?.mediaType === 'video';
  const zoom = useTimelineStore(s => s.zoom);
  const mediaSrc = useRuntimeStore(s =>
    isMediaClip && item.data?.objectId
      ? s.runtime?.getObject(item.data.objectId)?.props.src
      : undefined
  );

  if (isPointKeyframe) {
    return (
      <div
        className={cn(
          'absolute h-4 w-4 cursor-move group shadow-md transition-transform hover:scale-125',
          meta.solidBgColor,
          meta.solidBorderColor,
          isSelected && 'ring-2 ring-primary z-30 border-white',
          isThisItemDragging && 'opacity-70'
        )}
        style={{
          left: `${left}%`,
          marginLeft: '-8px',
          top: `${laneTop + 16}px`,
          transform: 'rotate(45deg)',
          zIndex: isSelected ? 8 : 6,
        }}
        title={`${meta.label} (${(itemStart / 1000).toFixed(2)}s)`}
        onMouseDown={(e) => onMouseDown(e, item.id)}
        onClick={(e) => onClick(e, item.id)}
        onContextMenu={(e) => onContextMenu(e, item)}
      />
    );
  }

  return (
    <div
      className={cn(
        'absolute h-10 cursor-move rounded-md border-2 transition-colors group flex items-center overflow-hidden select-none shadow-sm',
        meta.trackBgColor,
        meta.trackBorderColor,
        isSelected && 'border-primary ring-1 ring-primary/20 z-5',
        isThisItemDragging && 'opacity-70 border-primary/50',
        (isResizing && resizingItem === item.id) && 'opacity-70 border-primary/50'
      )}
      style={{
        left: `${left}%`,
        width: `${width}%`,
        top: `${laneTop + 4}px`,
      }}
      onMouseDown={(e) => onMouseDown(e, item.id)}
      onClick={(e) => onClick(e, item.id)}
      onContextMenu={(e) => onContextMenu(e, item)}
      title={meta.label}
    >
      <div
        className="resize-handle absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-primary/50 opacity-0 group-hover:opacity-100 transition-opacity z-10"
        onMouseDown={(e) => onResizeStart(e, item.id, 'start')}
        onClick={(e) => e.stopPropagation()}
      />

      {isMediaClip && mediaSrc && (
        <WaveformInClip
          src={mediaSrc}
          durationMs={Math.max(0, itemEnd - itemStart)}
          zoom={zoom}
          colorClass={meta.trackTextColor}
        />
      )}

      <div className={cn(
        'flex h-full items-center gap-1.5 px-2 text-xs font-medium truncate pointer-events-none min-w-0',
        isMediaClip && 'justify-center'
      )}>
        <Icon className={cn("w-4 h-4 shrink-0", meta.trackTextColor)} />
        {!isMediaClip && (
          <span className={cn("truncate font-medium text-xs", meta.trackTextColor)}>
            {meta.label}
          </span>
        )}
      </div>

      <div
        className="resize-handle absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-primary/50 opacity-0 group-hover:opacity-100 transition-opacity z-10"
        onMouseDown={(e) => onResizeStart(e, item.id, 'end')}
        onClick={(e) => e.stopPropagation()}
      />
    </div>
  );
});

/**
 * The vertical half of a clip drag, while it is in flight.
 *
 * Held apart from the horizontal delta because it is not a delta: a lane is a
 * row the pointer is over, and the clip either is on it or is not.
 */
interface LaneDrag {
  itemId: string;
  objectId: string;
  /** Lane the pointer is over now. */
  lane: number;
  /** Lane it started on, so a drop that changed nothing commits nothing. */
  from: number;
  /**
   * Lanes the track had when the gesture began.
   *
   * One more than this is offered, so there is always an empty lane to drop
   * into; held for the whole gesture so the rows below do not shuffle every
   * time the packer's answer changes under the pointer.
   */
  floor: number;
  /** Where every other clip on the track sat when the gesture began. */
  frozen: ReadonlyMap<string, number>;
  /**
   * The same track as the packer sees it, frozen alongside the lanes.
   *
   * Kept so the lane under the pointer can be run past the packer before it is
   * drawn, rather than drawn as asked and contested only on release.
   */
  spans: readonly LaneSpan[];
}

/**
 * The track exactly as it was when the clip was picked up, bar the clip itself.
 *
 * Nothing but what is under the pointer moves during a gesture. Re-packing
 * live meant a clip carried onto an occupied lane shoved its neighbour aside
 * mid-drag, and a track that rearranges under your hand is impossible to aim
 * in. The whole track settles once, when the drag is let go.
 */
function frozenLanes(items: TimelineItem[], dragging: LaneDrag): Map<string, number> {
  const lanes = new Map<string, number>();
  for (const item of items) {
    lanes.set(item.id, item.id === dragging.itemId
      ? dragging.lane
      : dragging.frozen.get(item.id) ?? 0);
  }
  return lanes;
}

/** A timeline item as the lane packer wants to see it. */
function toLaneSpan(item: TimelineItem): LaneSpan {
  return {
    id: item.id,
    start: item.start,
    end: item.end,
    // Read off the live animation the sync hands through, which is where a
    // lane the user dropped a clip on is stored. Media clips are projections of
    // their object and have nowhere to keep one, so they always pack.
    lane: item.data?.anim?.lane,
    point: isPointSpan(item),
  };
}

/** Everything a row needs to draw itself, computed once and shared with the label column. */
interface TrackLayout {
  track: TimelineTrack;
  trackItems: TimelineItem[];
  laneMap: Map<string, number>;
  numLanes: number;
  /** A lone animation has nothing to summarise, so its chevron is disabled. */
  isCollapsible: boolean;
  collapsed: boolean;
  height: number;
  /** How many groups this row sits inside, for indenting its label. */
  depth: number;
  /** True for the row of a group object, which holds the whole group's motion. */
  isGroup: boolean;
}

/**
 * Lays out one row per visible object.
 *
 * A group's chevron folds the rows beneath it; every other object's folds its
 * own animation lanes into a single summary bar. Same control, and in both
 * cases it means "show me less of this".
 */
function buildTrackLayouts(
  rows: TimelineRow[],
  tracks: TimelineTrack[],
  items: TimelineItem[],
  laneDrag: LaneDrag | null,
  objects: SceneObject[],
): TrackLayout[] {
  const trackByObject = new Map(tracks.map((track) => [track.objectId, track]));
  const itemsByObjectId = new Map<string, TimelineItem[]>();
  for (const item of items) {
    const oid = item.data?.objectId;
    if (!oid) continue;
    let list = itemsByObjectId.get(oid);
    if (!list) {
      list = [];
      itemsByObjectId.set(oid, list);
    }
    list.push(item);
  }

  return rows.flatMap(({ obj, depth }) => {
    const track = trackByObject.get(obj.id);
    if (!track) return [];

    const isGroup = obj.type === 'group';
    let trackItems: TimelineItem[];
    if (isGroup && track.collapsed) {
      const memberIds = new Set([obj.id, ...getDescendantIds(objects, obj.id)]);
      trackItems = items.filter(item => item.data?.objectId && memberIds.has(item.data.objectId));
    } else {
      trackItems = itemsByObjectId.get(obj.id) ?? [];
    }

    const dragging = laneDrag?.objectId === obj.id ? laneDrag : null;
    const laneMap = dragging
      ? frozenLanes(trackItems, dragging)
      : assignLanes(trackItems.map(toLaneSpan));
    const numLanes = Math.max(laneCount(laneMap), dragging ? dragging.floor + 1 : 0);
    const isCollapsible = isGroup || trackItems.length > 1;
    const collapsed = isCollapsible && (track.collapsed ?? false);

    return [{
      track,
      trackItems,
      laneMap,
      numLanes,
      isCollapsible,
      collapsed,
      height: (!collapsed) ? Math.max(1, numLanes) * LANE_HEIGHT : LANE_HEIGHT,
      depth,
      isGroup,
    }];
  });
}

/**
 * Stand-in row shown while a track is collapsed. It spans from the first
 * animation's start to the last one's end, and drags and resizes like a clip:
 * the animations underneath are retimed to match.
 */
const CollapsedTrackSummary = memo(({ trackId, items, totalDuration, preview, isGesturing, onExpand, onGestureStart }: {
  trackId: string;
  items: TimelineItem[];
  totalDuration: number;
  preview: { start: number; end: number } | null;
  isGesturing: boolean;
  onExpand: () => void;
  onGestureStart: (e: React.MouseEvent, trackId: string, mode: GroupGesture['mode'], start: number, end: number) => void;
}) => {
  const baseStart = Math.min(...items.map((i) => i.start));
  const baseEnd = Math.max(...items.map((i) => i.end));
  const start = preview ? preview.start : baseStart;
  const end = preview ? preview.end : baseEnd;
  const span = Math.max(1, end - start);

  // A group whose animations all sit at one instant has no span to scale, so
  // every point would map to the new start and an edge drag would silently
  // translate the cluster instead of stretching it. Both 8px handles also
  // occupy the same pixel on a bar one millisecond wide, so there is no way to
  // tell which one is being grabbed. It can still be moved, and double-click
  // still expands it.
  //
  // Read off the base span rather than the previewed one, so the handles cannot
  // disappear from under a gesture already in flight.
  const scalable = baseEnd > baseStart;

  return (
    <div
      className={cn(
        'absolute top-1 h-10 group flex items-center gap-1.5 overflow-hidden rounded-md border border-border bg-muted/70 px-2 cursor-move select-none transition-colors hover:bg-muted',
        isGesturing && 'opacity-70 border-primary/50'
      )}
      style={{
        left: `${(start / totalDuration) * 100}%`,
        width: `${(span / totalDuration) * 100}%`,
      }}
      onMouseDown={(e) => {
        const target = e.target as HTMLElement;
        if (target.classList.contains('resize-handle')) return;
        onGestureStart(e, trackId, 'move', baseStart, baseEnd);
      }}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onExpand();
      }}
      title={`${items.length} animations, ${(start / 1000).toFixed(2)}s to ${(end / 1000).toFixed(2)}s. Drag to move${scalable ? ', drag an edge to retime' : ''}, double-click to expand.`}
    >
      {scalable && (
        <div
          className="resize-handle absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-primary/50 opacity-0 group-hover:opacity-100 transition-opacity z-10"
          onMouseDown={(e) => onGestureStart(e, trackId, 'resize-start', baseStart, baseEnd)}
        />
      )}

      <Layers className={cn('h-3.5 w-3.5 shrink-0 pointer-events-none', ICON_TONE)} />
      <span className="truncate text-[11px] text-muted-foreground pointer-events-none">
        {items.length} animations
      </span>

      {scalable && (
        <div
          className="resize-handle absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-primary/50 opacity-0 group-hover:opacity-100 transition-opacity z-10"
          onMouseDown={(e) => onGestureStart(e, trackId, 'resize-end', baseStart, baseEnd)}
        />
      )}
    </div>
  );
});

const TimelineTracks = memo(({
  trackLayouts,
  objects,
  duration,
  totalDuration,
  selectedItemId,
  selectedItemIds,
  isDragging,
  isResizing,
  dragDelta,
  resizeStartDelta,
  resizeEndDelta,
  draggingItem,
  draggingItemIds,
  resizingItem,
  resizeEdge,
  onItemMouseDown,
  onItemClick,
  onResizeStart,
  onSeek,
  onBackgroundMouseDown,
  onSetCollapsed,
  groupGesture,
  groupDelta,
  onGroupGestureStart,
  onTrackContextMenu,
  onItemContextMenu,
  timelineRef,
}: {
  trackLayouts: TrackLayout[];
  objects: SceneObject[];
  duration: number;
  totalDuration: number;
  selectedItemId: string | null;
  selectedItemIds: string[];
  isDragging: boolean;
  isResizing: boolean;
  dragDelta: number;
  resizeStartDelta: number;
  resizeEndDelta: number;
  draggingItem: string | null;
  draggingItemIds: string[];
  resizingItem: string | null;
  resizeEdge: 'start' | 'end' | null;
  onItemMouseDown: (e: React.MouseEvent, id: string) => void;
  onItemClick: (e: React.MouseEvent, id: string) => void;
  onResizeStart: (e: React.MouseEvent, id: string, edge: 'start' | 'end') => void;
  onSeek: (e: React.MouseEvent<HTMLDivElement>) => void;
  onSetCollapsed: (trackId: string, collapsed: boolean) => void;
  groupGesture: GroupGesture | null;
  groupDelta: number;
  onGroupGestureStart: (e: React.MouseEvent, trackId: string, mode: GroupGesture['mode'], start: number, end: number) => void;
  onTrackContextMenu: (e: React.MouseEvent, objectId: string) => void;
  onItemContextMenu: (e: React.MouseEvent, item: TimelineItem) => void;
  onBackgroundMouseDown: () => void;
  timelineRef: React.RefObject<HTMLDivElement | null>;
}) => {
  const objectsMap = useMemo(() => new Map((objects || []).map(o => [o.id, o])), [objects]);

  const extendedStartPercent = (duration / totalDuration) * 100;

  return (
    <div
      ref={timelineRef}
      className="relative cursor-pointer"
      onMouseDown={onBackgroundMouseDown}
      onClick={onSeek}
      style={{
        // One hairline column per second, so clips read against the ruler
        // without needing a border on every row.
        backgroundImage:
          'linear-gradient(90deg, color-mix(in oklch, hsl(var(--foreground)) 10%, transparent) 1px, transparent 0)',
        backgroundSize: `${(1000 / totalDuration) * 100}% 100%`,
        // Pulled back half a pixel so the hairline straddles the second rather
        // than starting on it, which is where the ruler ticks and the playhead
        // line both sit. Without it the body grid leans right of both.
        backgroundPosition: '-0.5px 0',
      }}
    >
      {totalDuration > duration && (
        <div
          className="absolute top-0 bottom-0 right-0 bg-foreground/[0.035] border-l border-dashed border-border pointer-events-none z-10"
          style={{ left: `${extendedStartPercent}%` }}
        />
      )}
      {trackLayouts.map(({ track, trackItems, laneMap, numLanes, collapsed, height }) => {
        const obj = objectsMap.get(track.objectId);
        const primaryType = obj?.type;
        return (
          <div
            key={track.id}
            className="relative border-b border-border/40"
            style={{
              height: `${height}px`,
              pointerEvents: track.locked ? 'none' : 'auto',
            }}
            onContextMenu={(e) => onTrackContextMenu(e, track.objectId)}
          >
            {!collapsed && Array.from({ length: numLanes }).map((_, laneIdx) => (
              <div
                key={laneIdx}
                className={cn(
                  "absolute left-0 right-0 h-12 pointer-events-none",
                  laneIdx > 0 && "border-t border-border/25"
                )}
                style={{ top: `${laneIdx * LANE_HEIGHT}px` }}
              />
            ))}

            {collapsed ? (
              <CollapsedTrackSummary
                trackId={track.id}
                items={trackItems}
                totalDuration={totalDuration}
                preview={groupGesture?.trackId === track.id ? previewGroupSpan(groupGesture, groupDelta) : null}
                isGesturing={groupGesture?.trackId === track.id}
                onExpand={() => onSetCollapsed(track.id, false)}
                onGestureStart={onGroupGestureStart}
              />
            ) : trackItems.map((item) => {
              const lane = laneMap.get(item.id) ?? 0;
              return (
                <TrackItemInLane
                  key={item.id}
                  item={item}
                  lane={lane}
                  totalDuration={totalDuration}
                  selectedItemId={selectedItemId}
                  selectedItemIds={selectedItemIds}
                  isDragging={isDragging}
                  isResizing={isResizing}
                  dragDelta={dragDelta}
                  resizeStartDelta={resizeStartDelta}
                  resizeEndDelta={resizeEndDelta}
                  draggingItem={draggingItem}
                  draggingItemIds={draggingItemIds}
                  resizingItem={resizingItem}
                  resizeEdge={resizeEdge}
                  onMouseDown={onItemMouseDown}
                  onClick={onItemClick}
                  onResizeStart={onResizeStart}
                  onContextMenu={onItemContextMenu}
                  primaryType={primaryType}
                />
              );
            })}
          </div>
        );
      })}
    </div>
  );
});

const PlayheadHandle = memo(({ totalDuration, onMouseDown }: {
  totalDuration: number;
  onMouseDown: (e: React.MouseEvent) => void;
}) => {
  const currentTime = useTimelineStore((s) => s.currentTime);
  return (
    <div
      className="absolute inset-y-0 pointer-events-none z-10"
      style={{ left: `${(currentTime / totalDuration) * 100}%` }}
    >
      {/* Marker sits on the ruler baseline rather than floating above it.
          Centred by transform rather than a hardcoded half-width, so it stays
          on the guide line if the glyph ever changes size. */}
      <div
        className="absolute bottom-0 left-0 -translate-x-1/2 cursor-ew-resize select-none"
        style={{ pointerEvents: 'auto' }}
        onMouseDown={onMouseDown}
      >
        <svg width="13" height="15" viewBox="0 0 13 15" fill="none">
          <path
            d="M1.5 0H11.5C12.3284 0 13 0.671573 13 1.5V8.5L6.5 15L0 8.5V1.5C0 0.671573 0.671573 0 1.5 0Z"
            fill={PLAYHEAD_ACCENT}
          />
        </svg>
      </div>
    </div>
  );
});

const PlayheadLine = memo(({ totalDuration }: { totalDuration: number }) => {
  const currentTime = useTimelineStore((s) => s.currentTime);
  return (
    <div
      // -translate-x-1/2 centres the hairline on the time position; without it
      // the line sits a whole pixel to the right of the handle above it.
      className="absolute top-0 bottom-0 w-px -translate-x-1/2 pointer-events-none z-10"
      style={{
        left: `${(currentTime / totalDuration) * 100}%`,
        backgroundColor: PLAYHEAD_ACCENT,
      }}
    />
  );
});

/**
 * Marks what a live gesture has latched onto, so a clip that stops short of
 * the pointer visibly stopped on an edge rather than by chance.
 */
const SnapGuideLine = memo(({ time, totalDuration }: { time: number; totalDuration: number }) => (
  <div
    className="absolute top-0 bottom-0 -translate-x-1/2 border-l border-dashed pointer-events-none z-20"
    style={{
      left: `${(time / totalDuration) * 100}%`,
      borderColor: SNAP_GUIDE_ACCENT,
    }}
  />
));

/**
 * Icon tone for the timeline chrome: a step below full-contrast text, so glyphs
 * never read as pure white on dark or pure black on light.
 *
 * Each rule is spelled out for both themes because the ghost button variant
 * carries a dark-only `dark:text-accent-foreground` (near-white). A plain
 * `text-*` is a different tailwind-merge key, so it does not displace that rule
 * and loses to it in dark mode; the `dark:` counterparts here do displace it.
 */
const ICON_TONE = 'text-foreground/60 dark:text-foreground/60';
const ICON_TONE_HOVER = 'hover:text-foreground/90 dark:hover:text-foreground/90';

/** Flat 22px icon button: reads as an app control rather than a web button. */
const TOOL_BTN = cn('h-[22px] w-[22px] rounded-[4px] hover:bg-foreground/[0.07]', ICON_TONE, ICON_TONE_HOVER);
const TOOL_BTN_ACTIVE = 'bg-[#5297ff]/15 text-[#5297ff] dark:text-[#5297ff] hover:bg-[#5297ff]/20 hover:text-[#5297ff] dark:hover:text-[#5297ff]';

/**
 * Transport glyphs are solid shapes, the way a hardware transport is, rather
 * than the hollow outlines Lucide draws by default. Dropping the stroke keeps
 * the filled form clean at 14px, where a 2px outline would close up the gap
 * between the pause bars.
 */
const SOLID_GLYPH = { fill: 'currentColor', strokeWidth: 0 } as const;
/**
 * Skip glyphs, drawn here rather than taken from the icon set.
 *
 * The set draws the end bar as a zero-area path (`M21 4v16`) that a fill cannot
 * paint, so making its glyph solid takes a stroke — and that same stroke then
 * outlines the triangle beside it, haloing a shape that is already filled. Two
 * closed shapes with no stroke at all leave nothing to mismatch.
 *
 * The triangle keeps the icon set's own path (lucide, ISC) so it stays the same
 * silhouette as the play glyph next to it; only the bar is redrawn, as a filled
 * rect occupying the 2px the stroked version covered.
 */
const SkipGlyph = memo(({ direction, className }: {
  direction: 'back' | 'forward';
  className?: string;
}) => (
  <svg
    viewBox="0 0 24 24"
    fill="currentColor"
    stroke="none"
    className={className}
    aria-hidden="true"
  >
    <g transform={direction === 'back' ? 'translate(24,0) scale(-1,1)' : undefined}>
      <path d="M6.029 4.285A2 2 0 0 0 3 6v12a2 2 0 0 0 3.029 1.715l9.997-5.998a2 2 0 0 0 .003-3.432z" />
      <rect x="20" y="4" width="2" height="16" rx="1" />
    </g>
  </svg>
));

const CurrentTimeDisplay = memo(() => {
  const currentTime = useTimelineStore((s) => s.currentTime);
  return (
    <span className="tabular-nums text-foreground">
      {formatTime(currentTime)}
    </span>
  );
});

/** The name a timeline row goes by, which is what the label column reads. */
function trackObjectLabel(obj: SceneObject): string {
  return obj.props.name || obj.id;
}

/**
 * The Timeline panel's header control: a filter over its rows.
 *
 * Rendered by the dock in the tab strip beside the panel's tab, which is why
 * the query it types lives in the editor store rather than in the panel — the
 * strip is not an ancestor of the body it narrows.
 */
export function TimelineActions() {
  const timelineSearch = useEditorStore((s) => s.timelineSearch);
  const setTimelineSearch = useEditorStore((s) => s.setTimelineSearch);

  return (
    // Sized to the track-label column below it, so the box sits over the names
    // it filters. The tab strip owns the right-click menu of whatever panel is
    // active; a click here means placing a caret, not opening that.
    // `select-text` undoes the strip's own `select-none`, which a tab wants and
    // a field the user drags a caret through does not.
    <div className="w-48 select-text" onContextMenu={(e) => e.stopPropagation()}>
      <SearchInput
        value={timelineSearch}
        onChange={setTimelineSearch}
        placeholder="Search timeline..."
        aria-label="Filter timeline rows"
        inputClassName="h-7"
      />
    </div>
  );
}

export function TimelinePanel() {
  const items = useTimelineStore(s => s.items);
  const tracks = useTimelineStore(s => s.tracks);
  const duration = useTimelineStore(s => s.duration);
  const selectedIds = useEditorStore(s => s.selectedIds);
  const playing = useTimelineStore(s => s.playing);
  const zoom = useTimelineStore(s => s.zoom);
  const loop = useTimelineStore(s => s.loop);
  const snapToGrid = useTimelineStore(s => s.snapToGrid);
  const snapToEdges = useTimelineStore(s => s.snapToEdges);
  const selectedItemId = useTimelineStore(s => s.selectedItemId);
  const selectedItemIds = useTimelineStore(s => s.selectedItemIds);
  const setCurrentTime = useTimelineStore(s => s.setCurrentTime);
  const setSelectedItem = useTimelineStore(s => s.setSelectedItem);
  const setZoom = useTimelineStore(s => s.setZoom);
  const setLoop = useTimelineStore(s => s.setLoop);
  const setSnapToGrid = useTimelineStore(s => s.setSnapToGrid);
  const setSnapToEdges = useTimelineStore(s => s.setSnapToEdges);
  const play = useTimelineStore(s => s.play);
  const pause = useTimelineStore(s => s.pause);
  const stop = useTimelineStore(s => s.stop);
  const skipForward = useTimelineStore(s => s.skipForward);
  const skipBackward = useTimelineStore(s => s.skipBackward);
  const syncFromObjects = useTimelineStore(s => s.syncFromObjects);
  const syncAnimations = useTimelineStore(s => s.syncAnimations);
  const updateTrack = useTimelineStore(s => s.updateTrack);
  const setDuration = useTimelineStore(s => s.setDuration);
  const fps = useTimelineStore(s => s.fps);
  const setFps = useTimelineStore(s => s.setFps);

  const projectSettings = useProjectStore(s => s.projectSettings);

  // Length comes from the scene, rate from the project: a scene is a canvas
  // with its own running time, but there is one frame rate for the whole
  // project because everything in it is exported by the same pipeline.
  const activeScene = useActiveScene();

  useEffect(() => {
    // `if (activeScene)`, not `if (activeScene?.duration)`. `duration` is a
    // required number on a scene, so the truthiness test was never guarding
    // absence — the only value it excluded was zero, and excluding that left
    // the transport holding the *previous* scene's length.
    if (activeScene) {
      setDuration(activeScene.duration);
    }
    if (projectSettings.defaultFPS) {
      setFps(projectSettings.defaultFPS);
    }
  }, [activeScene?.duration, projectSettings.defaultFPS, setDuration, setFps]);

  // Per field rather than the whole store: an unselectored subscription
  // re-rendered the timeline, and rebuilt its rows and track layouts, on every
  // property write anywhere in the editor — including every frame of a colour
  // drag, which the timeline does not display.
  const objects = useRuntimeStore(s => s.objects);
  const animations = useRuntimeStore(s => s.animations);
  const runtime = useRuntimeStore(s => s.runtime);
  const updateAnimation = useRuntimeStore(s => s.updateAnimation);
  const objectsMap = useMemo(() => new Map((objects || []).map(o => [o.id, o])), [objects]);

  // Rows follow the scene tree so a group and everything inside it read as one
  // block, in the same order the scene panel lists them.
  const collapsedGroupIds = useMemo(
    () => new Set(tracks.filter((t) => t.collapsed).map((t) => t.objectId)),
    [tracks],
  );
  const timelineRows = useMemo(
    () => buildTimelineRows(objects, collapsedGroupIds),
    [objects, collapsedGroupIds],
  );

  const search = useEditorStore((s) => s.timelineSearch).trim().toLowerCase();

  /**
   * The rows and clips the filter box leaves standing.
   *
   * A row survives on its object's name or on the name of an animation it
   * carries. The two answers differ in how much of the row is left: naming the
   * object asks about everything it does, so its clips all stay, while naming
   * an animation narrows the row to the bars that matched.
   */
  const { visibleRows, visibleItems } = useMemo(() => {
    if (!search) return { visibleRows: timelineRows, visibleItems: items };

    const typeOf = new Map(objects.map((obj) => [obj.id, obj.type]));
    const namedObjects = new Set(
      timelineRows
        .filter((row) => trackObjectLabel(row.obj).toLowerCase().includes(search))
        .map((row) => row.obj.id),
    );

    const matchedItems = new Set(
      items
        .filter((item) => {
          const objectId = item.data?.objectId;
          const meta = getAnimationMetadata(item.data?.anim ?? item.data, objectId ? typeOf.get(objectId) : undefined);
          return `${meta.label} ${meta.typeLabel}`.toLowerCase().includes(search);
        })
        .map((item) => item.id),
    );
    const clipOwners = new Set(
      items.filter((item) => matchedItems.has(item.id)).map((item) => item.data?.objectId),
    );

    const visibleRows = filterTimelineRows(
      timelineRows,
      (row) => namedObjects.has(row.obj.id) || clipOwners.has(row.obj.id),
    );

    // Only a row that is here purely on a clip's name is narrowed to it;
    // anything held by an object the query named keeps its whole set.
    const narrowed = new Set([...clipOwners].filter((id) => id && !namedObjects.has(id)));
    const visibleItems = items.filter(
      (item) => !narrowed.has(item.data?.objectId) || matchedItems.has(item.id),
    );

    return { visibleRows, visibleItems };
  }, [search, timelineRows, items, objects]);

  // Declared above the layout it feeds: a clip being carried between lanes
  // is previewed by the same pass that lays the track out.
  const [laneDrag, setLaneDrag] = useState<LaneDrag | null>(null);

  const trackLayouts = useMemo(
    () => buildTrackLayouts(visibleRows, tracks, visibleItems, laneDrag, objects),
    [visibleRows, tracks, visibleItems, laneDrag, objects],
  );

  // Design mode evaluates no animation, so playing back would advance the
  // playhead across a scene that cannot answer it.
  const animationsShown = showsAnimations(useEditorStore(s => s.editorMode));

  const timelineRef = useRef<HTMLDivElement>(null);
  const scrollViewportRef = useRef<HTMLDivElement>(null);
  /**
   * Height of the scroll container, so the track body can stretch to fill it.
   * Without this the body is only as tall as its tracks and the playhead line
   * stops dead at the last one instead of running the height of the panel.
   */
  const [viewportHeight, setViewportHeight] = useState(0);
  const [viewportWidth, setViewportWidth] = useState(0);
  /** The viewport's scroll offset — the ruler renders only the ticks it reveals. */
  const [rulerScrollLeft, setRulerScrollLeft] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [draggingItem, setDraggingItem] = useState<string | null>(null);
  const [draggingItemIds, setDraggingItemIds] = useState<string[]>([]);
  const draggedItemsRef = useRef<Map<string, { start: number; end: number }>>(new Map());
  const minDragStartRef = useRef<number>(0);
  const lastSelectedItemIdRef = useRef<string | null>(null);
  const [dragStartTime, setDragStartTime] = useState(0);
  const [dragEndTime, setDragEndTime] = useState(0);
  const [isResizing, setIsResizing] = useState(false);
  const [resizingItem, setResizingItem] = useState<string | null>(null);
  const [resizeEdge, setResizeEdge] = useState<'start' | 'end' | null>(null);
  const [resizeStartTime, setResizeStartTime] = useState(0);
  const [resizeEndTime, setResizeEndTime] = useState(0);
  const [isDraggingPlayhead, setIsDraggingPlayhead] = useState(false);
  const [groupGesture, setGroupGesture] = useState<GroupGesture | null>(null);
  const [groupDelta, setGroupDelta] = useState(0);
  const groupDeltaRef = useRef(0);
  /** Where the live gesture has latched, drawn as a guide until it ends. */
  const [snapGuide, setSnapGuide] = useState<number | null>(null);

  // Local preview deltas for performance optimization
  const [dragDelta, setDragDelta] = useState(0);
  const [resizeStartDelta, setResizeStartDelta] = useState(0);
  const [resizeEndDelta, setResizeEndDelta] = useState(0);

  const maxTrackEnd = useMemo(() => {
    let maxEnd = duration;
    for (const item of items) {
      let itemEnd = item.end;
      if (isDragging && draggingItem === item.id) {
        const itemStart = Math.max(0, item.start + dragDelta);
        const durationOrig = item.end - item.start;
        itemEnd = itemStart + durationOrig;
      } else if (isResizing && resizingItem === item.id) {
        if (resizeEdge === 'end') {
          itemEnd = clampClipEnd(item, item.end + resizeEndDelta);
        }
      }
      if (itemEnd > maxEnd) {
        maxEnd = itemEnd;
      }
    }
    if (groupGesture) {
      maxEnd = Math.max(maxEnd, previewGroupSpan(groupGesture, groupDelta).end);
    }
    return maxEnd;
  }, [items, duration, isDragging, draggingItem, dragDelta, isResizing, resizingItem, resizeEdge, resizeEndDelta, groupGesture, groupDelta]);

  /**
   * The length the ruler is drawn against, held still for a whole gesture.
   *
   * Below ten seconds the track is stretched to fill the panel rather than
   * being drawn to scale, so pushing a clip past the end of the scene made the
   * timeline longer without making it wider — every pixel came to mean more
   * time. The gesture's origin had been read at the old scale, so the clip kept
   * sliding while the pointer stood still, each step lengthening the scene and
   * changing the scale again. Held near the right-hand edge of a five-second
   * scene it ran three seconds past where it was dropped before settling.
   *
   * Frozen at the value the gesture began with, the scale cannot move under the
   * pointer and the clip stays exactly where it is being held. The cost is that
   * the timeline no longer lengthens as you drag past the end: the part of the
   * clip beyond the old end hangs off the edge until the drag is let go. What
   * the pointer is holding stays in view throughout, which is the part that has
   * to be aimed.
   */
  const frozenTotalRef = useRef<number | null>(null);
  const totalDuration = frozenTotalRef.current ?? Math.max(duration, maxTrackEnd);

  /**
   * Timeline position under the pointer, snapped when snapping is on.
   *
   * Returns null when the track has no width to measure against: the panel can
   * be dragged shut, and `x / 0` produced a NaN that reached `seekAll` and left
   * the playhead unable to move again.
   */
  // The scroll listener effect above, then: the ruler's cadence is derived
  // from this rather than measured off the scaled node, so a zoom step
  // recomputes the ticks in the same commit that resized the tracks. This is
  // the wrapper's width formula below, spelled out in pixels — percentage of
  // the viewport, with the same 100% floor.
  const contentWidthPx = viewportWidth * Math.max(1, totalDuration / 10000) * zoom;

  /** The scrolling element inside the ScrollArea, which owns `scrollLeft`. */
  const getScrollViewport = useCallback(
    () => scrollViewportRef.current?.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]') ?? null,
    []
  );

  useEffect(() => {
    const root = scrollViewportRef.current;
    if (root) {
      setViewportHeight(Math.round(root.getBoundingClientRect().height));
      setViewportWidth(Math.round(root.getBoundingClientRect().width));
    }
  }, []);

  useResizeObserver(scrollViewportRef, (entry) => {
    setViewportHeight(Math.round(entry.contentRect.height));
    setViewportWidth(Math.round(entry.contentRect.width));
  });

  // The ruler mounts only the ticks the viewport reveals, so the scroll offset
  // it needs travels with the scroll. Passive listener: the handler never
  // touches the scroll position back.
  useEffect(() => {
    const viewport = getScrollViewport();
    if (!viewport) return;
    setRulerScrollLeft(viewport.scrollLeft);
    const onScroll = () => setRulerScrollLeft(viewport.scrollLeft);
    viewport.addEventListener('scroll', onScroll, { passive: true });
    return () => viewport.removeEventListener('scroll', onScroll);
  }, [getScrollViewport]);

  const rawTimeAtClientX = useCallback((clientX: number): number | null => {
    const rect = timelineRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return null;
    return ((clientX - rect.left) / rect.width) * totalDuration;
  }, [totalDuration]);

  /**
   * Snap candidates for whichever gesture is live, frozen when it starts.
   * Nothing in the list moves while the gesture runs, and it is read on every
   * animation frame.
   */
  const snapTargetsRef = useRef<SnapTarget[]>([]);

  const beginSnapGesture = useCallback((excludeIds?: string[], movingPlayhead = false) => {
    snapTargetsRef.current = snapToEdges
      ? collectSnapTargets({
        items,
        excludeIds,
        // The playhead is a target for clips, but not for itself.
        playhead: movingPlayhead ? null : useTimelineStore.getState().currentTime,
        sceneDuration: duration,
      })
      : [];
    setSnapGuide(null);
  }, [snapToEdges, items, duration]);

  /**
   * How far a gesture must shift to land on whatever it is nearest to, plus
   * the guide that goes with it. Every edge is offered to the edge snapper;
   * the first is the anchor the grid rounds when nothing is within reach.
   */
  const applySnap = useCallback((edges: number[], showGuide = true): number => {
    const rect = timelineRef.current?.getBoundingClientRect();
    // The grid is the ruler's own tick cadence, measured off the same width the
    // ruler measures. It used to be a fixed 125ms whatever the zoom, so a
    // gesture landed on multiples of an eighth of a second while the marks
    // above it were drawn at whatever the ladder had chosen — the playhead
    // stopped next to the ticks rather than on them, and the gap changed every
    // time the zoom did.
    const { delta, target } = resolveSnap({
      edges,
      targets: snapTargetsRef.current,
      toleranceMs: snapToleranceMs(rect?.width ?? 0, totalDuration),
      gridInterval: snapToGrid
        ? tickScale(totalDuration, rect?.width ?? 0, fps > 0 ? MS_PER_SECOND / fps : 0).tickMs
        : null,
    });
    if (showGuide) setSnapGuide(target ? target.time : null);
    return delta;
  }, [snapToGrid, totalDuration, fps]);

  const timeAtClientX = useCallback((clientX: number): number | null => {
    const rect = timelineRef.current?.getBoundingClientRect();
    const raw = rawTimeAtClientX(clientX);
    if (raw === null || !rect) return null;
    const clamped = Math.max(0, Math.min(raw, totalDuration));

    // The frame grid, not the clip grid. 125ms is an authoring convenience for
    // edges that get saved; the playhead is a viewfinder, and the only
    // positions it can meaningfully hold are the instants the renderer samples.
    // Held to the clip grid it could not be clicked onto a position playback
    // routinely left it at — pause at 1234ms and clicking the pixel the
    // playhead is drawn on moved it to 1250.
    //
    // Edges still beat the grid, and no guide is drawn for them: the playhead
    // lands on the edge itself, so a second line over it would say nothing the
    // playhead has not already said. Parking exactly on a clip's start is how
    // its first frame gets inspected, and an edge is a magnet rather than a
    // quantiser, so an off-grid edge stays reachable.
    const edge = findEdgeSnap([clamped], snapTargetsRef.current, snapToleranceMs(rect.width, totalDuration));
    if (edge) return Math.max(0, Math.min(edge.target.time, totalDuration));

    return snapToGrid ? Math.min(snapTimeToFrame(clamped, fps), totalDuration) : clamped;
  }, [rawTimeAtClientX, totalDuration, snapToGrid, fps]);

  /** Latest pointer X for whichever gesture is live, re-read every frame. */
  const pointerXRef = useRef(0);
  const pointerYRef = useRef(0);
  const laneDragRef = useRef<LaneDrag | null>(null);
  /** Where the pointer was when the clip was picked up, to measure the drop against. */
  const grabYRef = useRef(0);

  /**
   * Drags the timeline along when a gesture reaches either edge of the
   * viewport, so a clip can be carried past the visible range. The label
   * column overlays the left edge, so its inner edge is the real boundary.
   */
  const autoScrollAtPointer = useCallback(() => {
    const viewport = getScrollViewport();
    if (!viewport) return;

    const rect = viewport.getBoundingClientRect();
    const leftEdge = rect.left + TRACK_LABEL_WIDTH;
    const x = pointerXRef.current;

    let step = 0;
    if (x < leftEdge + EDGE_SCROLL_ZONE) {
      step = -Math.min(1, (leftEdge + EDGE_SCROLL_ZONE - x) / EDGE_SCROLL_ZONE) * EDGE_SCROLL_MAX_SPEED;
    } else if (x > rect.right - EDGE_SCROLL_ZONE) {
      step = Math.min(1, (x - (rect.right - EDGE_SCROLL_ZONE)) / EDGE_SCROLL_ZONE) * EDGE_SCROLL_MAX_SPEED;
    }
    if (step !== 0) viewport.scrollLeft += step;
  }, [getScrollViewport]);

  /**
   * Set when Escape abandons a gesture. React clears `isDragging` a tick later
   * than the listeners come off, so a mouse-up arriving in between would still
   * commit the position the user just cancelled.
   */
  const gestureCancelledRef = useRef(false);

  /**
   * True only while the click now being dispatched began on empty timeline
   * background.
   *
   * State cannot answer this. A clip drop runs on a window `mouseup` listener
   * that clears `isDragging`, and React flushes that before the browser sends
   * the follow-up `click` — so the seek guard read false and the drop's own
   * click moved the playhead and cleared the selection the drop had just made.
   * A click cannot exist without a preceding mousedown, and every gesture start
   * already stops that mousedown before the track sees it, so arming on the
   * mousedown is a fact rather than a race.
   */
  const seekArmedRef = useRef(false);

  /**
   * Where the playhead stood before this drag began, so Escape can put it back.
   *
   * `dragTimeRef` cannot answer: it is overwritten with the pointer's time on
   * the first line of the gesture. Null when no playhead drag is in flight,
   * which is also how `cancelTimelineGesture` — closing over no state — tells
   * whether there is anything to restore.
   */
  const playheadOriginRef = useRef<number | null>(null);

  const handlePlayheadDragStart = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    beginSnapGesture(undefined, true);
    const time = timeAtClientX(e.clientX);
    pointerXRef.current = e.clientX;
    // Read before `dragTimeRef` is overwritten, and from the store rather than
    // from that ref, which still holds the previous gesture's last position.
    playheadOriginRef.current = useTimelineStore.getState().currentTime;
    dragTimeRef.current = time ?? useTimelineStore.getState().currentTime;
    gestureCancelledRef.current = false;
    setIsDraggingPlayhead(true);
    if (playing) {
      pause();
      if (runtime) runtime.pauseAll(dragTimeRef.current);
    }
  }, [playing, pause, runtime, timeAtClientX, beginSnapGesture]);

  useEffect(() => {
    syncFromObjects(objects);
    syncAnimations(animations);
  }, [objects, animations, syncFromObjects, syncAnimations]);

  // The playback loop used to live here. It is owned by `timelineStore` now:
  // the dock unmounts a closed panel's body, so a loop in this file stopped
  // advancing the playhead the moment the timeline was closed while the runtime
  // carried on running.

  const handlePlayPause = useCallback(() => {
    if (!animationsShown) return;
    if (playing) {
      pause();
      if (runtime) runtime.pauseAll(useTimelineStore.getState().currentTime);
    } else {
      play();
      if (runtime) runtime.resumeAll(useTimelineStore.getState().currentTime);
    }
  }, [animationsShown, playing, pause, play, runtime]);

  const handleStop = useCallback(() => {
    stop();
    if (runtime) runtime.stop();
  }, [stop, runtime]);

  const handleSkipForward = useCallback(() => {
    skipForward();
    if (runtime) {
      const nextTime = useTimelineStore.getState().currentTime;
      runtime.seekAll(nextTime);
    }
  }, [skipForward, runtime]);

  const handleSkipBackward = useCallback(() => {
    skipBackward();
    if (runtime) {
      const nextTime = useTimelineStore.getState().currentTime;
      runtime.seekAll(nextTime);
    }
  }, [skipBackward, runtime]);

  const handleTimeChange = useCallback((time: number) => {
    setCurrentTime(time);
  }, [setCurrentTime]);

  const timelineFocus = useEditContextProps('timeline');

  /** Which clip was right-clicked, and the object a paste from it lands on. */
  const [menuItem, setMenuItem] = useState<{ animationId: string; objectId?: string } | null>(null);

  const handleItemClick = useCallback((e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    // If clicked without modifier and without dragging, narrow multi-selection to clicked item
    if (!e.shiftKey && !e.ctrlKey && !e.metaKey && dragDeltaRef.current === 0) {
      const { selectedItemIds, setSelectedItems } = useTimelineStore.getState();
      if (selectedItemIds.length > 1) {
        setSelectedItems([id]);
        lastSelectedItemIdRef.current = id;
      }
    }
  }, []);

  const handleZoomIn = useCallback(() => {
    setZoom(Math.min(zoom + TIMELINE_ZOOM_STEP, TIMELINE_MAX_ZOOM));
  }, [zoom, setZoom]);

  const handleZoomOut = useCallback(() => {
    setZoom(Math.max(zoom - TIMELINE_ZOOM_STEP, TIMELINE_MIN_ZOOM));
  }, [zoom, setZoom]);

  const lastSelectedTrackObjectIdRef = useRef<string | null>(null);

  const handleTrackClick = useCallback((e: React.MouseEvent, objectId: string) => {
    const { selectedIds, selectObject, selectMany } = useEditorStore.getState();
    const obj = objectsMap.get(objectId);
    setSelectedItem(null);
    lastSelectedItemIdRef.current = null;
    if (obj) {
      useEditorStore.getState().setAnimationPanelOpen(true);
    }

    if (e.shiftKey) {
      const anchorId = lastSelectedTrackObjectIdRef.current ?? (selectedIds.length > 0 ? selectedIds[selectedIds.length - 1] : objectId);
      const trackObjectIds = trackLayouts.map(tl => tl.track.objectId);
      const fromIdx = trackObjectIds.indexOf(anchorId);
      const toIdx = trackObjectIds.indexOf(objectId);
      if (fromIdx !== -1 && toIdx !== -1) {
        const min = Math.min(fromIdx, toIdx);
        const max = Math.max(fromIdx, toIdx);
        const range = trackObjectIds.slice(min, max + 1);
        selectMany(range, false);
        if (!lastSelectedTrackObjectIdRef.current) {
          lastSelectedTrackObjectIdRef.current = anchorId;
        }
        return;
      }
    }

    if (e.ctrlKey || e.metaKey) {
      selectObject(objectId, true);
      lastSelectedTrackObjectIdRef.current = objectId;
      return;
    }

    selectObject(objectId, false);
    lastSelectedTrackObjectIdRef.current = objectId;
  }, [objectsMap, trackLayouts, setSelectedItem]);

  /**
   * Right-clicking a track acts on its object, not on the animations drawn in it.
   *
   * A track already stands for one object everywhere else in this panel — its
   * name, its lock, its lane count — so the menu offers the same four actions the
   * scene list does, and reads the selection the same way: a track that is
   * already part of the selection leaves it alone, so the menu can act on several
   * objects at once.
   */
  const handleTrackContextMenu = useCallback((e: React.MouseEvent, objectId: string) => {
    // Read at call time rather than closed over: the handler is passed to every
    // track, and a new identity per selection change would re-render all of them.
    const { selectedIds, selectObject } = useEditorStore.getState();
    const exists = useRuntimeStore.getState().objects.some(obj => obj.id === objectId);
    if (exists && !selectedIds.includes(objectId)) selectObject(objectId, false);
    openContextMenu(e, 'timeline-track');
  }, []);

  /**
   * Right-clicking a clip acts on that one animation, not on its object.
   *
   * The track row behind it opens the object menu, so the two have to be told
   * apart by what was actually clicked — which is why this stops propagation
   * before the row sees the event. A media clip is not an animation and has
   * nothing of its own to offer, so it falls through to the row's menu.
   */
  const handleItemContextMenu = useCallback((e: React.MouseEvent, item: TimelineItem) => {
    const animationId = item.data?.animationId;
    if (typeof animationId !== 'string') return;

    setMenuItem({ animationId, objectId: item.data?.objectId });
    const { selectedItemIds, setSelectedItems } = useTimelineStore.getState();
    if (!selectedItemIds.includes(item.id)) {
      setSelectedItems([item.id]);
      lastSelectedItemIdRef.current = item.id;
    }
    openContextMenu(e, 'timeline-item');
  }, []);

  /** Arms the seek, if this mousedown reached the background at all. */
  const armSeek = useCallback(() => {
    seekArmedRef.current = true;
  }, []);

  const handleSeek = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const armed = seekArmedRef.current;
    seekArmedRef.current = false;
    if (!armed || !timelineRef.current) return;

    setSelectedItem(null);
    lastSelectedItemIdRef.current = null;

    beginSnapGesture(undefined, true);
    const time = timeAtClientX(e.clientX);
    if (time === null) return;

    handleTimeChange(time);
    if (runtime) runtime.seekAll(time);
  }, [timeAtClientX, handleTimeChange, runtime, setSelectedItem, beginSnapGesture]);

  const handleItemDragStart = useCallback((e: React.MouseEvent, itemId: string) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    gestureCancelledRef.current = false;
    frozenTotalRef.current = totalDuration;
    pointerXRef.current = e.clientX;
    pointerYRef.current = e.clientY;
    gestureStartTimeRef.current = rawTimeAtClientX(e.clientX) ?? 0;

    const { selectedItemIds, selectedItemId, setSelectedItems, toggleSelectedItem } = useTimelineStore.getState();
    const item = items.find((i) => i.id === itemId);

    if (item?.data?.objectId) {
      const obj = objectsMap.get(item.data.objectId);
      if (obj) {
        useRuntimeStore.getState().setSelectedObject(obj);
        useEditorStore.getState().setAnimationPanelOpen(true);
      }
    }

    let activeIds: string[] = [];

    if (e.shiftKey) {
      const anchorId = lastSelectedItemIdRef.current ?? selectedItemId ?? itemId;
      const targetObjectId = item?.data?.objectId;
      const targetLayout = trackLayouts.find(tl => tl.track.objectId === targetObjectId);
      const candidateItems = (targetLayout && targetLayout.trackItems.some(i => i.id === anchorId))
        ? targetLayout.trackItems
        : items;

      const fromIdx = candidateItems.findIndex(i => i.id === anchorId);
      const toIdx = candidateItems.findIndex(i => i.id === itemId);
      if (fromIdx !== -1 && toIdx !== -1) {
        const min = Math.min(fromIdx, toIdx);
        const max = Math.max(fromIdx, toIdx);
        activeIds = candidateItems.slice(min, max + 1).map(i => i.id);
        setSelectedItems(activeIds);
        if (!lastSelectedItemIdRef.current) {
          lastSelectedItemIdRef.current = anchorId;
        }
      } else {
        activeIds = [itemId];
        setSelectedItems(activeIds);
        lastSelectedItemIdRef.current = itemId;
      }
    } else if (e.ctrlKey || e.metaKey) {
      toggleSelectedItem(itemId);
      lastSelectedItemIdRef.current = itemId;
      activeIds = useTimelineStore.getState().selectedItemIds;
    } else {
      if (selectedItemIds.includes(itemId)) {
        activeIds = selectedItemIds;
        lastSelectedItemIdRef.current = itemId;
      } else {
        activeIds = [itemId];
        setSelectedItems(activeIds);
        lastSelectedItemIdRef.current = itemId;
      }
    }

    setIsDragging(true);
    setDraggingItem(itemId);
    setDraggingItemIds(activeIds);

    const dragged = items.filter(i => activeIds.includes(i.id));
    draggedItemsRef.current = new Map(dragged.map(i => [i.id, { start: i.start, end: i.end }]));
    minDragStartRef.current = dragged.length > 0 ? Math.min(...dragged.map(i => i.start)) : 0;

    beginSnapGesture(activeIds);

    if (item) {
      setDragStartTime(item.start);
      setDragEndTime(item.end);
    }

    // Only a single animation can be carried between lanes.
    const objectId = item?.data?.objectId;
    const layout = trackLayouts.find((entry) => entry.track.objectId === objectId);
    if (item?.data?.type === 'animation' && objectId && layout && activeIds.length === 1) {
      grabYRef.current = e.clientY;
      const lane = layout.laneMap.get(itemId) ?? 0;
      const begun: LaneDrag = {
        itemId,
        objectId,
        lane,
        from: lane,
        floor: layout.numLanes,
        frozen: new Map(layout.laneMap),
        spans: layout.trackItems.map(toLaneSpan),
      };
      laneDragRef.current = begun;
      setLaneDrag(begun);
    }
  }, [items, objectsMap, trackLayouts, rawTimeAtClientX, beginSnapGesture, totalDuration]);

  const handleResizeStart = useCallback((
    e: React.MouseEvent,
    itemId: string,
    edge: 'start' | 'end'
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    gestureCancelledRef.current = false;
    frozenTotalRef.current = totalDuration;
    pointerXRef.current = e.clientX;
    gestureStartTimeRef.current = rawTimeAtClientX(e.clientX) ?? 0;
    setIsResizing(true);
    setResizingItem(itemId);
    setResizeEdge(edge);
    beginSnapGesture([itemId]);

    const item = items.find((i) => i.id === itemId);
    if (item) {
      setResizeStartTime(item.start);
      setResizeEndTime(item.end);
    }
  }, [items, rawTimeAtClientX, beginSnapGesture, totalDuration]);

  /**
   * Timeline position the pointer grabbed at, in ms. Gestures measure against
   * this rather than against a start pixel, so auto-scrolling mid-drag moves
   * the clip with the timeline instead of leaving it behind.
   */
  const gestureStartTimeRef = useRef(0);

  // Use refs to track latest values for the event listeners to avoid stale closures
  const dragDeltaRef = useRef(0);
  const resizeStartDeltaRef = useRef(0);
  const resizeEndDeltaRef = useRef(0);

  const applyItemDrag = useCallback(() => {
    if (!draggingItem) return;

    const raw = rawTimeAtClientX(pointerXRef.current);
    if (raw === null) return;
    const deltaTime = raw - gestureStartTimeRef.current;

    // Both ends are offered to the snapper, so the clip latches by whichever
    // one the user pushed against; the grid, as before, rounds the start.
    const newStart = Math.max(0, dragStartTime + deltaTime);
    const snapDelta = applySnap([newStart, newStart + (dragEndTime - dragStartTime)]);
    const snappedStart = Math.max(0, newStart + snapDelta);
    const proposedDelta = Math.max(-minDragStartRef.current, snappedStart - dragStartTime);

    dragDeltaRef.current = proposedDelta;
    setDragDelta(proposedDelta);

    const carried = laneDragRef.current;
    if (!carried) return;
    // Measured from where the clip was picked up rather than from the track, so
    // a clip grabbed near the edge of its lane does not change rows on the first
    // pixel of drift. One past the last lane is reachable and no further: a drop
    // cannot open a gap it would then have no way to fill.
    const wanted = laneFromDrag(carried.from, pointerYRef.current - grabYRef.current, carried.floor);

    // Run past the packer before it is drawn. The pointer's lane was taken as
    // read, which drew the clip on top of whatever was already there — a layout
    // the packer will never produce. On release it became *placed* at that
    // lane, won the placed-first pass, and shoved the untouched clip down
    // instead of yielding to it.
    //
    // Contested where the clip is being carried *to*: the gesture moves it in
    // time as well, so a lane it clears on the way is a lane it may keep.
    const carriedSpans = carried.spans.map(span => span.id === carried.itemId
      ? { ...span, start: dragStartTime + proposedDelta, end: dragEndTime + proposedDelta }
      : span);
    const lane = laneOnDrop(carriedSpans, carried.itemId, wanted);

    if (lane === carried.lane) return;
    const moved = { ...carried, lane };
    laneDragRef.current = moved;
    setLaneDrag(moved);
  }, [draggingItem, dragStartTime, dragEndTime, rawTimeAtClientX, applySnap]);

  const handleItemDrag = useCallback((e: globalThis.MouseEvent) => {
    pointerXRef.current = e.clientX;
    pointerYRef.current = e.clientY;
    applyItemDrag();
  }, [applyItemDrag]);

  const handleItemDragEnd = useCallback(() => {
    const carried = laneDragRef.current;
    // A clip carried straight down has not moved in time at all, so the delta
    // alone is not enough to tell whether anything happened.
    const movedLane = !!carried && carried.lane !== carried.from;
    const activeIds = draggingItemIds;
    const draggedMap = draggedItemsRef.current;
    const delta = dragDeltaRef.current;

    if (activeIds.length > 0 && (delta !== 0 || movedLane) && !gestureCancelledRef.current) {
      const animCommands: Command[] = [];
      const mediaUpdates: Array<{ targetObjId: string; prevProps: Record<string, unknown>; newProps: Record<string, unknown> }> = [];

      for (const id of activeIds) {
        const item = items.find((i) => i.id === id);
        const orig = draggedMap.get(id);
        if (!item || !orig) continue;

        const newStart = Math.max(0, orig.start + delta);

        if (item.data?.type === 'animation' && item.data?.animationId) {
          // Only when the clip actually changed lane. Writing it on every drag
          // pinned a clip to whichever lane the packer had put it in, so one
          // sideways nudge was enough to stop it ever returning to the top when
          // the clip it was avoiding moved away.
          const isCarried = item.id === carried?.itemId;
          animCommands.push(new UpdateAnimationCommand(
            item.data.animationId,
            {
              delay: newStart,
              ...(isCarried && movedLane ? { lane: carried.lane } : {}),
            },
            DISCRETE_EDIT
          ));
        } else if (item.data?.type === 'media' && item.data?.objectId) {
          const targetObjId = item.data.objectId;
          const newDelayInSec = Math.max(0, newStart / 1000);
          const obj = targetObjId ? objectsMap.get(targetObjId) : undefined;
          if (obj) {
            // The stop time travels with the delay. Writing only the delay left
            // the clip's right edge where it was, so a move resized it — five
            // seconds to the right turned a four-second clip into the minimum.
            const prevProps = {
              mediaDelay: obj.props.mediaDelay,
              audioDelay: obj.props.audioDelay,
              mediaStopAt: obj.props.mediaStopAt,
              audioStopAt: obj.props.audioStopAt,
            };
            const newProps = movedMediaWindow(obj.props, newDelayInSec);
            mediaUpdates.push({ targetObjId, prevProps, newProps });
          }
        }
      }

      const allCommands: Command[] = [
        ...animCommands,
        ...mediaUpdates.map(m => new UpdatePropertyCommand(m.targetObjId, m.prevProps, m.newProps, DISCRETE_EDIT)),
      ];

      if (allCommands.length === 1) {
        useHistoryStore.getState().executeCommand(allCommands[0]);
      } else if (allCommands.length > 1) {
        useHistoryStore.getState().executeCommand(new BatchCommand(`Move ${allCommands.length} clips`, allCommands));
      }
    }
    setIsDragging(false);
    setDraggingItem(null);
    setDraggingItemIds([]);
    setDragDelta(0);
    setSnapGuide(null);
    setLaneDrag(null);
    dragDeltaRef.current = 0;
    laneDragRef.current = null;
    frozenTotalRef.current = null;
    draggedItemsRef.current = new Map();
  }, [draggingItemIds, items, objectsMap]);

  const applyResize = useCallback(() => {
    if (!resizingItem || !resizeEdge) return;

    const raw = rawTimeAtClientX(pointerXRef.current);
    if (raw === null) return;
    const deltaTime = raw - gestureStartTimeRef.current;

    // Only the edge under the pointer is offered: the other one is not moving.
    //
    // Through `resolveClipEdge` rather than expressed here, because expressing
    // it here is what went wrong: the panel bounded the dragged edge a fixed
    // 100ms from the other one, which for a clip already shorter than that
    // resolved to a position behind where the clip began. The commit path
    // clamped correctly and could not save it, having been handed a value that
    // was already past the bound.
    const span = { start: resizeStartTime, end: resizeEndTime };
    const desired = (resizeEdge === 'start' ? resizeStartTime : resizeEndTime) + deltaTime;
    const landed = resolveClipEdge(span, resizeEdge, desired, position => applySnap([position]));

    if (resizeEdge === 'start') {
      resizeStartDeltaRef.current = landed - resizeStartTime;
      setResizeStartDelta(landed - resizeStartTime);
    } else {
      resizeEndDeltaRef.current = landed - resizeEndTime;
      setResizeEndDelta(landed - resizeEndTime);
    }
  }, [resizingItem, resizeEdge, resizeStartTime, resizeEndTime, rawTimeAtClientX, applySnap]);

  const handleResize = useCallback((e: globalThis.MouseEvent) => {
    pointerXRef.current = e.clientX;
    applyResize();
  }, [applyResize]);

  const handleGroupGestureStart = useCallback((
    e: React.MouseEvent,
    trackId: string,
    mode: GroupGesture['mode'],
    start: number,
    end: number,
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    gestureCancelledRef.current = false;
    frozenTotalRef.current = totalDuration;
    pointerXRef.current = e.clientX;
    gestureStartTimeRef.current = rawTimeAtClientX(e.clientX) ?? 0;
    groupDeltaRef.current = 0;
    setGroupDelta(0);
    setGroupGesture({ trackId, mode, start, end });

    // The whole track moves as one, so none of its own clips are targets.
    const objectId = tracks.find((t) => t.id === trackId)?.objectId;
    beginSnapGesture(
      objectId ? items.filter((i) => i.data?.objectId === objectId).map((i) => i.id) : [],
    );
  }, [rawTimeAtClientX, tracks, items, beginSnapGesture]);

  const applyGroupGesture = useCallback(() => {
    if (!groupGesture) return;

    const raw = rawTimeAtClientX(pointerXRef.current);
    if (raw === null) return;

    // Snap the edge being moved rather than the raw delta, so the group lands
    // the same way a single clip does. Moving the whole bar offers both of its
    // ends; resizing offers only the edge under the pointer.
    const anchor = groupGesture.mode === 'resize-end' ? groupGesture.end : groupGesture.start;
    const moved = anchor + (raw - gestureStartTimeRef.current);
    const edges = groupGesture.mode === 'move'
      ? [moved, moved + (groupGesture.end - groupGesture.start)]
      : [moved];
    const delta = (moved + applySnap(edges)) - anchor;

    groupDeltaRef.current = delta;
    setGroupDelta(delta);
  }, [groupGesture, rawTimeAtClientX, applySnap]);

  const handleGroupDrag = useCallback((e: globalThis.MouseEvent) => {
    pointerXRef.current = e.clientX;
    applyGroupGesture();
  }, [applyGroupGesture]);

  /**
   * Writes the retimed animations in one undoable step. Every clip in the
   * track is mapped from the group's old span onto the new one, so the spacing
   * between them scales with the bar instead of drifting.
   */
  const handleGroupGestureEnd = useCallback(() => {
    const gesture = groupGesture;
    const delta = groupDeltaRef.current;

    if (gesture && delta !== 0 && !gestureCancelledRef.current) {
      const target = previewGroupSpan(gesture, delta);
      const track = tracks.find((t) => t.id === gesture.trackId);
      const trackObj = track ? objectsMap.get(track.objectId) : undefined;
      const targetObjectIds = trackObj?.type === 'group'
        ? new Set([trackObj.id, ...getDescendantIds(objects, trackObj.id)])
        : new Set(track ? [track.objectId] : []);
      // The same set the summary bar measured. Read from `items` instead, a
      // search filter made the bar describe two clips and the commit retime
      // three — remapping the hidden one from a span that never described it.
      const trackItems = track
        ? visibleItems.filter((i) => i.data?.objectId && targetObjectIds.has(i.data.objectId))
        : [];
      const commands: Command[] = [];

      for (const item of trackItems) {
        const { start: newStart, end: newEnd } = remapGroupItem(item, gesture, target);

        if (item.data?.type === 'animation' && item.data.animationId) {
          // A keyframe carries no span to write back. `syncAnimations` sets a
          // point's `end` to its `delay` so the timeline can draw it as a
          // diamond, discarding whatever duration the animation actually has —
          // so committing `newEnd - newStart` for one wrote a zero over it, in
          // an undo step named after a retime the user did not think they were
          // making. Points move; only spans are resized.
          const patch = newEnd === newStart
            ? { delay: newStart }
            : { delay: newStart, duration: newEnd - newStart };
          commands.push(new UpdateAnimationCommand(item.data.animationId, patch, DISCRETE_EDIT));
        } else if (item.data?.type === 'media' && item.data.objectId) {
          const obj = item.data?.objectId ? objectsMap.get(item.data.objectId) : undefined;
          if (obj) {
            const delayInSec = Math.max(0, newStart / 1000);
            const stopAtInSec = Math.max(0, newEnd / 1000);
            commands.push(new UpdatePropertyCommand(
              obj.id,
              {
                mediaDelay: obj.props.mediaDelay,
                audioDelay: obj.props.audioDelay,
                mediaStopAt: obj.props.mediaStopAt,
                audioStopAt: obj.props.audioStopAt,
              },
              {
                mediaDelay: delayInSec,
                audioDelay: delayInSec,
                mediaStopAt: stopAtInSec,
                audioStopAt: stopAtInSec,
              },
              DISCRETE_EDIT,
            ));
          }
        }
      }

      if (commands.length === 1) {
        useHistoryStore.getState().executeCommand(commands[0]);
      } else if (commands.length > 1) {
        useHistoryStore.getState().executeCommand(
          new BatchCommand(`Retime ${commands.length} animations`, commands)
        );
      }
    }

    setGroupGesture(null);
    setGroupDelta(0);
    setSnapGuide(null);
    groupDeltaRef.current = 0;
    frozenTotalRef.current = null;
  }, [groupGesture, tracks, visibleItems, objects]);

  const handleActualResizeEnd = useCallback(() => {
    if (resizingItem && resizeEdge && !gestureCancelledRef.current) {
      const item = items.find((i) => i.id === resizingItem);
      if (item) {
        let newStart = item.start;
        let newEnd = item.end;

        // Through a clamp that reads "the clip is at least this long" rather
        // than "the start is at least this far before the end". The two agree
        // for an ordinary clip and part company for one already shorter than
        // the floor, where the second form moved an edge the user had not
        // dragged — see `clipBounds`.
        const span = { start: resizeStartTime, end: resizeEndTime };

        if (resizeEdge === 'start') {
          newStart = clampClipStart(span, resizeStartTime + resizeStartDeltaRef.current);
          newEnd = resizeEndTime;
        } else {
          newStart = resizeStartTime;
          newEnd = clampClipEnd(span, resizeEndTime + resizeEndDeltaRef.current);
        }

        if (item.data?.type === 'animation' && item.data?.animationId) {
          updateAnimation(item.data.animationId, {
            delay: newStart,
            duration: newEnd - newStart,
          }, DISCRETE_EDIT);
        } else if (item.data?.type === 'media' && item.data?.objectId) {
          const targetObjId = item.data.objectId;
          const newDelayInSec = Math.max(0, newStart / 1000);
          const newStopAtInSec = Math.max(0, newEnd / 1000);
          const obj = targetObjId ? objectsMap.get(targetObjId) : undefined;
          if (obj) {
            const prevProps = {
              mediaDelay: obj.props.mediaDelay,
              audioDelay: obj.props.audioDelay,
              mediaStopAt: obj.props.mediaStopAt,
              audioStopAt: obj.props.audioStopAt,
            };
            const newProps = {
              mediaDelay: newDelayInSec,
              audioDelay: newDelayInSec,
              mediaStopAt: newStopAtInSec,
              audioStopAt: newStopAtInSec,
            };
            useHistoryStore.getState().executeCommand(new UpdatePropertyCommand(targetObjId, prevProps, newProps, DISCRETE_EDIT));
          }
        }
      }
    }
    setIsResizing(false);
    setResizingItem(null);
    setResizeEdge(null);
    setResizeStartDelta(0);
    setResizeEndDelta(0);
    setSnapGuide(null);
    resizeStartDeltaRef.current = 0;
    resizeEndDeltaRef.current = 0;
    frozenTotalRef.current = null;
  }, [resizingItem, resizeEdge, items, resizeStartTime, resizeEndTime, updateAnimation, objects]);

  const dragTimeRef = useRef(useTimelineStore.getState().currentTime);

  const handlePlayheadDrag = useCallback((e: globalThis.MouseEvent) => {
    if (!isDraggingPlayhead) return;
    pointerXRef.current = e.clientX;
    const time = timeAtClientX(e.clientX);
    if (time !== null) dragTimeRef.current = time;
  }, [isDraggingPlayhead, timeAtClientX]);

  /** Abandons whichever gesture is in flight, leaving the clip where it was. */
  const cancelTimelineGesture = useCallback(() => {
    gestureCancelledRef.current = true;

    // The playhead is put back, not merely let go of. Escape abandoned the
    // gesture and left the playhead wherever the drag had already scrubbed it
    // to — the scrub commits on every frame, so by the time Escape arrives the
    // move has happened. Halting it is not undoing it.
    const origin = playheadOriginRef.current;
    if (origin !== null) {
      playheadOriginRef.current = null;
      useTimelineStore.getState().setCurrentTime(origin);
      useRuntimeStore.getState().runtime?.seekAll(origin);
    }

    dragDeltaRef.current = 0;
    resizeStartDeltaRef.current = 0;
    resizeEndDeltaRef.current = 0;
    setDragDelta(0);
    setResizeStartDelta(0);
    setResizeEndDelta(0);
    setIsDragging(false);
    setDraggingItem(null);
    setLaneDrag(null);
    laneDragRef.current = null;
    setIsResizing(false);
    setResizingItem(null);
    setResizeEdge(null);
    setIsDraggingPlayhead(false);
    setSnapGuide(null);
    groupDeltaRef.current = 0;
    setGroupDelta(0);
    setGroupGesture(null);
    frozenTotalRef.current = null;
  }, []);

  // Registered for as long as the panel is mounted, and answering with what
  // the effect's own condition used to decide by registering at all. A claim
  // that comes and goes puts itself at the back of the order each time, which
  // is how the ordering between these handlers came to be an accident.
  useEscapeClaim('gesture', () => {
    if (!isDragging && !isResizing && !isDraggingPlayhead && !groupGesture) return false;
    cancelTimelineGesture();
    return true;
  });

  const handlePlayheadDragEnd = useCallback(() => {
    playheadOriginRef.current = null;
    setIsDraggingPlayhead(false);
    useTimelineStore.getState().setIsScrubbing(false);
    useRuntimeStore.getState().refreshObjects();
    useRuntimeStore.getState().refreshAnimations();
  }, []);

  // Sync store with playhead drag time using RAF for 60fps smoothness
  useEffect(() => {
    if (!isDraggingPlayhead) return;

    useTimelineStore.getState().setIsScrubbing(true);

    let rafId: number;
    const sync = () => {
      autoScrollAtPointer();

      // Re-derive the time from the pointer: scrolling moved the track under it.
      const nextTime = timeAtClientX(pointerXRef.current);
      if (nextTime !== null) dragTimeRef.current = nextTime;

      const time = dragTimeRef.current;
      setCurrentTime(time);
      if (runtime) runtime.seekAll(time);
      rafId = requestAnimationFrame(sync);
    };
    rafId = requestAnimationFrame(sync);

    return () => {
      cancelAnimationFrame(rafId);
      useTimelineStore.getState().setIsScrubbing(false);
    };
  }, [isDraggingPlayhead, setCurrentTime, runtime, autoScrollAtPointer, timeAtClientX]);

  /**
   * While a clip gesture is live, keep stepping the scroll and re-deriving the
   * position each frame. Driving it from a frame loop rather than mousemove
   * means holding the pointer still at the edge keeps the timeline moving.
   */
  useEffect(() => {
    if (!isDragging && !isResizing && !groupGesture) return;

    let rafId: number;
    const step = () => {
      autoScrollAtPointer();
      if (isDragging) applyItemDrag();
      else if (isResizing) applyResize();
      else applyGroupGesture();
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);

    return () => cancelAnimationFrame(rafId);
  }, [isDragging, isResizing, groupGesture, autoScrollAtPointer, applyItemDrag, applyResize, applyGroupGesture]);

  useEffect(() => {
    if (isDragging) {
      window.addEventListener('mousemove', handleItemDrag);
      window.addEventListener('mouseup', handleItemDragEnd);
      window.addEventListener('blur', handleItemDragEnd);

      return () => {
        window.removeEventListener('mousemove', handleItemDrag);
        window.removeEventListener('mouseup', handleItemDragEnd);
        window.removeEventListener('blur', handleItemDragEnd);
      };
    }
  }, [isDragging, handleItemDrag, handleItemDragEnd]);

  useEffect(() => {
    if (isResizing) {
      window.addEventListener('mousemove', handleResize);
      window.addEventListener('mouseup', handleActualResizeEnd);
      window.addEventListener('blur', handleActualResizeEnd);

      return () => {
        window.removeEventListener('mousemove', handleResize);
        window.removeEventListener('mouseup', handleActualResizeEnd);
        window.removeEventListener('blur', handleActualResizeEnd);
      };
    }
  }, [isResizing, handleResize, handleActualResizeEnd]);

  useEffect(() => {
    if (!groupGesture) return;

    window.addEventListener('mousemove', handleGroupDrag);
    window.addEventListener('mouseup', handleGroupGestureEnd);
    window.addEventListener('blur', handleGroupGestureEnd);

    return () => {
      window.removeEventListener('mousemove', handleGroupDrag);
      window.removeEventListener('mouseup', handleGroupGestureEnd);
      window.removeEventListener('blur', handleGroupGestureEnd);
    };
  }, [groupGesture, handleGroupDrag, handleGroupGestureEnd]);

  useEffect(() => {
    if (isDraggingPlayhead) {
      window.addEventListener('mousemove', handlePlayheadDrag);
      window.addEventListener('mouseup', handlePlayheadDragEnd);
      window.addEventListener('blur', handlePlayheadDragEnd);

      return () => {
        window.removeEventListener('mousemove', handlePlayheadDrag);
        window.removeEventListener('mouseup', handlePlayheadDragEnd);
        window.removeEventListener('blur', handlePlayheadDragEnd);
      };
    }
  }, [isDraggingPlayhead, handlePlayheadDrag, handlePlayheadDragEnd]);

  const setTrackCollapsed = useCallback((trackId: string, collapsed: boolean) => {
    updateTrack(trackId, { collapsed });
  }, [updateTrack]);

  const toggleTrackLock = (trackId: string) => {
    const track = tracks.find((t) => t.id === trackId);
    if (track) {
      updateTrack(trackId, { locked: !track.locked });
    }
  };

  return (
    <div
      className="flex h-full flex-col bg-background text-[12px]"
      onContextMenu={(e) => e.preventDefault()}
      {...timelineFocus}
    >
      <div className="flex h-9 shrink-0 items-center gap-0.5 border-b border-border/60 px-1.5">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="icon" className={TOOL_BTN} onClick={handleStop} title="Stop">
            <Square className="h-3.5 w-3.5" {...SOLID_GLYPH} />
          </Button>
          <Button variant="ghost" size="icon" className={TOOL_BTN} onClick={handleSkipBackward} title="Step back">
            <SkipGlyph direction="back" className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className={TOOL_BTN}
            onClick={handlePlayPause}
            disabled={!animationsShown}
            title={animationsShown ? (playing ? 'Pause' : 'Play') : 'Playback is unavailable in Design Mode'}
          >
            {playing
              ? <Pause className="h-3.5 w-3.5" {...SOLID_GLYPH} />
              : <Play className="h-3.5 w-3.5" {...SOLID_GLYPH} />}
          </Button>
          <Button variant="ghost" size="icon" className={TOOL_BTN} onClick={handleSkipForward} title="Step forward">
            <SkipGlyph direction="forward" className="h-3.5 w-3.5" />
          </Button>
        </div>

        <Separator orientation="vertical" className="mx-1.5 h-4 bg-border/70" />

        {/* Time readout - recessed and monospaced so digits do not jitter */}
        <div className="flex items-center gap-1 rounded-[4px] bg-muted/60 px-2 py-[3px] text-[11px] leading-none">
          <CurrentTimeDisplay />
          <span className="text-muted-foreground/50">/</span>
          <span className="tabular-nums text-muted-foreground">
            {formatTime(duration)}
          </span>
        </div>

        <Separator orientation="vertical" className="mx-1.5 h-4 bg-border/70" />

        <Button
          variant="ghost"
          size="icon"
          className={cn(TOOL_BTN, loop && TOOL_BTN_ACTIVE)}
          onClick={() => setLoop(!loop)}
          title="Loop playback"
        >
          <Repeat className="h-3.5 w-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className={cn(TOOL_BTN, snapToGrid && TOOL_BTN_ACTIVE)}
          onClick={() => setSnapToGrid(!snapToGrid)}
          title="Snap to grid"
        >
          <Magnet className="h-3.5 w-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className={cn(TOOL_BTN, snapToEdges && TOOL_BTN_ACTIVE)}
          onClick={() => setSnapToEdges(!snapToEdges)}
          title="Snap to track edges, the playhead and the end of the scene"
        >
          <BetweenVerticalEnd className="h-3.5 w-3.5" />
        </Button>

        <div className="flex-1" />

        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" className={TOOL_BTN} onClick={handleZoomOut} title="Zoom out">
            <ZoomOut className="h-3.5 w-3.5" />
          </Button>
          <Slider
            value={[zoom]}
            onValueChange={([value]) => setZoom(value)}
            min={TIMELINE_MIN_ZOOM}
            max={TIMELINE_MAX_ZOOM}
            step={0.5}
            className="w-20"
          />
          <Button variant="ghost" size="icon" className={TOOL_BTN} onClick={handleZoomIn} title="Zoom in">
            <ZoomIn className="h-3.5 w-3.5" />
          </Button>
          <span className="w-9 text-right text-[11px] tabular-nums text-muted-foreground">
            {(zoom * 100).toFixed(0)}%
          </span>
        </div>
      </div>

      {/* Timeline Visualization - single scroll container so headers & tracks move together */}
      <ScrollArea
        ref={scrollViewportRef}
        className={cn(
          "flex-1 min-h-0 h-0",
          // Overlay scrollbars that stay out of the way until the panel is hovered
          "[&_[data-slot=scroll-area-scrollbar]]:border-0 [&_[data-slot=scroll-area-scrollbar]]:p-0",
          "[&_[data-slot=scroll-area-scrollbar]]:opacity-0 [&_[data-slot=scroll-area-scrollbar]]:transition-opacity",
          "hover:[&_[data-slot=scroll-area-scrollbar]]:opacity-100",
          "[&_[data-slot=scroll-area-scrollbar][data-orientation=vertical]]:w-1.5",
          "[&_[data-slot=scroll-area-scrollbar][data-orientation=horizontal]]:h-1.5",
          "[&_[data-slot=scroll-area-thumb]]:bg-foreground/25"
        )}
      >
        <div
          className="relative"
          style={{ width: `${Math.max(100, (totalDuration / 10000) * 100) * zoom}%`, minWidth: '100%' }}
        >
          <div className="sticky top-0 z-20 flex border-b border-border/60" style={{ height: `${RULER_HEIGHT}px` }}>
            <div
              className="sticky left-0 z-40 w-48 shrink-0 border-r border-border/60 bg-background flex items-center px-2"
            >
              <span className="text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground/70">Animations</span>
            </div>
            {/* Time Ruler fills remaining width. z-0 opens a stacking context so
                the ticks, labels and playhead handle inside cannot outrank the
                sticky label cell they scroll underneath. */}
            <div className="flex-1 relative z-0">
              <TimeRuler
                duration={duration}
                totalDuration={totalDuration}
                fps={fps}
                cellWidthPx={Math.max(0, contentWidthPx - TRACK_LABEL_WIDTH_PX)}
                scrollLeftPx={rulerScrollLeft}
                visibleWidthPx={Math.max(0, viewportWidth - TRACK_LABEL_WIDTH_PX)}
              />
              <PlayheadHandle totalDuration={totalDuration} onMouseDown={handlePlayheadDragStart} />
            </div>
          </div>

          {/* Body: sticky track-label column + scrollable timeline content.
              minHeight keeps the columns (and the playhead line) full-height
              even when the tracks do not fill the panel. */}
          <div
            className="relative flex"
            style={{ minHeight: `${Math.max(0, viewportHeight - RULER_HEIGHT)}px` }}
          >
            <div className="sticky left-0 z-10 w-48 shrink-0 border-r border-border/60 bg-background">
              {trackLayouts.map(({ track, isCollapsible, collapsed, height, depth, isGroup }) => {
                const obj = objectsMap.get(track.objectId);
                // A group's chevron folds the rows beneath it, so it reads from
                // the track's own flag rather than from the lane summary.
                const isFolded = isGroup ? (track.collapsed ?? false) : collapsed;
                const isSelected = selectedIds.includes(track.objectId);
                return (
                  <div
                    key={track.id}
                    className={cn(
                      'flex items-start gap-2 px-2 border-b border-border/40 transition-colors cursor-pointer',
                      isSelected
                        ? 'bg-accent text-accent-foreground'
                        : isGroup
                          ? 'bg-foreground/[0.03] hover:bg-foreground/[0.06]'
                          : 'bg-background hover:bg-foreground/[0.04]',
                    )}
                    style={{ height: `${height}px`, paddingLeft: `${8 + depth * 14}px` }}
                    onClick={(e) => handleTrackClick(e, track.objectId)}
                    onContextMenu={(e) => handleTrackContextMenu(e, track.objectId)}
                  >
                    <div className="flex flex-1 min-w-0 items-center gap-2 h-12">
                      <Button
                        variant="ghost"
                        size="icon"
                        className={cn(TOOL_BTN, 'shrink-0', !isCollapsible && 'opacity-30')}
                        disabled={!isCollapsible}
                        onClick={(e) => {
                          e.stopPropagation();
                          setTrackCollapsed(track.id, !isFolded);
                        }}
                        title={
                          isGroup
                            ? (isFolded ? 'Show group contents' : 'Hide group contents')
                            : !isCollapsible
                              ? 'Only one animation on this object'
                              : isFolded
                                ? 'Expand animations'
                                : 'Collapse animations'
                        }
                      >
                        {isFolded ? (
                          <ChevronRight className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className={cn(TOOL_BTN, 'shrink-0')}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleTrackLock(track.id);
                        }}
                      >
                        {track.locked ? (
                          <Lock className="h-3.5 w-3.5" />
                        ) : (
                          <Unlock className="h-3.5 w-3.5" />
                        )}
                      </Button>
                      {isGroup && <SquareDashed className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
                      <span
                        className={cn(
                          'flex-1 min-w-0 truncate text-[12px]',
                          isGroup ? 'font-medium' : '',
                        )}
                      >
                        {obj ? (obj.props.name || obj.id) : track.id}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Timeline tracks content. z-0 opens a stacking context, so every
                clip, keyframe and playhead inside is clamped below it no matter
                what z-index they carry. Panel ladder, low to high:
                tracks (0) < label column (10) < sticky header row (20). */}
            <div className="flex-1 relative z-0">
              <PlayheadLine totalDuration={totalDuration} />
              {snapGuide !== null && (
                <SnapGuideLine time={snapGuide} totalDuration={totalDuration} />
              )}
              <TimelineTracks
                trackLayouts={trackLayouts}
                objects={objects}
                duration={duration}
                totalDuration={totalDuration}
                selectedItemId={selectedItemId}
                selectedItemIds={selectedItemIds}
                isDragging={isDragging}
                isResizing={isResizing}
                dragDelta={dragDelta}
                resizeStartDelta={resizeStartDelta}
                resizeEndDelta={resizeEndDelta}
                draggingItem={draggingItem}
                draggingItemIds={draggingItemIds}
                resizingItem={resizingItem}
                resizeEdge={resizeEdge}
                onItemMouseDown={(e, id) => {
                  const target = e.target as HTMLElement;
                  if (!target.classList.contains('resize-handle')) {
                    handleItemDragStart(e, id);
                  }
                }}
                onItemClick={(e, id) => {
                  e.stopPropagation();
                  handleItemClick(e, id);
                }}
                onResizeStart={handleResizeStart}
                onSeek={handleSeek}
                onSetCollapsed={setTrackCollapsed}
                groupGesture={groupGesture}
                groupDelta={groupDelta}
                onGroupGestureStart={handleGroupGestureStart}
                onTrackContextMenu={handleTrackContextMenu}
                onItemContextMenu={handleItemContextMenu}
                onBackgroundMouseDown={armSeek}
                timelineRef={timelineRef}
              />
            </div>
          </div>
        </div>
        <ScrollBar orientation="horizontal" />
        <ScrollBar orientation="vertical" />
      </ScrollArea>

      <ObjectContextMenu owner="timeline-track" />
      <AnimationContextMenu
        owner="timeline-item"
        animationId={menuItem?.animationId ?? null}
        targetObjectId={menuItem?.objectId}
      />
    </div>
  );
}