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
import { DEFAULT_PROJECT_VIEW } from '@/types/project';
import {
  CANVAS_MAX_ZOOM,
  CANVAS_MIN_ZOOM,
  TIMELINE_MAX_ZOOM,
  TIMELINE_MIN_ZOOM,
} from '../core/constants';
import { normaliseProjectView } from './projectView';

describe('normaliseProjectView', () => {
  it('fits the canvas for a project that saved no view', () => {
    // Every project written before the view was saved, and the reason a null
    // centre has to mean "fit" rather than "the workspace origin".
    expect(normaliseProjectView(undefined)).toEqual(DEFAULT_PROJECT_VIEW);
  });

  it('keeps a saved framing', () => {
    const view = normaliseProjectView({ center: { x: 300, y: -120 }, zoom: 2.5 });

    expect(view.center).toEqual({ x: 300, y: -120 });
    expect(view.zoom).toBe(2.5);
  });

  it('clamps a zoom to what the wheel could have reached', () => {
    expect(normaliseProjectView({ zoom: 1000 }).zoom).toBe(CANVAS_MAX_ZOOM);
    expect(normaliseProjectView({ zoom: 0 }).zoom).toBe(CANVAS_MIN_ZOOM);
    expect(normaliseProjectView({ timelineZoom: 99 }).timelineZoom).toBe(TIMELINE_MAX_ZOOM);

    // The bound is the one the controls offer, which it was not: the saved
    // range ran to 10 while the slider and the buttons stopped at 5, so a
    // stored 8 came back, drew the slider pinned at its own maximum with the
    // readout beside it reading 800%, and the first Zoom In press dropped it
    // to 5 rather than raising it.
    expect(normaliseProjectView({ timelineZoom: 8 }).timelineZoom).toBe(TIMELINE_MAX_ZOOM);
    expect(normaliseProjectView({ timelineZoom: 0.2 }).timelineZoom).toBe(TIMELINE_MIN_ZOOM);
  });

  it('fits rather than trusting half a centre', () => {
    // One usable axis would place the canvas somewhere the user never left it,
    // which reads as damage rather than as the file having said nothing.
    expect(normaliseProjectView({ center: { x: 300, y: Number.NaN } }).center).toBeNull();
    expect(normaliseProjectView({ center: { x: 300 } as never }).center).toBeNull();
  });

  it('fits on a centre that is not a point at all', () => {
    expect(normaliseProjectView({ center: 'middle' as never }).center).toBeNull();
  });

  it('rewinds a playhead that runs backwards', () => {
    expect(normaliseProjectView({ playhead: -500 }).playhead).toBe(0);
  });

  it('drops selection entries that are not ids', () => {
    expect(normaliseProjectView({ selectedIds: ['a', 7, null] as never }).selectedIds)
      .toEqual(['a']);
  });

  it('selects nothing when the selection is not a list', () => {
    expect(normaliseProjectView({ selectedIds: 'a' as never }).selectedIds).toEqual([]);
  });

  it('keeps how the timeline was set up', () => {
    const view = normaliseProjectView({ loop: true, snapToGrid: false, snapToEdges: false });

    expect(view.loop).toBe(true);
    expect(view.snapToGrid).toBe(false);
    expect(view.snapToEdges).toBe(false);
  });

  it('opens both snaps on for a project that says nothing about them', () => {
    // False and undefined are different answers, so a missing flag has to reach
    // the default rather than read as "off".
    const view = normaliseProjectView({ zoom: 2 });

    expect(view.snapToGrid).toBe(true);
    expect(view.snapToEdges).toBe(true);
    expect(view.loop).toBe(false);
  });

  it('ignores a toggle that is not a boolean', () => {
    expect(normaliseProjectView({ snapToGrid: 'yes' as never }).snapToGrid).toBe(true);
  });

  it('keeps the mode the viewport was in', () => {
    expect(normaliseProjectView({ editorMode: 'design' }).editorMode).toBe('design');
    expect(normaliseProjectView({ editorMode: 'preview' }).editorMode).toBe('preview');
  });

  it('opens in edit for a project that names no mode', () => {
    expect(normaliseProjectView({}).editorMode).toBe('edit');
  });

  it('falls back on a mode the editor does not have', () => {
    // A hand-edited file, or one from a build with a mode this one lost.
    expect(normaliseProjectView({ editorMode: 'render' as never }).editorMode).toBe('edit');
  });
});

describe('normaliseProjectView — views from a later release', () => {
    it('keeps a view field this build has never heard of', () => {
        const kept = normaliseProjectView(
            { zoom: 2, futureField: 'on' } as never,
        ) as unknown as Record<string, unknown>;

        expect(kept.futureField).toBe('on');
    });

    it('still overrules a known field the file got wrong', () => {
        expect(normaliseProjectView({ zoom: 1e6 }).zoom).toBeLessThan(1e6);
    });
});
