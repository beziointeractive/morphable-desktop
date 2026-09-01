/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { LogicalSize } from '@tauri-apps/api/dpi';
import { WINDOW_SIZES } from '@/lib/core/constants';
const appWindow = getCurrentWebviewWindow();

interface SavedWindowState {
  size: { width: number; height: number };
  wasMaximized: boolean;
}

let savedState: SavedWindowState | null = null;

/**
 * Saves current window dimensions and enters fullscreen.
 */
export async function enterFullscreen(): Promise<void> {
  try {
    const isFullscreen = await appWindow.isFullscreen();
    if (isFullscreen) return;

    const wasMaximized = await appWindow.isMaximized().catch(() => false);
    let size: { width: number; height: number } = {
      width: WINDOW_SIZES.editorWidth,
      height: WINDOW_SIZES.editorHeight,
    };

    if (!wasMaximized) {
      try {
        const outerSize = await appWindow.outerSize();
        const factor = await appWindow.scaleFactor();
        if (outerSize && outerSize.width > 0 && outerSize.height > 0) {
          size = {
            width: Math.round(outerSize.width / factor),
            height: Math.round(outerSize.height / factor),
          };
        }
      } catch (e) {
        console.warn('[fullscreen] could not measure window size', e);
      }
    }

    savedState = { size, wasMaximized };
    await appWindow.setFullscreen(true);
  } catch (error) {
    console.error('[fullscreen] failed to enter fullscreen:', error);
  }
}

/**
 * Exits fullscreen and restores the previous window size / maximized state.
 */
export async function exitFullscreen(): Promise<void> {
  try {
    const isFullscreen = await appWindow.isFullscreen();
    if (!isFullscreen) return;

    await appWindow.setFullscreen(false);

    if (savedState?.wasMaximized) {
      try {
        await appWindow.maximize();
      } catch (e) {
        console.warn('[fullscreen] failed to restore maximized state', e);
      }
    } else {
      const width = savedState?.size.width || WINDOW_SIZES.editorWidth;
      const height = savedState?.size.height || WINDOW_SIZES.editorHeight;
      try {
        await appWindow.unmaximize();
        await appWindow.setSize(new LogicalSize(width, height));
      } catch (e) {
        console.warn('[fullscreen] failed to restore window size', e);
      }
    }
  } catch (error) {
    console.error('[fullscreen] failed to exit fullscreen:', error);
  }
}

/**
 * Toggles fullscreen, saving size on enter and restoring size on exit.
 */
export async function toggleFullscreen(): Promise<void> {
  const isFullscreen = await appWindow.isFullscreen();
  if (isFullscreen) {
    await exitFullscreen();
  } else {
    await enterFullscreen();
  }
}
