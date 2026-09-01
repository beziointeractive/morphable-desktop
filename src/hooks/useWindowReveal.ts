/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useEffect, useRef } from 'react';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';

export interface UseWindowRevealOptions {
  /**
   * Maximum time to wait for `ready` before showing the window unconditionally.
   * Preserves the guarantee that an unhandled failure never leaves an invisible
   * window behind. Defaults to 500ms.
   */
  timeoutMs?: number;
  /**
   * Whether to focus the window once revealed. Defaults to true.
   */
  focus?: boolean;
}

/**
 * Reveals a hidden Tauri window once its content and theme are ready and painted.
 *
 * Waits for `ready` to become true, then schedules through a double
 * `requestAnimationFrame` so the first frame is fully rasterised before the
 * window becomes visible to the user.
 *
 * Includes a fallback timeout so the window is guaranteed to show even if
 * a dependency fails to settle.
 */
export function useWindowReveal(
  ready: boolean,
  options: UseWindowRevealOptions = {}
): void {
  const { timeoutMs = 500, focus = true } = options;
  const shownRef = useRef(false);

  useEffect(() => {
    if (shownRef.current) return;

    const showNow = async () => {
      if (shownRef.current) return;
      shownRef.current = true;
      try {
        const appWindow = getCurrentWebviewWindow();
        await appWindow.show();
        if (focus) {
          await appWindow.setFocus();
        }
      } catch (err) {
        console.error('[useWindowReveal] failed to show/focus window:', err);
      }
    };

    let firstFrameId = 0;
    let secondFrameId = 0;

    if (ready) {
      // Double rAF ensures the browser has laid out and painted the frame
      firstFrameId = requestAnimationFrame(() => {
        secondFrameId = requestAnimationFrame(() => {
          showNow();
        });
      });
    }

    const timer = setTimeout(() => {
      showNow();
    }, timeoutMs);

    return () => {
      if (firstFrameId) cancelAnimationFrame(firstFrameId);
      if (secondFrameId) cancelAnimationFrame(secondFrameId);
      clearTimeout(timer);
    };
  }, [ready, timeoutMs]);
}
