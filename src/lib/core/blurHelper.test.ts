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
  getRgbaColor,
  isBlurEnabled,
  getActiveBlur,
  isBackdropBlurEnabled,
  getActiveBackdropBlur,
} from './blurHelper';

describe('getRgbaColor', () => {
  it('returns opaque six-digit hex untouched', () => {
    expect(getRgbaColor('#3b82f6', 1)).toBe('#3b82f6');
  });

  it('expands three-digit hex and applies opacity', () => {
    expect(getRgbaColor('#f00', 0.5)).toBe('rgba(255, 0, 0, 0.5)');
  });

  it('multiplies an existing rgba alpha by the opacity', () => {
    expect(getRgbaColor('rgba(10, 20, 30, 0.5)', 0.5)).toBe('rgba(10, 20, 30, 0.25)');
  });

  it('defaults to white when no colour is given', () => {
    expect(getRgbaColor(undefined, 0.4)).toBe('rgba(255, 255, 255, 0.4)');
  });

  it('clamps opacity into [0, 1]', () => {
    // An opacity of >= 1 on six-digit hex short-circuits to the hex itself.
    expect(getRgbaColor('#000000', 5)).toBe('#000000');
    expect(getRgbaColor('#000000', -1)).toBe('rgba(0, 0, 0, 0)');
    expect(getRgbaColor('#f00', 5)).toBe('rgba(255, 0, 0, 1)');
  });

  it('passes named colours through unchanged', () => {
    expect(getRgbaColor('rebeccapurple', 0.5)).toBe('rebeccapurple');
  });
});

describe('isBlurEnabled / getActiveBlur', () => {
  it('is driven by the blur value when no flag is set', () => {
    expect(isBlurEnabled({ blur: 4 })).toBe(true);
    expect(isBlurEnabled({ blur: 0 })).toBe(false);
    expect(isBlurEnabled(null)).toBe(false);
  });

  it('lets an explicit flag override the value', () => {
    expect(isBlurEnabled({ blur: 4, blurEnabled: false })).toBe(false);
    expect(isBlurEnabled({ blur: 0, blurEnabled: true })).toBe(true);
  });

  it('reports 0 when disabled and the raw value when enabled', () => {
    expect(getActiveBlur({ blur: 6 })).toBe(6);
    expect(getActiveBlur({ blur: 6, blurEnabled: false })).toBe(0);
  });
});

describe('isBackdropBlurEnabled / getActiveBackdropBlur', () => {
  it('resolves the legacy bgBlur and backgroundBlur aliases', () => {
    expect(getActiveBackdropBlur({ bgBlur: 12 })).toBe(12);
    expect(getActiveBackdropBlur({ backgroundBlur: 8 })).toBe(8);
  });

  it('prefers backdropBlur over the legacy aliases', () => {
    expect(getActiveBackdropBlur({ backdropBlur: 3, bgBlur: 12, backgroundBlur: 8 })).toBe(3);
  });

  it('treats a disable flag on any alias as off', () => {
    expect(isBackdropBlurEnabled({ backdropBlur: 5, bgBlurEnabled: false })).toBe(false);
    expect(getActiveBackdropBlur({ backdropBlur: 5, bgBlurEnabled: false })).toBe(0);
  });

  it('falls back to a default strength when enabled without a value', () => {
    expect(getActiveBackdropBlur({ backdropBlurEnabled: true })).toBe(20);
  });
});

describe('getRgbaColor on a hex that carries its own alpha', () => {
    it('reads the eight-digit form as the colour it is', () => {
        // It read the digits with parseInt and then shifted, and `>>` coerces
        // to a signed 32-bit integer first — so eight digits overflowed and
        // came out a different colour entirely. #ff000080 rendered navy.
        expect(getRgbaColor('#ff000080', 1)).toBe('rgba(255, 0, 0, 0.5019607843137255)');
    });

    it('reads the four-digit form too', () => {
        // #f00a came out green.
        expect(getRgbaColor('#f00a', 1)).toBe('rgba(255, 0, 0, 0.6666666666666666)');
    });

    it('compounds the colour own alpha with the caller opacity', () => {
        // Which is what the rgb() branch beside it has always done with its
        // fourth channel.
        expect(getRgbaColor('#ff000080', 0.5)).toBe('rgba(255, 0, 0, 0.25098039215686274)');
    });

    it('still reads a plain six-digit hex', () => {
        expect(getRgbaColor('#ff0000', 0.5)).toBe('rgba(255, 0, 0, 0.5)');
    });
});
