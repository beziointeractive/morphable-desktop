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
import { buildUnitMap } from './textAnimUnits';

/** Splits a laid-out line into the graphemes Konva will emit for it. */
const line = (text: string): string[] => [...text];

describe('buildUnitMap', () => {
  it('gives the whole object one unit at resolution all', () => {
    const map = buildUnitMap([line('ab'), line('cd')], 'all');
    expect(map.unitCount).toBe(1);
    expect(map.unitOfChar).toEqual([[0, 0], [0, 0]]);
  });

  it('counts wrapped lines rather than paragraphs', () => {
    // A "line" is an entry of Konva's textArr, which is what the reader sees on
    // canvas — so resizing the box re-divides the animation, deliberately.
    const map = buildUnitMap([line('one'), line('two'), line('three')], 'line');
    expect(map.unitCount).toBe(3);
    expect(map.unitOfChar[2]).toEqual([2, 2, 2, 2, 2]);
  });

  it('gives every non-space grapheme its own unit at character resolution', () => {
    const map = buildUnitMap([line('abc')], 'character');
    expect(map.unitCount).toBe(3);
    expect(map.unitOfChar[0]).toEqual([0, 1, 2]);
  });

  it('folds a space into the unit of the grapheme before it', () => {
    // A space with a unit of its own spends stagger time on a glyph that draws
    // nothing, so "hi there" at full stagger visibly stalls in the middle.
    const map = buildUnitMap([line('hi there')], 'character');
    expect(map.unitCount).toBe(7);
    expect(map.unitOfChar[0]).toEqual([0, 1, 1, 2, 3, 4, 5, 6]);
  });

  it('starts a new word at the beginning of every line', () => {
    // A word cannot straddle a wrap: the two halves are drawn in different
    // places, so animating them as one unit would tear the motion apart.
    const map = buildUnitMap([line('one two'), line('three')], 'word');
    expect(map.unitCount).toBe(3);
    expect(map.unitOfChar[0]).toEqual([0, 0, 0, 0, 1, 1, 1]);
    expect(map.unitOfChar[1]).toEqual([2, 2, 2, 2, 2]);
  });

  it('treats a run of spaces between words as one gap', () => {
    const map = buildUnitMap([line('a  b')], 'word');
    expect(map.unitCount).toBe(2);
    expect(map.unitOfChar[0]).toEqual([0, 0, 0, 1]);
  });

  it('reports one unit for empty text at every resolution', () => {
    // unitCount reaches the timing division as a denominator; a zero here
    // poisons every unit's progress with NaN and blanks the whole object.
    for (const resolution of ['character', 'word', 'line', 'all'] as const) {
      expect(buildUnitMap([], resolution).unitCount).toBe(1);
      expect(buildUnitMap([[]], resolution).unitCount).toBe(1);
    }
  });

  it('assigns a unit to every grapheme Konva will emit', () => {
    // The renderer falls back to unit 0 for a missing entry, which would hide a
    // hole in the map behind glyphs that merely animate slightly wrong.
    const lines = [line('one two'), line(' three ')];
    for (const resolution of ['character', 'word', 'line', 'all'] as const) {
      const map = buildUnitMap(lines, resolution);
      lines.forEach((graphemes, lineIndex) => {
        graphemes.forEach((_, column) => {
          const unit = map.unitOfChar[lineIndex][column];
          expect(Number.isInteger(unit)).toBe(true);
          expect(unit).toBeGreaterThanOrEqual(0);
          expect(unit).toBeLessThan(map.unitCount);
        });
      });
    }
  });
});
