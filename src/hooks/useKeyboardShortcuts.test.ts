/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';

const { mockAppWindow } = vi.hoisted(() => ({
  mockAppWindow: {
    isFullscreen: vi.fn().mockResolvedValue(false),
    setFullscreen: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('@tauri-apps/api/webviewWindow', () => ({
  WebviewWindow: {
    getByLabel: vi.fn(),
  },
  getCurrentWebviewWindow: () => mockAppWindow,
}));

vi.mock('@tauri-apps/api/path', () => ({
  join: vi.fn((...args: string[]) => args.join('/')),
  dirname: vi.fn((p: string) => p.split(/[/\\]/).slice(0, -1).join('/')),
}));

vi.mock('@/lib/platform/tauri', () => ({
  showDialogWindow: vi.fn(),
  askDialogWindow: vi.fn(),
}));

vi.mock('@/hooks/useNativeMenu', () => ({
  handleNativeMenuAction: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/lib/platform/fullscreen', () => ({
  toggleFullscreen: vi.fn().mockResolvedValue(undefined),
  exitFullscreen: vi.fn().mockResolvedValue(undefined),
  enterFullscreen: vi.fn().mockResolvedValue(undefined),
}));

import {
  handleExport,
  handleProjectSettings,
  handleAuthoring,
  handleFullscreen,
  handleEscape,
  handleTogglePanels,
  handleExit,
} from './useKeyboardShortcuts';
import { handleNativeMenuAction } from '@/hooks/useNativeMenu';
import { toggleFullscreen, exitFullscreen } from '@/lib/platform/fullscreen';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
const appWindow = getCurrentWebviewWindow()

interface MockEventInit {
  key: string;
  code: string;
  shiftKey?: boolean;
  altKey?: boolean;
}

function createMockEvent(init: MockEventInit): KeyboardEvent {
  const event = {
    key: init.key,
    code: init.code,
    shiftKey: init.shiftKey ?? false,
    altKey: init.altKey ?? false,
    defaultPrevented: false,
    stopPropagation: vi.fn(),
    preventDefault() {
      this.defaultPrevented = true;
    },
  };
  return event as unknown as KeyboardEvent;
}

describe('useKeyboardShortcuts handlers', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('handleExport', () => {
    it('triggers onOpenExport when Ctrl+E is pressed', async () => {
      const onOpenExport = vi.fn().mockResolvedValue(undefined);
      const event = createMockEvent({ key: 'e', code: 'KeyE' });

      const handled = await handleExport(event, true, onOpenExport);

      expect(handled).toBe(true);
      expect(onOpenExport).toHaveBeenCalledTimes(1);
      expect(event.defaultPrevented).toBe(true);
    });

    it('ignores Ctrl+Shift+E or un-modified E', async () => {
      const onOpenExport = vi.fn().mockResolvedValue(undefined);

      const shiftEvent = createMockEvent({ key: 'E', code: 'KeyE', shiftKey: true });
      const handledShift = await handleExport(shiftEvent, true, onOpenExport);
      expect(handledShift).toBe(false);
      expect(onOpenExport).not.toHaveBeenCalled();

      const plainEvent = createMockEvent({ key: 'e', code: 'KeyE' });
      const handledPlain = await handleExport(plainEvent, false, onOpenExport);
      expect(handledPlain).toBe(false);
      expect(onOpenExport).not.toHaveBeenCalled();
    });
  });

  describe('handleProjectSettings', () => {
    it('triggers onOpenSettings when Ctrl+Shift+P is pressed', async () => {
      const onOpenSettings = vi.fn().mockResolvedValue(undefined);
      const event = createMockEvent({ key: 'P', code: 'KeyP', shiftKey: true });

      const handled = await handleProjectSettings(event, true, onOpenSettings);

      expect(handled).toBe(true);
      expect(onOpenSettings).toHaveBeenCalledTimes(1);
      expect(event.defaultPrevented).toBe(true);
    });

    it('ignores plain Ctrl+P without Shift', async () => {
      const onOpenSettings = vi.fn().mockResolvedValue(undefined);
      const event = createMockEvent({ key: 'p', code: 'KeyP', shiftKey: false });

      const handled = await handleProjectSettings(event, true, onOpenSettings);
      expect(handled).toBe(false);
      expect(onOpenSettings).not.toHaveBeenCalled();
    });
  });

  describe('handleAuthoring toggles', () => {
    it('triggers object_toggle_visibility on Ctrl+Shift+H', async () => {
      const event = createMockEvent({ key: 'H', code: 'KeyH', shiftKey: true });
      const handled = await handleAuthoring(event, true);
      expect(handled).toBe(true);
      expect(handleNativeMenuAction).toHaveBeenCalledWith('object_toggle_visibility');
      expect(event.defaultPrevented).toBe(true);
    });

    it('triggers object_toggle_lock on Ctrl+Shift+L', async () => {
      const event = createMockEvent({ key: 'L', code: 'KeyL', shiftKey: true });
      const handled = await handleAuthoring(event, true);
      expect(handled).toBe(true);
      expect(handleNativeMenuAction).toHaveBeenCalledWith('object_toggle_lock');
      expect(event.defaultPrevented).toBe(true);
    });

    it('triggers object_toggle_mask on Ctrl+M', async () => {
      const event = createMockEvent({ key: 'm', code: 'KeyM', shiftKey: false });
      const handled = await handleAuthoring(event, true);
      expect(handled).toBe(true);
      expect(handleNativeMenuAction).toHaveBeenCalledWith('object_toggle_mask');
      expect(event.defaultPrevented).toBe(true);
    });

    it('triggers object_toggle_fill on Alt+/', async () => {
      const event = createMockEvent({ key: '/', code: 'Slash', altKey: true });
      const handled = await handleAuthoring(event, false);
      expect(handled).toBe(true);
      expect(handleNativeMenuAction).toHaveBeenCalledWith('object_toggle_fill');
      expect(event.defaultPrevented).toBe(true);
    });

    it('triggers object_toggle_stroke on Shift+/', async () => {
      const event = createMockEvent({ key: '?', code: 'Slash', shiftKey: true });
      const handled = await handleAuthoring(event, false);
      expect(handled).toBe(true);
      expect(handleNativeMenuAction).toHaveBeenCalledWith('object_toggle_stroke');
      expect(event.defaultPrevented).toBe(true);
    });

    it('triggers object_toggle_shadow on Alt+Shift+/', async () => {
      const event = createMockEvent({ key: '?', code: 'Slash', altKey: true, shiftKey: true });
      const handled = await handleAuthoring(event, false);
      expect(handled).toBe(true);
      expect(handleNativeMenuAction).toHaveBeenCalledWith('object_toggle_shadow');
      expect(event.defaultPrevented).toBe(true);
    });
  });

  describe('handleFullscreen', () => {
    it('triggers fullscreen on F11', async () => {
      const event = createMockEvent({ key: 'F11', code: 'F11' });
      const handled = await handleFullscreen(event);
      expect(handled).toBe(true);
      expect(toggleFullscreen).toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(true);
    });

    it('ignores other keys', async () => {
      const event = createMockEvent({ key: 'F10', code: 'F10' });
      const handled = await handleFullscreen(event);
      expect(handled).toBe(false);
    });
  });

  describe('handleEscape', () => {
    it('exits fullscreen when in fullscreen and Esc is pressed', async () => {
      vi.mocked(appWindow.isFullscreen).mockResolvedValueOnce(true);
      const event = createMockEvent({ key: 'Escape', code: 'Escape' });
      const handled = await handleEscape(event);

      expect(handled).toBe(true);
      expect(exitFullscreen).toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(true);
    });

    it('ignores Esc when not in fullscreen', async () => {
      vi.mocked(appWindow.isFullscreen).mockResolvedValueOnce(false);
      const event = createMockEvent({ key: 'Escape', code: 'Escape' });
      const handled = await handleEscape(event);

      expect(handled).toBe(false);
      expect(exitFullscreen).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(false);
    });

    it('ignores non-Escape keys', async () => {
      const event = createMockEvent({ key: 'Enter', code: 'Enter' });
      const handled = await handleEscape(event);
      expect(handled).toBe(false);
    });
  });

  describe('handleTogglePanels', () => {
    it('toggles panels on Tab key', async () => {
      const event = createMockEvent({ key: 'Tab', code: 'Tab' });
      const handled = await handleTogglePanels(event);

      expect(handled).toBe(true);
      expect(handleNativeMenuAction).toHaveBeenCalledWith('view_toggle_panels');
      expect(event.defaultPrevented).toBe(true);
    });

    it('ignores Tab when modifier keys are pressed', async () => {
      const ctrlEvent = {
        ...createMockEvent({ key: 'Tab', code: 'Tab' }),
        ctrlKey: true,
      } as unknown as KeyboardEvent;
      const handled = await handleTogglePanels(ctrlEvent);
      expect(handled).toBe(false);
      expect(handleNativeMenuAction).not.toHaveBeenCalled();
    });

    it('ignores non-Tab keys', async () => {
      const event = createMockEvent({ key: 'Space', code: 'Space' });
      const handled = await handleTogglePanels(event);
      expect(handled).toBe(false);
    });
  });

  describe('handleExit', () => {
    it('triggers requestClose on Alt+F4 when provided', async () => {
      const event = {
        ...createMockEvent({ key: 'F4', code: 'F4', altKey: true }),
        altKey: true,
        ctrlKey: false,
        metaKey: false,
      } as unknown as KeyboardEvent;

      const requestClose = vi.fn().mockResolvedValue(true);
      const handled = await handleExit(event, requestClose);
      expect(handled).toBe(true);
      expect(requestClose).toHaveBeenCalled();
      expect(appWindow.close).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(true);
    });

    it('falls back to appWindow.close on Alt+F4 when requestClose is omitted', async () => {
      const event = {
        ...createMockEvent({ key: 'F4', code: 'F4', altKey: true }),
        altKey: true,
        ctrlKey: false,
        metaKey: false,
      } as unknown as KeyboardEvent;

      const handled = await handleExit(event);
      expect(handled).toBe(true);
      expect(appWindow.close).toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(true);
    });

    it('triggers requestClose on Cmd+Q when provided', async () => {
      const event = {
        ...createMockEvent({ key: 'q', code: 'KeyQ' }),
        metaKey: true,
        ctrlKey: false,
        altKey: false,
      } as unknown as KeyboardEvent;

      const requestClose = vi.fn().mockResolvedValue(true);
      const handled = await handleExit(event, requestClose);
      expect(handled).toBe(true);
      expect(requestClose).toHaveBeenCalled();
      expect(appWindow.close).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(true);
    });

    it('ignores regular F4 without Alt', async () => {
      const event = {
        ...createMockEvent({ key: 'F4', code: 'F4' }),
        altKey: false,
        ctrlKey: false,
        metaKey: false,
      } as unknown as KeyboardEvent;

      const handled = await handleExit(event);
      expect(handled).toBe(false);
    });
  });
});
