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

vi.mock('@tauri-apps/api/webviewWindow', () => ({
  WebviewWindow: {
    getByLabel: vi.fn(),
  },
  getCurrentWebviewWindow: () => ({
    isFullscreen: vi.fn().mockResolvedValue(false),
    setFullscreen: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
  }),
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(),
}));

vi.mock('@tauri-apps/plugin-shell', () => ({
  open: vi.fn(),
}));

import { openInExplorer } from './tauri';
import { invoke } from '@tauri-apps/api/core';

describe('openInExplorer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('invokes open_in_explorer tauri command with path', async () => {
    vi.mocked(invoke).mockResolvedValue(undefined);

    await openInExplorer('C:\\Users\\test\\project.mrp');

    expect(invoke).toHaveBeenCalledWith('open_in_explorer', {
      path: 'C:\\Users\\test\\project.mrp',
    });
  });

  it('falls back to shell open if invoke rejects', async () => {
    vi.mocked(invoke).mockRejectedValue(new Error('command not found'));
    const { open } = await import('@tauri-apps/plugin-shell');

    await openInExplorer('C:\\Users\\test\\project.mrp');

    expect(open).toHaveBeenCalledWith('C:\\Users\\test\\project.mrp');
  });
});
