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
import { LANE_HEIGHT, MAX_STORED_LANE, assignLanes, laneCount, laneFromDrag, laneOnDrop } from './timelineLanes';
import type { LaneSpan } from './timelineLanes';

const bar = (id: string, start: number, end: number, lane?: number): LaneSpan =>
    ({ id, start, end, lane, point: false });

const point = (id: string, at: number, lane?: number): LaneSpan =>
    ({ id, start: at, end: at, lane, point: true });

const lanesOf = (spans: LaneSpan[]) => Object.fromEntries(assignLanes(spans));

describe('assignLanes — packing by timing', () => {
    it('keeps clips that do not overlap on one lane', () => {
        expect(lanesOf([bar('a', 0, 100), bar('b', 200, 300)])).toEqual({ a: 0, b: 0 });
    });

    it('opens a lane for a clip that overlaps one already placed', () => {
        expect(lanesOf([bar('a', 0, 300), bar('b', 100, 400)])).toEqual({ a: 0, b: 1 });
    });

    it('lets two clips that merely touch share a lane', () => {
        // Touching is not overlapping, which is the rule the packer has always
        // used; a clip ending where the next begins should not open a row.
        expect(lanesOf([bar('a', 0, 100), bar('b', 100, 200)])).toEqual({ a: 0, b: 0 });
    });

    it('reuses the first lane that is free again', () => {
        const lanes = lanesOf([bar('a', 0, 300), bar('b', 100, 200), bar('c', 400, 500)]);
        expect(lanes).toEqual({ a: 0, b: 1, c: 0 });
    });

    it('packs in time order however the spans arrive', () => {
        const forwards = lanesOf([bar('a', 0, 300), bar('b', 100, 400)]);
        const backwards = lanesOf([bar('b', 100, 400), bar('a', 0, 300)]);
        expect(backwards).toEqual(forwards);
    });
});

describe('assignLanes — a lane the user placed', () => {
    it('honours it even when the lane above is free', () => {
        // The whole point of storing a lane: a clip put on lane 1 stays there
        // rather than being packed back up into the empty lane 0.
        expect(lanesOf([bar('a', 0, 100, 1)])).toEqual({ a: 1 });
    });

    it('makes the packer go around it rather than through it', () => {
        const lanes = lanesOf([bar('placed', 0, 300, 0), bar('packed', 100, 400)]);
        expect(lanes).toEqual({ placed: 0, packed: 1 });
    });

    it('lets the packer use the rest of a lane a placed clip does not fill', () => {
        const lanes = lanesOf([bar('placed', 0, 100, 0), bar('packed', 200, 300)]);
        expect(lanes).toEqual({ placed: 0, packed: 0 });
    });

    it('separates two placed clips that would overlap on one lane', () => {
        // A stored lane is a preference, not a licence to sit on top of
        // something: intersecting clips are pushed apart however they got there.
        expect(lanesOf([bar('a', 0, 300, 2), bar('b', 100, 400, 2)])).toEqual({ a: 2, b: 3 });
    });

    it('pushes the one that arrives on top, not the one already there', () => {
        // In start order, so the answer does not depend on which the caller
        // happened to list first.
        expect(lanesOf([bar('late', 100, 400, 1), bar('early', 0, 300, 1)]))
            .toEqual({ early: 1, late: 2 });
    });

    it('pushes down from the lane that was asked for, not back to the top', () => {
        // Lane 0 is free, but a clip aimed at lane 2 belongs near lane 2.
        expect(lanesOf([bar('a', 0, 300, 2), bar('b', 100, 400, 2)]).b).toBe(3);
    });

    it('gives the lane back once the clip it was pushed off moves away', () => {
        const shared = lanesOf([bar('a', 0, 300, 1), bar('b', 100, 400, 1)]);
        expect(shared).toEqual({ a: 1, b: 2 });
        // `a` has moved clear, so `b` returns to the lane it asked for.
        expect(lanesOf([bar('a', 0, 50, 1), bar('b', 100, 400, 1)])).toEqual({ a: 1, b: 1 });
    });

    it('takes the lane back from a clip that was only ever packed there', () => {
        // The clip pushed down by an overlap has no lane of its own, so aiming
        // it at the top gets it: what was there is packed, and packing moves.
        expect(lanesOf([bar('a', 0, 300), bar('b', 100, 400)])).toEqual({ a: 0, b: 1 });
        expect(lanesOf([bar('a', 0, 300), bar('b', 100, 400, 0)])).toEqual({ b: 0, a: 1 });
    });

    it('lets a pushed clip drift back up once it no longer overlaps', () => {
        // Nothing is stored for a clip the packer placed, so moving it clear in
        // time is enough to bring it home. A drag that only moved it sideways
        // must not quietly pin it here.
        expect(lanesOf([bar('a', 0, 300), bar('b', 400, 700)])).toEqual({ a: 0, b: 0 });
    });

    it('lets a placed clip keep a lane an unplaced one would have taken', () => {
        // The packer runs second precisely so it cannot take a lane someone
        // chose, even when it would have got there first by timing.
        expect(lanesOf([bar('packed', 0, 300), bar('placed', 100, 400, 0)]))
            .toEqual({ placed: 0, packed: 1 });
    });

    it('reads a stored lane that is not a whole positive number', () => {
        expect(lanesOf([bar('a', 0, 100, -3)])).toEqual({ a: 0 });
        expect(lanesOf([bar('b', 0, 100, 1.7)])).toEqual({ b: 1 });
        expect(lanesOf([bar('c', 0, 100, Number.NaN)])).toEqual({ c: 0 });
    });
});

describe('assignLanes — keyframes', () => {
    it('adopts the lane of the clip it falls inside, without opening one', () => {
        const lanes = lanesOf([bar('a', 0, 300), bar('b', 100, 400), point('k', 200)]);
        expect(lanes.k).toBe(0);
        expect(laneCount(assignLanes([bar('a', 0, 300), bar('b', 100, 400), point('k', 200)]))).toBe(2);
    });

    it('falls to the first lane when nothing contains it', () => {
        expect(lanesOf([bar('a', 0, 100), point('k', 900)])).toEqual({ a: 0, k: 0 });
    });

    it('counts a clip edge as containing it', () => {
        expect(lanesOf([bar('a', 100, 300, 1), point('k', 300)]).k).toBe(1);
    });

    it('keeps a lane of its own when the user placed it there', () => {
        // Previously unrepresentable: the packer never gave a point a lane, so
        // a keyframe could only ever sit on lane 0 or borrow a clip's.
        expect(lanesOf([bar('a', 0, 100), point('k', 900, 2)])).toEqual({ a: 0, k: 2 });
    });

    it('never blocks a clip out of a lane, having no width to defend', () => {
        expect(lanesOf([point('k', 50, 0), bar('a', 0, 100)])).toEqual({ k: 0, a: 0 });
    });
});

describe('laneCount', () => {
    it('is one for a track with nothing on it', () => {
        expect(laneCount(new Map())).toBe(1);
    });

    it('reclaims an empty lane at the bottom', () => {
        expect(laneCount(new Map([['a', 0], ['b', 1]]))).toBe(2);
    });

    it('keeps an empty lane above one that is in use', () => {
        // A clip placed on lane 2 holds the height of the track: collapsing to
        // it would be the jumping-back-up the stored lane exists to prevent.
        expect(laneCount(new Map([['a', 2]]))).toBe(3);
    });
});

describe('laneFromDrag', () => {
    it('stays put until the pointer has committed to leaving', () => {
        // Read absolutely, a clip grabbed near the edge of its lane jumped rows
        // on the first pixel of drift, so dragging one along the time axis kept
        // swapping it with its neighbour.
        expect(laneFromDrag(1, 0, 3)).toBe(1);
        expect(laneFromDrag(1, 8, 3)).toBe(1);
        expect(laneFromDrag(1, -8, 3)).toBe(1);
        expect(laneFromDrag(1, LANE_HEIGHT / 2 - 1, 3)).toBe(1);
    });

    it('moves a row once the pointer has crossed half a lane', () => {
        expect(laneFromDrag(1, LANE_HEIGHT, 3)).toBe(2);
        expect(laneFromDrag(1, -LANE_HEIGHT, 3)).toBe(0);
        expect(laneFromDrag(0, LANE_HEIGHT * 2, 3)).toBe(2);
    });

    it('is as willing to go up as down', () => {
        // Flooring an absolute offset was not: it took a whole lane of travel
        // downwards to change row, and a single pixel upwards.
        expect(laneFromDrag(2, LANE_HEIGHT * 0.6, 4)).toBe(3);
        expect(laneFromDrag(2, LANE_HEIGHT * -0.6, 4)).toBe(1);
    });

    it('never offers a lane past the one on offer', () => {
        // The drag reaches exactly one lane past the last, which is what stops
        // a drop from opening a gap it could never fill.
        expect(laneFromDrag(0, LANE_HEIGHT * 99, 2)).toBe(2);
    });

    it('clamps a clip dragged above the track', () => {
        expect(laneFromDrag(1, -500, 3)).toBe(0);
    });
});

describe('laneOnDrop', () => {
    const bar = (id: string, start: number, end: number, lane?: number) =>
        ({ id, start, end, lane } as LaneSpan);

    it('gives the asked-for lane when nothing is in the way', () => {
        const spans = [bar('a', 0, 1000, 0), bar('b', 0, 1000)];

        expect(laneOnDrop(spans, 'b', 2)).toBe(2);
    });

    it('reports the lane the packer will actually settle on, not the one asked for', () => {
        // B-59: the drag drew the clip wherever the pointer was, with nothing
        // checked. On release it became placed there, won the placed-first
        // pass, and pushed the clip already sitting in that lane down instead.
        const spans = [bar('a', 0, 1000, 1), bar('b', 500, 1500)];

        expect(laneOnDrop(spans, 'b', 1)).toBe(2);
    });

    it('lets a clip keep a contested lane it no longer overlaps in', () => {
        // The gesture moves the clip in time as well, so a lane it clears on
        // the way is a lane it may have.
        const spans = [bar('a', 0, 1000, 1), bar('b', 2000, 3000)];

        expect(laneOnDrop(spans, 'b', 1)).toBe(1);
    });

    it('is stable: re-packing the result reproduces it', () => {
        // The property that makes it safe to store — settling on a lane that is
        // already free is a no-op, so the preview and the committed layout
        // cannot drift apart.
        const spans = [bar('a', 0, 1000, 1), bar('b', 500, 1500)];
        const landed = laneOnDrop(spans, 'b', 1);

        const committed = spans.map(s => (s.id === 'b' ? { ...s, lane: landed } : s));
        expect(assignLanes(committed).get('b')).toBe(landed);
    });
});

describe('MAX_STORED_LANE', () => {
    it('trims a stored lane no track could usefully draw', () => {
        // laneCount takes the largest lane in use and the panel gives each one
        // a row of height, so an unbounded stored lane is an unbounded row: a
        // hand-edited lane of 40 drew two thousand pixels holding one keyframe.
        const lanes = assignLanes([{ id: 'a', start: 0, end: 100, lane: 40, point: false }]);

        expect(lanes.get('a')).toBe(MAX_STORED_LANE);
        expect(laneCount(lanes)).toBe(MAX_STORED_LANE + 1);
    });

    it('trims the lane a drop asks for by the same rule', () => {
        expect(laneOnDrop([{ id: 'a', start: 0, end: 100, point: false }], 'a', 999)).toBe(MAX_STORED_LANE);
    });

    it('leaves a lane a person could plausibly have placed', () => {
        const lanes = assignLanes([{ id: 'a', start: 0, end: 100, lane: 3, point: false }]);

        expect(lanes.get('a')).toBe(3);
    });

    it('does not cap what the packer decides for itself', () => {
        // Twenty clips that all overlap need twenty lanes, and the packer
        // climbing to find room is not a stored preference to be second-guessed.
        const piled = Array.from({ length: 20 }, (_, i) => ({ id: String(i), start: 0, end: 100, point: false }));

        expect(laneCount(assignLanes(piled))).toBe(20);
    });
});
