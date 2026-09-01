/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
/**
 * Helper functions for resolving object blur and backdrop blur properties safely.
 */

import type { ObjectProps } from '@/engine/Types';
import { parseColor } from './colorFormat';

/**
 * Props bag accepted by the blur resolvers. `backdropBlur`/`bgBlur`/`backgroundBlur`
 * (and their *Enabled flags) are historical synonyms that all shipped in saved
 * projects, so these helpers exist to resolve whichever alias is present.
 */
type BlurProps = Partial<ObjectProps> | undefined | null;

export function getRgbaColor(col: string | undefined | null, opacity: number | string): string {
  const parsedOp = typeof opacity === 'number' && !isNaN(opacity)
    ? opacity
    : (typeof opacity === 'string' ? (parseFloat(opacity) || 1) : 1);
  const op = Math.max(0, Math.min(1, parsedOp));

  if (!col) return `rgba(255, 255, 255, ${op})`;
  let c = col.trim();
  if (op >= 1 && /^#[0-9a-fA-F]{6}$/.test(c)) return c;

  let r = 0, g = 0, b = 0, a = op;
  if (c.startsWith('#')) {
    // Through the canonical parser. This read the digits itself with
    // `parseInt(hex, 16)` and then shifted — and `>>` coerces to a signed
    // 32-bit integer first, so the eight-digit form overflowed and produced a
    // different colour entirely: `#ff000080` came out navy rather than red, and
    // `#f00a` green. Both forms are reachable — an imported SVG stores its
    // paints verbatim and `#rrggbbaa` is legal SVG2, and the interpolator emits
    // the eight-digit form whenever it mixes two colours.
    const parsed = parseColor(c);
    if (parsed) {
      ({ r, g, b } = parsed.rgb);
      // The colour's own alpha and the caller's opacity compound, which is what
      // the `rgb()` branch below already does with its fourth channel.
      a = parsed.alpha * op;
    }
  } else if (c.startsWith('rgb')) {
    const matches = c.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/i);
    if (matches) {
      r = parseInt(matches[1]);
      g = parseInt(matches[2]);
      b = parseInt(matches[3]);
      if (matches[4] !== undefined) {
        a = parseFloat(matches[4]) * op;
      }
    } else {
      const numbers = c.match(/\d+/g);
      if (numbers && numbers.length >= 3) {
        r = parseInt(numbers[0]);
        g = parseInt(numbers[1]);
        b = parseInt(numbers[2]);
      }
    }
  } else {
    return c;
  }
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

export function isBackdropBlurEnabled(props: BlurProps): boolean {
  if (!props) return false;
  if (props.backdropBlurEnabled === false || props.bgBlurEnabled === false || props.backgroundBlurEnabled === false) {
    return false;
  }
  if (props.backdropBlurEnabled === true || props.bgBlurEnabled === true || props.backgroundBlurEnabled === true) {
    return true;
  }
  const val = props.backdropBlur ?? props.bgBlur ?? props.backgroundBlur;
  return typeof val === 'number' && val > 0;
}

export function getActiveBackdropBlur(props: BlurProps): number {
  if (!isBackdropBlurEnabled(props)) return 0;
  const val = props?.backdropBlur ?? props?.bgBlur ?? props?.backgroundBlur;
  return typeof val === 'number' ? Math.max(0, val) : 20;
}

export function isBlurEnabled(props: BlurProps): boolean {
  if (!props) return false;
  if (props.blurEnabled === false) return false;
  if (props.blurEnabled === true) return true;
  return typeof props.blur === 'number' && props.blur > 0;
}

export function getActiveBlur(props: BlurProps): number {
  if (!isBlurEnabled(props)) return 0;
  return typeof props?.blur === 'number' ? Math.max(0, props.blur) : 0;
}
