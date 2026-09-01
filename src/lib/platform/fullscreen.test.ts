/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockAppWindow } = vi.hoisted(() => ({
  mockAppWindow: {
    isFullscreen: vi.fn(),
    setFullscreen: vi.fn(),
    isMaximized: vi.fn(),
    maximize: vi.fn(),
    unmaximize: vi.fn(),
    outerSize: vi.fn(),
    scaleFactor: vi.fn(),
    setSize: vi.fn(),
  },
}));

vi.mock('@tauri-apps/api/webviewWindow', () => ({
  getCurrentWebviewWindow: () => mockAppWindow,
}));

vi.mock('@tauri-apps/api/dpi', () => ({
  LogicalSize: class LogicalSize {
    width: number;
    height: number;
    constructor(w: number, h: number) {
      this.width = w;
      this.height = h;
    }
  },
}));

import { enterFullscreen, exitFullscreen, toggleFullscreen } from './fullscreen';

describe('fullscreen module', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAppWindow.isFullscreen.mockResolvedValue(false);
    mockAppWindow.setFullscreen.mockResolvedValue(undefined);
    mockAppWindow.isMaximized.mockResolvedValue(false);
    mockAppWindow.maximize.mockResolvedValue(undefined);
    mockAppWindow.unmaximize.mockResolvedValue(undefined);
    mockAppWindow.outerSize.mockResolvedValue({ width: 1400, height: 800 });
    mockAppWindow.scaleFactor.mockResolvedValue(1);
    mockAppWindow.setSize.mockResolvedValue(undefined);
  });

  it('enterFullscreen saves current window size and enters fullscreen', async () => {
    mockAppWindow.isFullscreen.mockResolvedValueOnce(false);
    mockAppWindow.isMaximized.mockResolvedValueOnce(false);
    mockAppWindow.outerSize.mockResolvedValueOnce({ width: 1400, height: 800 });
    mockAppWindow.scaleFactor.mockResolvedValueOnce(1);

    await enterFullscreen();

    expect(mockAppWindow.setFullscreen).toHaveBeenCalledWith(true);
  });

  it('exitFullscreen restores saved window size on exit', async () => {
    mockAppWindow.isFullscreen.mockResolvedValueOnce(false);
    mockAppWindow.isMaximized.mockResolvedValueOnce(false);
    mockAppWindow.outerSize.mockResolvedValueOnce({ width: 1300, height: 750 });
    mockAppWindow.scaleFactor.mockResolvedValueOnce(1);
    await enterFullscreen();

    mockAppWindow.isFullscreen.mockResolvedValueOnce(true);
    await exitFullscreen();

    expect(mockAppWindow.setFullscreen).toHaveBeenCalledWith(false);
    expect(mockAppWindow.unmaximize).toHaveBeenCalled();
    expect(mockAppWindow.setSize).toHaveBeenCalledWith(
      expect.objectContaining({ width: 1300, height: 750 })
    );
  });

  it('exitFullscreen restores maximized state if window was maximized', async () => {
    mockAppWindow.isFullscreen.mockResolvedValueOnce(false);
    mockAppWindow.isMaximized.mockResolvedValueOnce(true);
    await enterFullscreen();

    mockAppWindow.isFullscreen.mockResolvedValueOnce(true);
    await exitFullscreen();

    expect(mockAppWindow.setFullscreen).toHaveBeenCalledWith(false);
    expect(mockAppWindow.maximize).toHaveBeenCalled();
  });

  it('toggleFullscreen switches between enter and exit', async () => {
    mockAppWindow.isFullscreen.mockResolvedValue(false);
    await toggleFullscreen();
    expect(mockAppWindow.setFullscreen).toHaveBeenCalledWith(true);

    mockAppWindow.isFullscreen.mockResolvedValue(true);
    await toggleFullscreen();
    expect(mockAppWindow.setFullscreen).toHaveBeenCalledWith(false);
  });
});
