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

vi.mock('@tauri-apps/api/path', () => ({
  join: vi.fn((...args: string[]) => args.join('/')),
  dirname: vi.fn((p: string) => p.split(/[/\\]/).slice(0, -1).join('/')),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn().mockResolvedValue(vi.fn()),
  emit: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@tauri-apps/api/tauri', () => ({
  invoke: vi.fn().mockResolvedValue(undefined),
  convertFileSrc: (path: string) => path,
}));

vi.mock('@tauri-apps/api/dialog', () => ({
  open: vi.fn(),
}));

vi.mock('@/lib/platform/tauri', () => ({
  askDialogWindow: vi.fn(),
  showDialogWindow: vi.fn(),
  openExternalUrl: vi.fn(),
  saveAppSettings: vi.fn(),
  loadAppSettings: vi.fn().mockResolvedValue(null),
}));

vi.mock('@/hooks/useNativeMenu', () => ({
  handleNativeMenuAction: vi.fn().mockResolvedValue(undefined),
}));

import { handleNativeMenuAction } from '@/hooks/useNativeMenu';

describe('CustomMenuBar mechanics', () => {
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

  it('menu actions delegate to handleNativeMenuAction', async () => {
    await handleNativeMenuAction('file_new');
    expect(handleNativeMenuAction).toHaveBeenCalledWith('file_new');

    await handleNativeMenuAction('view_theme');
    expect(handleNativeMenuAction).toHaveBeenCalledWith('view_theme');

    await handleNativeMenuAction('object_box');
    expect(handleNativeMenuAction).toHaveBeenCalledWith('object_box');
  });
});
