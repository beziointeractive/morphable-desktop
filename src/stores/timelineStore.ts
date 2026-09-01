/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { create } from 'zustand';
import type { SceneObject, Animation, ObjectProps } from '@/engine/Types';
import { MIN_FPS, MAX_FPS, MS_PER_SECOND, TIMELINE_MIN_ZOOM, TIMELINE_MAX_ZOOM } from '@/lib/core/constants';
import { getMediaDelay, getMediaEnd } from '@/lib/timeline/mediaTiming';
import { MIN_CLIP_MS } from '@/lib/spatial/clipBounds';
import { clamp } from '@/lib/core/utils';
import { isPointAnimation } from '@/lib/animation/animationTiming';
import { nextFrameTime, previousFrameTime } from '@/lib/timeline/frameGrid';
import type { TrackViewState } from '@/types/project';

/**
 * What a row should be restored to, or nothing when the user never touched it.
 *
 * Spread over a freshly built track, so an absent entry leaves the defaults
 * exactly as the rebuild wrote them.
 */
function rowState(
  states: Record<string, TrackViewState>,
  objectId: string,
): TrackViewState {
  return states[objectId] ?? {};
}
import { useRuntimeStore } from './runtimeStore';

// Define our own TimelineItem interface since @twick/timeline doesn't export it
export interface TimelineItem {
  id: string;
  start: number;
  end: number;
  data?: {
    objectId?: string;
    type?: string;
    name?: string;
    animationId?: string;
    from?: Partial<ObjectProps>;
    to?: Partial<ObjectProps>;
    anim?: Animation;
    mediaType?: 'video' | 'audio';
  };
}

export interface TimelineTrack {
  id: string;
  objectId: string;
  animations: TimelineItem[];
  locked: boolean;
  /**
   * Whether the object's animations are summarised into one row.
   * Undefined means expanded; a track with a single animation never collapses.
   */
  collapsed?: boolean;
}

interface TimelineStore {
  items: TimelineItem[];
  tracks: TimelineTrack[];
  /**
   * How each row was left, keyed by the object it belongs to.
   *
   * Apart from `tracks`, because that list is rebuilt from the animations every
   * time they change and from nothing at all when the scene changes — so a lock
   * or a collapse stored on the track itself was thrown away for no reason the
   * user could see. This survives both, and the view block saves it.
   */
  trackStates: Record<string, TrackViewState>;
  currentTime: number;
  duration: number;
  fps: number;
  playing: boolean;
  isScrubbing: boolean;
  /**
   * Whether an export is driving the playhead.
   *
   * Kept beside `playing` and `isScrubbing` because it is the third of the same
   * kind: the runtime is being stepped by something other than the user, and
   * anything that exists to keep the screen in step with it is work nobody sees.
   */
  isExporting: boolean;
  zoom: number;
  selectedItemId: string | null;
  selectedItemIds: string[];
  loop: boolean;
  /**
   * Whether a clip or the playhead latches onto the fixed time grid.
   *
   * Held here rather than in the panel so it survives the panel unmounting —
   * docking it elsewhere used to reset both toggles — and so a project can save
   * how its author was working.
   */
  snapToGrid: boolean;
  /** Whether they latch onto clip edges, the playhead and the end of the scene. */
  snapToEdges: boolean;

  setCurrentTime: (time: number) => void;
  setDuration: (duration: number) => void;
  setFps: (fps: number) => void;
  setIsScrubbing: (isScrubbing: boolean) => void;
  setIsExporting: (isExporting: boolean) => void;
  setZoom: (zoom: number) => void;
  setLoop: (loop: boolean) => void;
  setSnapToGrid: (snapToGrid: boolean) => void;
  setSnapToEdges: (snapToEdges: boolean) => void;
  setSelectedItem: (id: string | null) => void;
  setSelectedItems: (ids: string[]) => void;
  toggleSelectedItem: (id: string) => void;

  updateTrack: (trackId: string, data: Partial<TimelineTrack>) => void;
  /** Replaces every remembered row state, for a project being opened. */
  setTrackStates: (states: Record<string, TrackViewState>) => void;

  syncFromObjects: (objects: SceneObject[]) => void;
  syncAnimations: (animations: Animation[]) => void;

  play: () => void;
  pause: () => void;
  stop: () => void;
  seek: (time: number) => void;
  skipForward: () => void;
  skipBackward: () => void;

  getTotalDuration: () => number;
}

/**
 * The shortest span the timeline can draw against.
 *
 * A rendering floor, not a rule about documents. Everything the panel positions
 * is `time / totalDuration`, so a duration at or near zero puts every clip, the
 * playhead and every tick at the same place — or at Infinity. The scene keeps
 * whatever length it says it has; this only bounds what is drawn.
 *
 * One millisecond rather than the second it used to be. A second is long enough
 * to be a document rule in disguise: a scene of 500ms was silently doubled by
 * the transport, so the ruler and the readout disagreed with the length the
 * exporter renders.
 */
const MIN_DRAWABLE_DURATION_MS = 1;

/**
 * The frame the playback loop is waiting on, or null when it is not running.
 *
 * Module scope rather than store state: nothing renders from it, and putting it
 * in the store would make every frame a state change.
 */
let playbackFrame: number | null = null;

/**
 * Advances the playhead while the transport is running.
 *
 * Owned by the store rather than by the timeline panel, which is where it used
 * to live. The dock unmounts a closed panel's body, so closing the timeline took
 * the loop with it: Space still started the runtime, and it then free-ran with
 * nothing advancing the playhead, nothing looping it and nothing stopping it at
 * the end of the scene.
 *
 * The runtime is reached through its own store at call time. That is a circular
 * import on paper — `runtimeStore` imports this module — but neither touches the
 * other while its module body is evaluating, so the binding is resolved by the
 * time a frame runs.
 */
function stepPlayback(): void {
    const store = useTimelineStore.getState();

    if (!store.playing) {
        playbackFrame = null;
        return;
    }

    const { runtime } = useRuntimeStore.getState();
    // The scene's own length, not `getTotalDuration()`. They differ when a clip
    // outlives the scene, and the exporter renders the scene's length — so
    // playing further would preview something the export will not contain.
    const end = store.duration;

    // Read from the runtime, not integrated here. There were two clocks —
    // this one accumulating `performance.now()` deltas and the runtime
    // accumulating its own from a different origin — married only at the
    // transport's edges, so everything between a play and the next pause was a
    // window where the ruler said one time and the engine believed another.
    //
    // The position is the runtime's; the bounds stay here. That split is the
    // whole of it: the runtime knows where the playhead is because it is the
    // thing moving it, and the transport knows where the scene ends because
    // that is a decision about what the user is previewing.
    if (!runtime) {
        // Nothing to read a position from, so nothing is playing. Said plainly
        // rather than left to spin: with the position no longer integrated
        // here, a missing runtime is a transport asking a frame at a time for a
        // number that will never change.
        store.pause();
        return;
    }

    const next = runtime.getPlayheadTime();

    if (next < end) {
        store.setCurrentTime(next);
    } else if (store.loop) {
        store.setCurrentTime(0);
        runtime?.resumeAll(0);
    } else {
        // Told where the playhead landed rather than left to read its own
        // clock, which stopped at the last animation rather than at the end.
        store.pause();
        store.setCurrentTime(end);
        runtime?.pauseAll(end);
        return;
    }

    playbackFrame = requestAnimationFrame(stepPlayback);
}

/**
 * Starts the loop if it is not already running.
 *
 * The guard is what keeps one press from stacking loops: `play` is reachable
 * from the transport button, the Space shortcut and a restored session, and two
 * loops would advance the playhead at twice the speed.
 *
 * There are no frames to schedule outside a browser. The store is otherwise
 * plain state and is exercised without a window, so this reports the transport
 * as running and simply does not animate rather than throwing.
 */
function startPlayback(): void {
    if (playbackFrame !== null) return;
    if (typeof requestAnimationFrame === 'undefined') return;

    playbackFrame = requestAnimationFrame(stepPlayback);
}

/** Stops the loop. Safe to call when it is not running. */
function stopPlayback(): void {
    if (playbackFrame === null) return;
    cancelAnimationFrame(playbackFrame);
    playbackFrame = null;
}

export const useTimelineStore = create<TimelineStore>((set, get) => ({
  items: [],
  tracks: [],
  trackStates: {},
  currentTime: 0,
  duration: 10000, // 10 seconds default
  fps: 30,
  playing: false,
  isScrubbing: false,
  isExporting: false,
  zoom: 1,
  selectedItemId: null,
  selectedItemIds: [],
  loop: false,
  snapToGrid: true,
  snapToEdges: true,

  setIsScrubbing: (isScrubbing: boolean) => set({ isScrubbing }),

  setIsExporting: (isExporting: boolean) => set({ isExporting }),

  /**
   * Moves the playhead, clamped to what the timeline actually spans.
   *
   * Deliberately does *not* wrap for `loop`. Looping is a property of playback
   * and the playback loop applies it explicitly; applying it here meant every
   * caller wrapped — so with loop on, clicking the ruler past the scene's end
   * sent the playhead to zero while the canvas was seeked to where the user had
   * clicked, and restoring a saved playhead past the end silently opened the
   * project at frame zero.
   */
  setCurrentTime: (time: number) => {
    const maxTime = get().getTotalDuration();
    set({ currentTime: Math.max(0, Math.min(time, maxTime)) });
  },

  setDuration: (duration: number) => {
    set({ duration: Math.max(MIN_DRAWABLE_DURATION_MS, duration) });
  },

  setFps: (fps: number) => {
    set({ fps: Math.max(MIN_FPS, Math.min(fps, MAX_FPS)) });
  },

  setZoom: (zoom: number) => {
    set({ zoom: clamp(zoom, TIMELINE_MIN_ZOOM, TIMELINE_MAX_ZOOM) });
  },

  setLoop: (loop: boolean) => {
    set({ loop });
  },

  setSnapToGrid: (snapToGrid: boolean) => {
    set({ snapToGrid });
  },

  setSnapToEdges: (snapToEdges: boolean) => {
    set({ snapToEdges });
  },

  setSelectedItem: (id: string | null) => {
    set({
      selectedItemId: id,
      selectedItemIds: id ? [id] : [],
    });
  },

  setSelectedItems: (ids: string[]) => {
    set({
      selectedItemIds: ids,
      selectedItemId: ids.length > 0 ? ids[ids.length - 1] : null,
    });
  },

  toggleSelectedItem: (id: string) => {
    set((state) => {
      const exists = state.selectedItemIds.includes(id);
      const nextIds = exists
        ? state.selectedItemIds.filter((item) => item !== id)
        : [...state.selectedItemIds, id];
      return {
        selectedItemIds: nextIds,
        selectedItemId: nextIds.length > 0 ? nextIds[nextIds.length - 1] : null,
      };
    });
  },

  updateTrack: (trackId: string, data: Partial<TimelineTrack>) => {
    set((state) => {
      const tracks = state.tracks.map((track) =>
        track.id === trackId ? { ...track, ...data } : track
      );

      // Remembered as well as applied, so the next rebuild of `tracks` — which
      // happens on every animation change and on every scene switch — can put
      // it back. Only the two the user sets; everything else on a track is
      // derived from the animations and belongs to the rebuild.
      const changed = tracks.find((track) => track.id === trackId);
      if (!changed) return { tracks };

      const remembered: TrackViewState = {};
      if (changed.locked) remembered.locked = true;
      if (changed.collapsed) remembered.collapsed = true;

      const trackStates = { ...state.trackStates };
      if (remembered.locked || remembered.collapsed) {
        trackStates[changed.objectId] = remembered;
      } else {
        // A row back at its defaults is an absent entry, so an untouched
        // project saves nothing here at all.
        delete trackStates[changed.objectId];
      }

      return { tracks, trackStates };
    });
  },

  setTrackStates: (states: Record<string, TrackViewState>) => {
    set((state) => ({
      trackStates: states,
      tracks: state.tracks.map((track) => ({ ...track, ...rowState(states, track.objectId) })),
    }));
  },

  syncFromObjects: (objects: SceneObject[]) => {
    set((state) => {
      const existingTrackMap = new Map(state.tracks.map((t) => [t.objectId, t]));
      let tracksChanged = state.tracks.length !== objects.length;
      const newTracks: TimelineTrack[] = [];
      const mediaItems: TimelineItem[] = [];

      for (const obj of objects) {
        const trackId = `track_${obj.id}`;

        const existingTrack = existingTrackMap.get(obj.id);
        if (existingTrack) {
          newTracks.push(existingTrack);
        } else {
          tracksChanged = true;
          newTracks.push({
            id: trackId,
            objectId: obj.id,
            animations: [],
            locked: false,
            // From what the user left, not from the defaults: this branch runs
            // for every row of a scene the user has just switched back to.
            ...rowState(state.trackStates, obj.id),
          });
        }

        if (obj.type === 'audio' || obj.type === 'video') {
          // The bar is a picture of the play window, so it is measured with
          // the module the runtime and the mixer measure it with. Working the
          // same arithmetic out a second time here is how a video whose
          // metadata had not loaded came to be drawn ten seconds long and
          // played for none: this invented a ten-second default duration and
          // `getMediaEnd` used zero.
          //
          // The floor is a drawing floor and nothing more — a clip of unknown
          // length has to stay grabbable without claiming to hold footage.
          const start = Math.max(0, getMediaDelay(obj.props) * MS_PER_SECOND);
          const end = Math.max(start + MIN_CLIP_MS, getMediaEnd(obj.props) * MS_PER_SECOND);

          mediaItems.push({
            id: `media_${obj.id}`,
            start,
            end,
            data: {
              objectId: obj.id,
              type: 'media',
              name: obj.props.name || (obj.type === 'audio' ? 'Audio Track' : 'Video Track'),
              mediaType: obj.type,
            },
          });
        }
      }

      const currentMediaItems = state.items.filter((i) => i.data?.type === 'media');
      const mediaChanged = currentMediaItems.length !== mediaItems.length ||
        mediaItems.some((m, idx) => {
          const cur = currentMediaItems[idx];
          return !cur || cur.id !== m.id || cur.start !== m.start || cur.end !== m.end || cur.data?.name !== m.data?.name;
        });

      if (!tracksChanged && !mediaChanged) {
        return state;
      }

      const animationItems = state.items.filter(i => i.data?.type === 'animation');

      return {
        tracks: tracksChanged ? newTracks : state.tracks,
        items: mediaChanged ? [...animationItems, ...mediaItems] : state.items,
      };
    });
  },

  syncAnimations: (animations: Animation[]) => {
    set((state) => {
      const currentAnimItems = state.items.filter((i) => i.data?.type === 'animation');
      if (currentAnimItems.length === animations.length) {
        let same = true;
        for (let i = 0; i < animations.length; i++) {
          const anim = animations[i];
          const cur = currentAnimItems[i];
          if (!cur || cur.id !== anim.id || cur.data?.anim !== anim) {
            same = false;
            break;
          }
        }
        if (same) {
          return state;
        }
      }

      const otherItems = state.items.filter((i) => i.data?.type !== 'animation');

      const animationItems = animations.map((anim) => {
        const isPoint = isPointAnimation(anim);
        return {
          id: anim.id,
          start: anim.delay,
          end: isPoint ? anim.delay : anim.delay + anim.duration,
          layer: 0,
          data: {
            animationId: anim.id,
            objectId: anim.objId,
            type: 'animation',
            from: anim.from,
            to: anim.to,
            anim,
          },
        };
      });

      return { items: [...otherItems, ...animationItems] };
    });
  },

  // Playback control. The loop is started and stopped here rather than by an
  // effect in the timeline panel, so it outlives that panel being closed.
  play: () => {
    set({ playing: true });
    startPlayback();
  },

  pause: () => {
    set({ playing: false });
    stopPlayback();
  },

  stop: () => {
    set({ playing: false, currentTime: 0 });
    stopPlayback();
  },

  seek: (time: number) => {
    get().setCurrentTime(time);
  },

  // Onto a frame, not by a frame. Adding `1000 / fps` to wherever the playhead
  // happened to be meant it never landed on a boundary and the offset
  // compounded, so the frame the canvas showed and the frame the exporter would
  // write were different frames for the rest of the session.
  skipForward: () => {
    const { currentTime, fps } = get();
    get().setCurrentTime(nextFrameTime(currentTime, fps, get().getTotalDuration()));
  },

  skipBackward: () => {
    const { currentTime, fps } = get();
    get().setCurrentTime(previousFrameTime(currentTime, fps));
  },

  getTotalDuration: () => {
    const { items, duration } = get();
    if (items.length === 0) return duration;

    const maxEnd = Math.max(...items.map((item) => item.end));
    return Math.max(maxEnd, duration);
  },
}));