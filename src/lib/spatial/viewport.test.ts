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
import { viewportCenter, viewportPosition } from './viewport';

const CONTAINER = { width: 800, height: 600 };

describe('viewportCenter', () => {
  it('reads the canvas centre off a freshly fitted viewport', () => {
    // A 1920x1080 canvas fitted into 800 wide sits at scale 800/1920, centred.
    const fit = CONTAINER.width / 1920;
    const position = { x: 0, y: (CONTAINER.height - 1080 * fit) / 2 };

    expect(viewportCenter(position, CONTAINER, fit, 1)).toEqual({ x: 960, y: 540 });
  });

  it('refuses to divide by a container that has not been measured', () => {
    // A panel dragged shut reports zero, and the quotient would reach the stage
    // as NaN, which it never recovers from.
    expect(viewportCenter({ x: 0, y: 0 }, { width: 0, height: 0 }, 0, 1))
      .toEqual({ x: 0, y: 0 });
  });
});

describe('viewportPosition', () => {
  it('round-trips with viewportCenter', () => {
    const position = { x: -140, y: 62 };
    const center = viewportCenter(position, CONTAINER, 0.4, 1.75);
    const back = viewportPosition(center, CONTAINER, 0.4, 1.75);

    // Approximate because the round trip divides and multiplies by the same
    // scale; the residue is far below a pixel and never reaches the screen.
    expect(back.x).toBeCloseTo(position.x, 10);
    expect(back.y).toBeCloseTo(position.y, 10);
  });

  it('keeps the same workspace point centred when the container resizes', () => {
    // This is the property the layout's own re-fit expression used to provide,
    // and the reason a saved view stores a centre rather than a position.
    const before = { width: 800, height: 600 };
    const after = { width: 1200, height: 500 };
    const held = viewportCenter({ x: -140, y: 62 }, before, 0.4, 1.75);

    const moved = viewportPosition(held, after, 0.6, 1.75);
    const settled = viewportCenter(moved, after, 0.6, 1.75);

    expect(settled.x).toBeCloseTo(held.x, 10);
    expect(settled.y).toBeCloseTo(held.y, 10);
  });

  it('matches the arithmetic the layout replaced', () => {
    // The old re-fit read: width/2 - (oldWidth/2 - oldX) * (scale / oldScale).
    const before = { width: 800, height: 600 };
    const after = { width: 1024, height: 768 };
    const oldPosition = { x: -140, y: 62 };
    const oldFit = 0.4;
    const zoom = 1.75;
    const fit = 0.53;

    const expected = {
      x: after.width / 2 - (before.width / 2 - oldPosition.x) * (fit / oldFit),
      y: after.height / 2 - (before.height / 2 - oldPosition.y) * (fit / oldFit),
    };

    const held = viewportCenter(oldPosition, before, oldFit, zoom);
    const moved = viewportPosition(held, after, fit, zoom);

    expect(moved.x).toBeCloseTo(expected.x, 10);
    expect(moved.y).toBeCloseTo(expected.y, 10);
  });
});
