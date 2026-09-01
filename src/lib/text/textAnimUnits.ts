/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { TextAnimResolution } from '@/engine/Types';

/**
 * Which animation unit each glyph of a laid-out text object belongs to.
 *
 * Takes lines that have already been split into graphemes rather than a raw
 * string, so this module never has to know how the text was wrapped or how the
 * platform counts a grapheme — the caller splits with the same routine the
 * renderer iterates with, and the indices line up one for one.
 */
export interface UnitMap {
  /** `unitOfChar[lineIndex][column]` — the unit that grapheme animates with. */
  readonly unitOfChar: readonly (readonly number[])[];
  readonly unitCount: number;
}

type Lines = readonly (readonly string[])[];

function isWhitespace(grapheme: string): boolean {
  return grapheme.trim().length === 0;
}

/** One unit for the whole object: every glyph moves together. */
function mapAll(lines: Lines): UnitMap {
  return { unitOfChar: lines.map(line => line.map(() => 0)), unitCount: 1 };
}

/**
 * One unit per visual line — an entry of Konva's `textArr`, so a wrapped
 * paragraph animates as several lines rather than as one. That is what the user
 * sees on the canvas, and it means resizing the box re-divides the animation.
 */
function mapLines(lines: Lines): UnitMap {
  return {
    unitOfChar: lines.map((line, index) => line.map(() => index)),
    unitCount: Math.max(1, lines.length),
  };
}

/** One unit per maximal run of non-whitespace. A word never straddles a wrap. */
function mapWords(lines: Lines): UnitMap {
  let unit = -1;
  const unitOfChar = lines.map(line => {
    let inWord = false;
    return line.map(grapheme => {
      if (isWhitespace(grapheme)) {
        inWord = false;
        return Math.max(0, unit);
      }
      if (!inWord) {
        unit += 1;
        inWord = true;
      }
      return unit;
    });
  });
  return { unitOfChar, unitCount: Math.max(1, unit + 1) };
}

/**
 * One unit per non-whitespace grapheme.
 *
 * Whitespace inherits its neighbour's unit rather than claiming an index of its
 * own. Konva runs the render callback for spaces too, and giving them units
 * spends stagger time on glyphs that draw nothing — "hi there" at full stagger
 * would visibly stall in the middle.
 */
function mapCharacters(lines: Lines): UnitMap {
  let unit = -1;
  const unitOfChar = lines.map(line =>
    line.map(grapheme => {
      if (isWhitespace(grapheme)) return Math.max(0, unit);
      unit += 1;
      return unit;
    }),
  );
  return { unitOfChar, unitCount: Math.max(1, unit + 1) };
}

/**
 * The unit each glyph animates with, at the requested resolution.
 *
 * `unitCount` never returns zero, so the timing division downstream can never be
 * by zero however empty the text is.
 */
export function buildUnitMap(lines: Lines, resolution: TextAnimResolution): UnitMap {
  switch (resolution) {
    case 'all':
      return mapAll(lines);
    case 'line':
      return mapLines(lines);
    case 'word':
      return mapWords(lines);
    default:
      return mapCharacters(lines);
  }
}
