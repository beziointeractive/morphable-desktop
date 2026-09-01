/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { buildEasingCurveGeometry } from '@/lib/easing/easingCurve';
import {
  EASING_THUMB_HEIGHT,
  EASING_THUMB_PADDING,
  EASING_THUMB_WIDTH,
  getEasingCurveImage,
} from '@/lib/easing/easingCurveCache';
import { cn } from '@/lib/core/utils';

export interface EasingCurveThumbProps {
  /** The curve to picture, read at values between 0 and 1. */
  sample: (t: number) => number;
  /**
   * Identifies the curve on disk. Two curves of the same shape share a key and
   * therefore a render; a curve that changes shape gets a new one.
   */
  cacheKey: string;
  className?: string;
}

/**
 * The shape of an easing, drawn once and read from disk thereafter.
 *
 * Falls back to drawing the curve inline whenever the cache cannot answer —
 * before the first render has been stored, and permanently outside the desktop
 * host — so the list never shows a hole where a curve should be.
 */
export function EasingCurveThumb({ sample, cacheKey, className }: EasingCurveThumbProps) {
  const [imageUrl, setImageUrl] = useState<string | null>(null);

  // The sample function is usually written inline at the call site, so it is a
  // new function on every render. The cache key already identifies the curve,
  // which is what the lookup keys off instead.
  const sampleRef = useRef(sample);
  sampleRef.current = sample;

  useEffect(() => {
    let active = true;
    setImageUrl(null);

    getEasingCurveImage(cacheKey, (t) => sampleRef.current(t)).then((url) => {
      if (active) setImageUrl(url);
    });

    return () => {
      active = false;
    };
  }, [cacheKey]);

  const geometry = useMemo(
    () =>
      buildEasingCurveGeometry(
        sample,
        EASING_THUMB_WIDTH,
        EASING_THUMB_HEIGHT,
        EASING_THUMB_PADDING
      ),
    // Recomputed with the key rather than the function, for the reason above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cacheKey]
  );

  return (
    <div
      className={cn('w-full overflow-hidden rounded-[3px]', className)}
      style={{ aspectRatio: `${EASING_THUMB_WIDTH} / ${EASING_THUMB_HEIGHT}` }}
    >
      {imageUrl ? (
        <img
          src={imageUrl}
          alt=""
          draggable={false}
          // Back to the drawn curve if the render will not load. The fallback
          // below already exists and the comment above promises the list never
          // shows a hole — but it only covered *not having* a path, and a path
          // to a file since removed by a cache clear or an antivirus quarantine
          // rendered as a blank box with no way back.
          onError={() => setImageUrl(null)}
          className="h-full w-full object-contain"
        />
      ) : (
        <svg
          viewBox={`0 0 ${EASING_THUMB_WIDTH} ${EASING_THUMB_HEIGHT}`}
          className="h-full w-full"
          aria-hidden
        >
          <path
            d={geometry.baseline}
            fill="none"
            stroke="currentColor"
            strokeWidth="1"
            strokeDasharray="3 3"
            className="text-muted-foreground/50"
          />
          <path
            d={geometry.curve}
            fill="none"
            stroke="#0392fd"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
    </div>
  );
}
