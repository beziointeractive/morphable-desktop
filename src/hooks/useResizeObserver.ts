/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useEffect, useRef, type RefObject } from 'react';

export interface UseResizeObserverOptions {
  /**
   * Whether to quantise width and height to integer pixels via Math.round
   * and bail if rounded dimensions did not change. Defaults to true.
   */
  quantize?: boolean;
}

export type ResizeCallback = (entry: ResizeObserverEntry) => void;

/**
 * A throttled ResizeObserver hook that coalesces multiple resize notifications
 * within a single animation frame into a single callback invocation.
 *
 * Quantises dimensions to integer pixels and bails if unchanged to avoid
 * spurious layout updates from subpixel float jitter.
 */
export function useResizeObserver(
  target: RefObject<HTMLElement | null> | HTMLElement | null,
  callback: ResizeCallback,
  options: UseResizeObserverOptions = {}
): void {
  const { quantize = true } = options;
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  const lastWidthRef = useRef<number | null>(null);
  const lastHeightRef = useRef<number | null>(null);

  useEffect(() => {
    const node = target && 'current' in target ? target.current : target;
    if (!node || typeof ResizeObserver === 'undefined') return;

    let frameId = 0;
    let latestEntry: ResizeObserverEntry | null = null;

    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;

      if (quantize) {
        const roundedWidth = Math.round(entry.contentRect.width);
        const roundedHeight = Math.round(entry.contentRect.height);

        if (
          lastWidthRef.current === roundedWidth &&
          lastHeightRef.current === roundedHeight
        ) {
          return;
        }

        lastWidthRef.current = roundedWidth;
        lastHeightRef.current = roundedHeight;
      }

      latestEntry = entry;

      if (frameId) return;
      frameId = requestAnimationFrame(() => {
        frameId = 0;
        if (latestEntry) {
          callbackRef.current(latestEntry);
        }
      });
    });

    observer.observe(node);

    return () => {
      if (frameId) cancelAnimationFrame(frameId);
      observer.disconnect();
    };
  }, [target, quantize]);
}
