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
import Runtime from './Runtime';

/**
 * Design mode, at the level where it is actually decided.
 *
 * The mode is a viewport concept but the guarantee is an engine one: while
 * animations are suppressed, no animation may reach an object's properties at
 * any playhead position, and lifting the suppression must put the scene back
 * exactly where the playhead says it belongs. Both halves matter — a mode that
 * suppressed animation but could not restore it would quietly discard the work
 * the user came back to.
 */
describe('animation suppression (design mode)', () => {
  let runtime: Runtime;

  beforeEach(() => {
    runtime = new Runtime('youtube_video');
  });

  /** A box at x=0 that animates to x=200 over the first second. */
  function boxWithMove() {
    const obj = runtime.spawn('box', { x: 0, y: 0, width: 100, height: 100 });
    runtime.add({ obj, to: { x: 200 }, delay: 0, duration: 1000 });
    return obj;
  }

  it('holds objects at their authored baseline whatever the playhead says', () => {
    const obj = boxWithMove();

    runtime.setAnimationsSuppressed(true);
    expect(runtime.getObject(obj.id)!.props.x).toBe(0);

    runtime.seekAll(500);
    expect(runtime.getObject(obj.id)!.props.x).toBe(0);

    runtime.seekAll(1000);
    expect(runtime.getObject(obj.id)!.props.x).toBe(0);
  });

  it('reverts the scene to the baseline on entering, without a seek', () => {
    const obj = boxWithMove();

    runtime.seekAll(1000);
    expect(runtime.getObject(obj.id)!.props.x).toBe(200);

    // Entering the mode is what re-evaluates: nothing else would revisit the
    // scene until the next seek, which may never come.
    runtime.setAnimationsSuppressed(true);
    expect(runtime.getObject(obj.id)!.props.x).toBe(0);
  });

  it('restores the animated frame at the current playhead on leaving', () => {
    const obj = boxWithMove();

    runtime.seekAll(1000);
    runtime.setAnimationsSuppressed(true);
    runtime.setAnimationsSuppressed(false);

    expect(runtime.getObject(obj.id)!.props.x).toBe(200);
  });

  it('carries edits made in the mode into the animation as its new baseline', () => {
    const obj = boxWithMove();
    runtime.setAnimationsSuppressed(true);

    // Editing in design mode is an ordinary authoring edit: it writes the
    // baseline, which is what the animation starts from.
    runtime.update(obj, { y: 75 });
    expect(runtime.getObject(obj.id)!.baseProps!.y).toBe(75);

    runtime.setAnimationsSuppressed(false);
    runtime.seekAll(1000);
    const props = runtime.getObject(obj.id)!.props;
    expect(props.x).toBe(200);
    expect(props.y).toBe(75);
  });

  it('is not part of the saved document', () => {
    boxWithMove();
    runtime.setAnimationsSuppressed(true);

    expect('animationsSuppressed' in runtime.getState()).toBe(false);
  });
});
