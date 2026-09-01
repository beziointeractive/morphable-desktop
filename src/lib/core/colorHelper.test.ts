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
import {
  LINEAR_GRADIENT_END,
  LINEAR_GRADIENT_START,
  RADIAL_GRADIENT_CENTRE,
  RADIAL_GRADIENT_EDGE,
  isMediaType,
  getFillProps,
  fillPreviewBackground,
  resolveFillStop,
  resolveGradientEndOpacity,
  resolveGradientEndPoint,
  resolveGradientStart,
  resolveGradientStartOpacity,
  resolveGradientStartPoint,
  resolveSolidFill,
} from './colorHelper';

describe('isMediaType', () => {
  it('is true only for the externally-sourced object types', () => {
    expect(isMediaType('image')).toBe(true);
    expect(isMediaType('svg')).toBe(true);
    expect(isMediaType('video')).toBe(true);
    expect(isMediaType('audio')).toBe(true);
    expect(isMediaType('box')).toBe(false);
    expect(isMediaType('circle')).toBe(false);
    expect(isMediaType('text')).toBe(false);
    expect(isMediaType('shape')).toBe(false);
    expect(isMediaType(undefined)).toBe(false);
  });
});

describe('getFillProps — solid', () => {
  it('resolves the colour and folds opacity into rgba', () => {
    expect(getFillProps({ bgColor: '#ff0000', colorOpacity: 0.5 }, 100, 100)).toEqual({
      fillEnabled: true,
      fillPriority: 'color',
      fill: 'rgba(255, 0, 0, 0.5)',
    });
  });

  it('falls back to white when no colour is set', () => {
    const result = getFillProps({}, 100, 100);
    expect(result.fill).toBe('#ffffff');
  });

  it('dims the fill when a backdrop blur is active', () => {
    const result = getFillProps({ bgColor: '#ff0000', colorOpacity: 1, backdropBlur: 10 }, 100, 100);
    expect(result.fill).toBe('rgba(255, 0, 0, 0.65)');
  });
});

describe('getFillProps — disabled fill', () => {
  it('disables fill outright for drawn geometry', () => {
    expect(getFillProps({ colorEnabled: false }, 100, 100, false, 'box')).toEqual({ fillEnabled: false });
  });

  it('clears the fill (but keeps it enabled) for media, so hit detection still works', () => {
    expect(getFillProps({}, 100, 100, false, 'image')).toEqual({ fill: undefined });
  });
});

describe('getFillProps — linear gradient', () => {
  it('maps normalised stops onto the shape size', () => {
    const result = getFillProps(
      { gradientType: 'linear', gradientColor1: '#ffffff', gradientColor2: '#000000' },
      200,
      100,
    );
    expect(result.fillPriority).toBe('linear-gradient');
    expect(result.fillLinearGradientStartPoint).toEqual({ x: 0, y: 50 });
    expect(result.fillLinearGradientEndPoint).toEqual({ x: 200, y: 50 });
  });

  it('offsets by half the size for center-origin shapes', () => {
    const result = getFillProps({ gradientType: 'linear' }, 200, 100, true);
    expect(result.fillLinearGradientStartPoint).toEqual({ x: -100, y: 0 });
    expect(result.fillLinearGradientEndPoint).toEqual({ x: 100, y: 0 });
  });

  it('maps onto explicit bounds when supplied', () => {
    const result = getFillProps({ gradientType: 'linear' }, 200, 100, false, 'shape', {
      minX: -50,
      minY: -20,
      width: 100,
      height: 40,
    });
    expect(result.fillLinearGradientStartPoint).toEqual({ x: -50, y: 0 });
    expect(result.fillLinearGradientEndPoint).toEqual({ x: 50, y: 0 });
  });
});

describe('getFillProps — radial gradient', () => {
  it('derives the radius from radialRadius and the longest side', () => {
    const result = getFillProps({ gradientType: 'radial', radialRadius: 0.5 }, 200, 100);
    expect(result.fillPriority).toBe('radial-gradient');
    expect(result.fillRadialGradientEndRadius).toBe(100);
    expect(result.fillRadialGradientStartRadius).toBe(0);
  });

  it('falls back to the start/end distance when no radius is set', () => {
    const result = getFillProps({ gradientType: 'radial' }, 200, 100);
    expect(result.fillRadialGradientEndRadius).toBe(50);
  });
});

describe('fill resolution shared with the property panel', () => {
    it('resolves a solid fill through the aliases the canvas honours', () => {
        expect(resolveSolidFill({ bgColor: '#111111', color: '#222222' })).toBe('#111111');
        expect(resolveSolidFill({ color: '#222222', textColor: '#333333' })).toBe('#222222');
        expect(resolveSolidFill({ textColor: '#333333' })).toBe('#333333');
        expect(resolveSolidFill({})).toBe('#ffffff');
    });

    it('leaves gradientColor1 out of a solid fill', () => {
        // The panel swatch reached for it and showed a colour the canvas never
        // painted, on any object whose gradient stop outlived its gradient.
        expect(resolveSolidFill({ gradientColor1: '#ff0000' })).toBe('#ffffff');
    });

    it('leads a gradient with its first stop, falling back to the solid colour', () => {
        expect(resolveGradientStart({ gradientColor1: '#ff0000', color: '#00ff00' })).toBe('#ff0000');
        expect(resolveGradientStart({ color: '#00ff00' })).toBe('#00ff00');
        expect(resolveGradientStart({})).toBe('#ffffff');
    });

    it('previews each fill mode as the CSS the swatch needs', () => {
        expect(fillPreviewBackground({ color: '#123456' })).toBe('#123456');
        expect(fillPreviewBackground({ gradientType: 'solid', color: '#123456' })).toBe('#123456');
        expect(fillPreviewBackground({ gradientType: 'linear', gradientColor1: '#aaa', gradientColor2: '#bbb' }))
            .toBe('linear-gradient(to right, #aaa, #bbb)');
        expect(fillPreviewBackground({ gradientType: 'radial', gradientColor1: '#aaa' }))
            .toBe('radial-gradient(circle, #aaa, #000000)');
    });

    it('previews the same colour the canvas fills a solid shape with', () => {
        const props = { color: '#abcdef', gradientColor1: '#ff0000' };
        const painted = getFillProps(props, 100, 100);
        expect(painted.fill).toBe('#abcdef');
        expect(fillPreviewBackground(props)).toBe('#abcdef');
    });
});

describe('gradient stop opacity', () => {
  const gradient = (extra: Record<string, unknown>) =>
    getFillProps({ gradientType: 'linear', gradientColor1: '#ff0000', gradientColor2: '#0000ff', ...extra }, 100, 100);

  it('gives each stop its own alpha', () => {
    const stops = gradient({ gradientColor1Opacity: 1, gradientColor2Opacity: 0 }).fillLinearGradientColorStops;
    // An opaque stop stays a bare hex; only a faded one needs rgba.
    expect(stops).toEqual([0, '#ff0000', 1, 'rgba(0, 0, 255, 0)']);
  });

  it('leaves one stop alone when only the other is faded', () => {
    const stops = gradient({ gradientColor2Opacity: 0.25 }).fillLinearGradientColorStops;
    expect(stops).toEqual([0, '#ff0000', 1, 'rgba(0, 0, 255, 0.25)']);
  });

  it('falls back to the fill-wide opacity, so an older gradient looks unchanged', () => {
    const stops = gradient({ colorOpacity: 0.5 }).fillLinearGradientColorStops;
    expect(stops).toEqual([0, 'rgba(255, 0, 0, 0.5)', 1, 'rgba(0, 0, 255, 0.5)']);
  });

  it("prefers a stop's own alpha over the fill-wide one", () => {
    const stops = gradient({ colorOpacity: 0.5, gradientColor1Opacity: 1 }).fillLinearGradientColorStops;
    expect(stops).toEqual([0, '#ff0000', 1, 'rgba(0, 0, 255, 0.5)']);
  });

  it('still holds the whole fill back under a backdrop blur', () => {
    const stops = gradient({ gradientColor1Opacity: 1, gradientColor2Opacity: 0.5, backdropBlur: 10 })
      .fillLinearGradientColorStops;
    expect(stops).toEqual([0, 'rgba(255, 0, 0, 0.65)', 1, 'rgba(0, 0, 255, 0.325)']);
  });

  it("reads a radial gradient's stops the same way", () => {
    const result = getFillProps(
      { gradientType: 'radial', gradientColor1: '#ff0000', gradientColor2: '#0000ff', gradientColor2Opacity: 0 },
      100, 100,
    );
    expect(result.fillRadialGradientColorStops).toEqual([0, '#ff0000', 1, 'rgba(0, 0, 255, 0)']);
  });

  it("resolves each stop's opacity for the panel the same way the canvas does", () => {
    expect(resolveGradientStartOpacity({ gradientColor1Opacity: 0.2, colorOpacity: 0.9 })).toBe(0.2);
    expect(resolveGradientStartOpacity({ colorOpacity: 0.9 })).toBe(0.9);
    expect(resolveGradientStartOpacity({})).toBe(1);
    expect(resolveGradientEndOpacity({ gradientColor2Opacity: 0 })).toBe(0);
    expect(resolveGradientEndOpacity({ colorOpacity: 0.9 })).toBe(0.9);
    expect(resolveGradientEndOpacity({})).toBe(1);
  });

  it('previews a faded stop as the transparency the canvas paints', () => {
    expect(fillPreviewBackground({ gradientType: 'linear', gradientColor1: '#ff0000', gradientColor2: '#0000ff', gradientColor2Opacity: 0 }))
      .toBe('linear-gradient(to right, #ff0000, rgba(0, 0, 255, 0))');
    expect(fillPreviewBackground({ color: '#ff0000', colorOpacity: 0.5 }))
      .toBe('rgba(255, 0, 0, 0.5)');
  });
});

describe('resolveFillStop', () => {
    it('answers with the solid colour for a solid fill', () => {
        expect(resolveFillStop({ gradientType: 'solid', bgColor: '#112233' })).toBe('#112233');
    });

    it('answers with the solid colour for a fill that names no type', () => {
        expect(resolveFillStop({ color: '#445566' })).toBe('#445566');
    });

    it('does not reach for an abandoned gradient stop', () => {
        // Switching a box from Linear back to Solid writes only `gradientType`
        // and leaves `gradientColor1` behind. The staging form read that stop
        // first — the exact failure `resolveSolidFill`'s own comment says was
        // closed — so it offered a colour the canvas was not painting, and it
        // did not consult `bgColor` at all.
        const abandoned = { gradientType: 'solid' as const, gradientColor1: '#00ff00', bgColor: '#ff0000' };

        expect(resolveFillStop(abandoned)).toBe('#ff0000');
    });

    it('answers with the first stop for a gradient fill', () => {
        expect(resolveFillStop({ gradientType: 'linear', gradientColor1: '#00ff00', bgColor: '#ff0000' }))
            .toBe('#00ff00');
    });
});

describe('gradient endpoints', () => {
    it('takes what the object stored', () => {
        const stored = { x: 0.2, y: 0.8 };

        expect(resolveGradientStartPoint({ gradientStart: stored })).toBe(stored);
        expect(resolveGradientEndPoint({ gradientEnd: stored })).toBe(stored);
    });

    it('runs a linear gradient left to right across the middle', () => {
        expect(resolveGradientStartPoint({ gradientType: 'linear' })).toEqual(LINEAR_GRADIENT_START);
        expect(resolveGradientEndPoint({ gradientType: 'linear' })).toEqual(LINEAR_GRADIENT_END);
    });

    it('starts a radial gradient at the centre, not the left edge', () => {
        // Three of the seven places this was written out had it unconditionally
        // linear — the engine's animatable-property defaults among them — so a
        // radial gradient with any animation on it was released to the left
        // edge and visibly jumped there.
        expect(resolveGradientStartPoint({ gradientType: 'radial' })).toEqual(RADIAL_GRADIENT_CENTRE);
        expect(resolveGradientEndPoint({ gradientType: 'radial' })).toEqual(RADIAL_GRADIENT_EDGE);
    });

    it('treats a fill with no type as linear', () => {
        expect(resolveGradientStartPoint({})).toEqual(LINEAR_GRADIENT_START);
    });

    it('honours a stored endpoint even on a radial fill', () => {
        const stored = { x: 0.1, y: 0.1 };

        expect(resolveGradientStartPoint({ gradientType: 'radial', gradientStart: stored })).toBe(stored);
    });
});
