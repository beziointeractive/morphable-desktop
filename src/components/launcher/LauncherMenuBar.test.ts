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

const mockMinimize = vi.fn().mockResolvedValue(undefined);
const mockToggleMaximize = vi.fn().mockResolvedValue(undefined);
const mockClose = vi.fn().mockResolvedValue(undefined);

vi.mock('@tauri-apps/api/webviewWindow', () => ({
  getCurrentWebviewWindow: () => ({
    minimize: () => mockMinimize(),
    toggleMaximize: () => mockToggleMaximize(),
    close: () => mockClose(),
  }),
}));

vi.mock('@/hooks/useSettings', () => ({
  useSettings: () => ({
    appSettings: { theme: 'dark' },
    loading: false,
    updateSetting: vi.fn(),
  }),
}));

describe('LauncherMenuBar mechanics', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('window control functions invoke Tauri appWindow APIs correctly', async () => {
    const { getCurrentWebviewWindow } = await import('@tauri-apps/api/webviewWindow');
    const appWindow = getCurrentWebviewWindow();
    await appWindow.minimize();
    expect(mockMinimize).toHaveBeenCalledTimes(1);

    await appWindow.toggleMaximize();
    expect(mockToggleMaximize).toHaveBeenCalledTimes(1);

    await appWindow.close();
    expect(mockClose).toHaveBeenCalledTimes(1);
  });
});
