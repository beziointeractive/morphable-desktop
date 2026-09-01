/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { useTimelineStore } from './timelineStore';
import { MIN_CLIP_MS } from '@/lib/spatial/clipBounds';
import { timeAtFrame } from '@/lib/timeline/frameGrid';
import { DEFAULT_FPS } from '@/lib/core/constants';
import { useRuntimeStore } from './runtimeStore';
import type { SceneObject } from '@/engine/Types';

/**
 * The transport, which is the half of the timeline that is pure state.
 *
 * The panel that drives it cannot be mounted here — `vitest.config.ts` runs in
 * the `node` environment — but the playhead arithmetic does not need a DOM, and
 * it is where the seek defects lived.
 */

const DURATION = 10_000;

function reset(patch: Partial<ReturnType<typeof useTimelineStore.getState>> = {}) {
    useTimelineStore.setState({
        items: [],
        tracks: [],
        currentTime: 0,
        duration: DURATION,
        fps: DEFAULT_FPS,
        playing: false,
        loop: false,
        ...patch,
    });
}


/**
 * A frame the test advances by hand.
 *
 * The store schedules through `requestAnimationFrame`, which does not exist
 * under the runner — and the guard for that is what otherwise makes the
 * playback loop untestable here rather than merely un-animated.
 */
function installFrameClock() {
    const queued: Array<() => void> = [];
    const previous = globalThis.requestAnimationFrame;
    const previousCancel = globalThis.cancelAnimationFrame;

    globalThis.requestAnimationFrame = ((cb: () => void) => queued.push(cb)) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = (() => { queued.length = 0; }) as typeof cancelAnimationFrame;

    return {
        /** Run whichever frame is waiting. */
        step() {
            const due = queued.splice(0, queued.length);
            due.forEach(cb => cb());
        },
        restore() {
            globalThis.requestAnimationFrame = previous;
            globalThis.cancelAnimationFrame = previousCancel;
        },
    };
}

describe('setCurrentTime', () => {
    beforeEach(() => reset());

    it('does not wrap to zero when loop is on', () => {
        // The rewind used to live here rather than in the playback loop, so it
        // fired for every caller: with loop on, clicking the ruler past the
        // scene's end put the playhead at zero while the canvas was seeked to
        // where the user clicked.
        reset({ loop: true });

        useTimelineStore.getState().setCurrentTime(DURATION);
        expect(useTimelineStore.getState().currentTime).toBe(DURATION);

        useTimelineStore.getState().setCurrentTime(DURATION - 1);
        expect(useTimelineStore.getState().currentTime).toBe(DURATION - 1);
    });

    it('clamps to the span the timeline actually covers', () => {
        useTimelineStore.getState().setCurrentTime(DURATION + 5_000);
        expect(useTimelineStore.getState().currentTime).toBe(DURATION);

        useTimelineStore.getState().setCurrentTime(-500);
        expect(useTimelineStore.getState().currentTime).toBe(0);
    });

    it('lets a clip that outlives the scene extend the reachable range', () => {
        reset({
            items: [{ id: 'a', trackId: 't', start: 0, end: 14_000 }] as never,
        });

        useTimelineStore.getState().setCurrentTime(13_000);
        expect(useTimelineStore.getState().currentTime).toBe(13_000);
    });
});

describe('seek', () => {
    beforeEach(() => reset());

    it('restores a saved playhead unchanged when the duration allows it', () => {
        // A project is restored by seeking to the saved playhead. With the loop
        // wrap in this setter, restoring a project whose playhead sat at the end
        // silently opened it at frame zero.
        reset({ loop: true, duration: 30_000 });

        useTimelineStore.getState().seek(30_000);
        expect(useTimelineStore.getState().currentTime).toBe(30_000);
    });
});

describe('frame stepping', () => {
    beforeEach(() => reset({ fps: 25 }));

    it('steps by one frame in each direction from a position on the grid', () => {
        useTimelineStore.getState().setCurrentTime(1_000);

        useTimelineStore.getState().skipForward();
        expect(useTimelineStore.getState().currentTime).toBe(1_040);

        useTimelineStore.getState().skipBackward();
        expect(useTimelineStore.getState().currentTime).toBe(1_000);
    });

    it('steps onto a frame from a position between two', () => {
        // This used to add a frame's worth of milliseconds to wherever the
        // playhead was, so from 1234ms it went to 1274 and then 1314 — never
        // onto a boundary, and compounding from the first press onwards. The
        // test that stood here asserted that behaviour and so pinned it in.
        useTimelineStore.getState().setCurrentTime(1_234);

        useTimelineStore.getState().skipForward();
        expect(useTimelineStore.getState().currentTime).toBe(timeAtFrame(31, 25));

        useTimelineStore.getState().skipBackward();
        expect(useTimelineStore.getState().currentTime).toBe(timeAtFrame(30, 25));
    });

    it('lands the first press back on the frame already on screen', () => {
        useTimelineStore.getState().setCurrentTime(1_234);

        useTimelineStore.getState().skipBackward();
        expect(useTimelineStore.getState().currentTime).toBe(timeAtFrame(30, 25));
    });

    it('does not step past either end', () => {
        useTimelineStore.getState().setCurrentTime(0);
        useTimelineStore.getState().skipBackward();
        expect(useTimelineStore.getState().currentTime).toBe(0);

        useTimelineStore.getState().setCurrentTime(DURATION);
        useTimelineStore.getState().skipForward();
        expect(useTimelineStore.getState().currentTime).toBe(DURATION);
    });
});

describe('media clip bars', () => {
    /** Rebuilds the tracks from a set of objects and returns the media item. */
    function mediaItemFor(props: Record<string, unknown>) {
        reset();
        useTimelineStore.getState().syncFromObjects([
            { id: 'v1', type: 'video', props } as never,
        ]);
        return useTimelineStore.getState().items.find(i => i.id === 'media_v1');
    }

    it('draws a clip of known length exactly as long as it plays', () => {
        const item = mediaItemFor({ mediaDelay: 2, duration: 6 });

        expect(item?.start).toBe(2000);
        expect(item?.end).toBe(8000);
    });

    it('honours a stop time', () => {
        const item = mediaItemFor({ mediaDelay: 2, duration: 30, mediaStopAt: 6 });

        expect(item?.start).toBe(2000);
        expect(item?.end).toBe(6000);
    });

    it('takes the start offset off the remaining length', () => {
        const item = mediaItemFor({ mediaDelay: 1, duration: 10, mediaStartOffset: 4 });

        expect(item?.end).toBe(1000 + 6000);
    });

    it('draws a stub, not ten seconds, for a clip whose length is unknown', () => {
        // B-57: this invented a ten-second default while `getMediaEnd` used
        // zero, so the bar claimed ten seconds of footage the runtime would
        // play none of.
        const item = mediaItemFor({ mediaDelay: 2 });

        expect(item?.start).toBe(2000);
        expect(item?.end).toBe(2000 + MIN_CLIP_MS);
    });
});

describe('the transport owns the playback loop', () => {
    beforeEach(() => reset());

    it('is not running until play is pressed', () => {
        expect(useTimelineStore.getState().playing).toBe(false);
    });

    it('starts and stops with the transport', () => {
        useTimelineStore.getState().play();
        expect(useTimelineStore.getState().playing).toBe(true);

        useTimelineStore.getState().pause();
        expect(useTimelineStore.getState().playing).toBe(false);
    });

    it('stop rewinds as well as halting', () => {
        useTimelineStore.getState().setCurrentTime(4_000);
        useTimelineStore.getState().play();

        useTimelineStore.getState().stop();

        expect(useTimelineStore.getState().playing).toBe(false);
        expect(useTimelineStore.getState().currentTime).toBe(0);
    });

    it('stops rather than spinning when there is no runtime to read', () => {
        // The transport no longer integrates a position of its own — it reads
        // the runtime's — so with no runtime there is no number that will ever
        // change, and asking for one a frame at a time is not playback.
        const clock = installFrameClock();
        useRuntimeStore.setState({ runtime: null });

        useTimelineStore.getState().play();
        clock.step();

        expect(useTimelineStore.getState().playing).toBe(false);
        clock.restore();
    });

    it('survives a second play without starting a second loop', () => {
        // B-55: the loop lives here rather than in the timeline panel, whose
        // body the dock unmounts when the panel is closed — so playback used to
        // carry on with nothing advancing the playhead or stopping it at the
        // end. Guarding the start is what keeps one press from stacking loops.
        useTimelineStore.getState().play();
        useTimelineStore.getState().play();
        useTimelineStore.getState().pause();

        expect(useTimelineStore.getState().playing).toBe(false);
    });
});

describe('a row the user locked or collapsed', () => {
    const box = (id: string) => ({
        id, type: 'box', props: { x: 0, y: 0, width: 10, height: 10 },
    } as unknown as SceneObject);

    beforeEach(() => reset({ trackStates: {} }));

    it('remembers a lock apart from the track list', () => {
        // `tracks` is rebuilt from the animations on every change and from
        // nothing at all when the scene changes, so a lock stored on the track
        // was thrown away for no reason the user could see.
        useTimelineStore.getState().syncFromObjects([box('a')]);
        useTimelineStore.getState().updateTrack('track_a', { locked: true });

        expect(useTimelineStore.getState().trackStates['a']).toEqual({ locked: true });
    });

    it('puts the lock back when the rows are rebuilt', () => {
        useTimelineStore.getState().syncFromObjects([box('a')]);
        useTimelineStore.getState().updateTrack('track_a', { locked: true });

        // What a scene switch does: the rows go, and come back.
        useTimelineStore.setState({ tracks: [] });
        useTimelineStore.getState().syncFromObjects([box('a')]);

        expect(useTimelineStore.getState().tracks[0].locked).toBe(true);
    });

    it('puts a collapse back the same way', () => {
        useTimelineStore.getState().syncFromObjects([box('a')]);
        useTimelineStore.getState().updateTrack('track_a', { collapsed: true });

        useTimelineStore.setState({ tracks: [] });
        useTimelineStore.getState().syncFromObjects([box('a')]);

        expect(useTimelineStore.getState().tracks[0].collapsed).toBe(true);
    });

    it('forgets a row put back to its defaults', () => {
        // An untouched project saves nothing here at all.
        useTimelineStore.getState().syncFromObjects([box('a')]);
        useTimelineStore.getState().updateTrack('track_a', { locked: true });
        useTimelineStore.getState().updateTrack('track_a', { locked: false });

        expect(useTimelineStore.getState().trackStates).toEqual({});
    });

    it('restores what a project was saved with', () => {
        useTimelineStore.getState().syncFromObjects([box('a'), box('b')]);

        useTimelineStore.getState().setTrackStates({ b: { locked: true, collapsed: true } });

        const byId = Object.fromEntries(
            useTimelineStore.getState().tracks.map(track => [track.objectId, track]),
        );
        expect(byId.a.locked).toBe(false);
        expect(byId.b.locked).toBe(true);
        expect(byId.b.collapsed).toBe(true);
    });
});

describe('timeline item selection', () => {
    beforeEach(() => reset({ selectedItemId: null, selectedItemIds: [] }));

    it('selects a single item with setSelectedItem', () => {
        useTimelineStore.getState().setSelectedItem('item-1');
        expect(useTimelineStore.getState().selectedItemId).toBe('item-1');
        expect(useTimelineStore.getState().selectedItemIds).toEqual(['item-1']);

        useTimelineStore.getState().setSelectedItem(null);
        expect(useTimelineStore.getState().selectedItemId).toBeNull();
        expect(useTimelineStore.getState().selectedItemIds).toEqual([]);
    });

    it('selects multiple items with setSelectedItems', () => {
        useTimelineStore.getState().setSelectedItems(['item-1', 'item-2', 'item-3']);
        expect(useTimelineStore.getState().selectedItemIds).toEqual(['item-1', 'item-2', 'item-3']);
        expect(useTimelineStore.getState().selectedItemId).toBe('item-3');

        useTimelineStore.getState().setSelectedItems([]);
        expect(useTimelineStore.getState().selectedItemId).toBeNull();
        expect(useTimelineStore.getState().selectedItemIds).toEqual([]);
    });

    it('toggles item selection with toggleSelectedItem', () => {
        useTimelineStore.getState().toggleSelectedItem('item-1');
        expect(useTimelineStore.getState().selectedItemIds).toEqual(['item-1']);
        expect(useTimelineStore.getState().selectedItemId).toBe('item-1');

        useTimelineStore.getState().toggleSelectedItem('item-2');
        expect(useTimelineStore.getState().selectedItemIds).toEqual(['item-1', 'item-2']);
        expect(useTimelineStore.getState().selectedItemId).toBe('item-2');

        useTimelineStore.getState().toggleSelectedItem('item-1');
        expect(useTimelineStore.getState().selectedItemIds).toEqual(['item-2']);
        expect(useTimelineStore.getState().selectedItemId).toBe('item-2');

        useTimelineStore.getState().toggleSelectedItem('item-2');
        expect(useTimelineStore.getState().selectedItemIds).toEqual([]);
        expect(useTimelineStore.getState().selectedItemId).toBeNull();
    });
});
