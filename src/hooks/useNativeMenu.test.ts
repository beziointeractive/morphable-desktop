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

const { mockEmit, mockIsFullscreen, mockSetFullscreen, mockClose } = vi.hoisted(() => ({
  mockEmit: vi.fn().mockResolvedValue(undefined),
  mockIsFullscreen: vi.fn().mockResolvedValue(false),
  mockSetFullscreen: vi.fn().mockResolvedValue(undefined),
  mockClose: vi.fn(),
}));

vi.mock('@tauri-apps/api/path', () => ({
  join: vi.fn((...args: string[]) => args.join('/')),
  dirname: vi.fn((p: string) => p.split(/[/\\]/).slice(0, -1).join('/')),
}));

vi.mock('@tauri-apps/api/event', () => ({
  emit: (...args: unknown[]) => mockEmit(...args),
  listen: vi.fn().mockResolvedValue(vi.fn()),
}));

vi.mock('@tauri-apps/api/webviewWindow', () => ({
  getCurrentWebviewWindow: () => ({
    isFullscreen: () => mockIsFullscreen(),
    setFullscreen: (val: boolean) => mockSetFullscreen(val),
    isMaximized: vi.fn().mockResolvedValue(false),
    maximize: vi.fn().mockResolvedValue(undefined),
    unmaximize: vi.fn().mockResolvedValue(undefined),
    outerSize: vi.fn().mockResolvedValue({ width: 1200, height: 680 }),
    scaleFactor: vi.fn().mockResolvedValue(1),
    setSize: vi.fn().mockResolvedValue(undefined),
    close: mockClose,
  }),
}));

vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: vi.fn(),
}));

vi.mock('@tauri-apps/plugin-fs', () => ({
  readTextFile: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({
  convertFileSrc: (p: string) => p,
  invoke: vi.fn(),
}));

vi.mock('@/lib/platform/tauri', () => ({
  askDialogWindow: vi.fn(),
  showDialogWindow: vi.fn(),
  openExternalUrl: vi.fn(),
}));

import { handleNativeMenuAction } from './useNativeMenu';
import { useEditorStore } from '@/stores/editorStore';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { useHistoryStore } from '@/stores/historyStore';
import { useDockStore } from '@/stores/dockStore';
import { AddObjectCommand } from '@/engine/commands/AddObjectCommand';

describe('useNativeMenu action handlers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useRuntimeStore.getState().initRuntime('youtube_video');
    useEditorStore.setState({
      selectedIds: [],
    });
  });

  describe('Edit menu actions', () => {
    it('handles edit_duplicate', async () => {
      const spy = vi.spyOn(useEditorStore.getState(), 'duplicateFocused').mockImplementation(() => {});
      await handleNativeMenuAction('edit_duplicate');
      expect(spy).toHaveBeenCalled();
    });

    it('handles edit_arrange actions', async () => {
      const spy = vi.spyOn(useEditorStore.getState(), 'reorderSelected').mockImplementation(() => {});

      await handleNativeMenuAction('edit_arrange_front');
      expect(spy).toHaveBeenCalledWith('front');

      await handleNativeMenuAction('edit_arrange_forward');
      expect(spy).toHaveBeenCalledWith('forward');

      await handleNativeMenuAction('edit_arrange_backward');
      expect(spy).toHaveBeenCalledWith('backward');

      await handleNativeMenuAction('edit_arrange_back');
      expect(spy).toHaveBeenCalledWith('back');
    });
  });

  describe('Objects menu actions', () => {
    it('handles object_new_anim_* by opening/activating animate panel and staging type', async () => {
      const openSpy = vi.spyOn(useDockStore.getState(), 'openPanel').mockImplementation(() => {});
      const activateSpy = vi.spyOn(useDockStore.getState(), 'activatePanel').mockImplementation(() => {});
      const isPanelOpenSpy = vi.spyOn(useDockStore.getState(), 'isPanelOpen').mockReturnValue(false);
      const setStagedSpy = vi.spyOn(useEditorStore.getState(), 'setStagedAnimType').mockImplementation(() => {});
      const setOpenSpy = vi.spyOn(useEditorStore.getState(), 'setAnimationPanelOpen').mockImplementation(() => {});
      const setSubtypeSpy = vi.spyOn(useEditorStore.getState(), 'setMoveSubType').mockImplementation(() => {});

      await handleNativeMenuAction('object_new_anim_scale');

      expect(isPanelOpenSpy).toHaveBeenCalledWith('animate');
      expect(openSpy).toHaveBeenCalledWith('animate');
      expect(activateSpy).toHaveBeenCalledWith('animate');
      expect(setOpenSpy).toHaveBeenCalledWith(true);
      expect(setStagedSpy).toHaveBeenCalledWith('scale');

      await handleNativeMenuAction('object_new_anim_waypoints');
      expect(setStagedSpy).toHaveBeenCalledWith('waypoints');
      expect(setSubtypeSpy).toHaveBeenCalledWith('waypoints');
    });

    it('handles object_toggle_visibility', async () => {
      const cmd = new AddObjectCommand('box', { x: 0, y: 0, visible: true });
      useHistoryStore.getState().executeCommand(cmd);
      const id = cmd.getCreatedId()!;
      useEditorStore.setState({ selectedIds: [id] });

      await handleNativeMenuAction('object_toggle_visibility');
      const updated = useRuntimeStore.getState().objects.find(o => o.id === id);
      expect(updated?.props.visible).toBe(false);
    });

    it('handles object_toggle_lock', async () => {
      const cmd = new AddObjectCommand('box', { x: 0, y: 0, locked: false });
      useHistoryStore.getState().executeCommand(cmd);
      const id = cmd.getCreatedId()!;
      useEditorStore.setState({ selectedIds: [id] });

      await handleNativeMenuAction('object_toggle_lock');
      const updated = useRuntimeStore.getState().objects.find(o => o.id === id);
      expect(updated?.props.locked).toBe(true);
    });

    it('handles object_toggle_mask', async () => {
      const cmd = new AddObjectCommand('box', { x: 0, y: 0, mask: false });
      useHistoryStore.getState().executeCommand(cmd);
      const id = cmd.getCreatedId()!;
      useEditorStore.setState({ selectedIds: [id] });

      await handleNativeMenuAction('object_toggle_mask');
      const updated = useRuntimeStore.getState().objects.find(o => o.id === id);
      expect(updated?.props.mask).toBe(true);
    });

    it('handles object_toggle_fill', async () => {
      const cmd = new AddObjectCommand('box', { x: 0, y: 0, colorEnabled: true });
      useHistoryStore.getState().executeCommand(cmd);
      const id = cmd.getCreatedId()!;
      useEditorStore.setState({ selectedIds: [id] });

      await handleNativeMenuAction('object_toggle_fill');
      const updated = useRuntimeStore.getState().objects.find(o => o.id === id);
      expect(updated?.props.colorEnabled).toBe(false);
    });

    it('handles object_toggle_stroke', async () => {
      const cmd = new AddObjectCommand('box', { x: 0, y: 0, stroke: false });
      useHistoryStore.getState().executeCommand(cmd);
      const id = cmd.getCreatedId()!;
      useEditorStore.setState({ selectedIds: [id] });

      await handleNativeMenuAction('object_toggle_stroke');
      const updated = useRuntimeStore.getState().objects.find(o => o.id === id);
      expect(updated?.props.stroke).toBe(true);
    });

    it('handles object_toggle_shadow', async () => {
      const cmd = new AddObjectCommand('box', { x: 0, y: 0, shadow: false });
      useHistoryStore.getState().executeCommand(cmd);
      const id = cmd.getCreatedId()!;
      useEditorStore.setState({ selectedIds: [id] });

      await handleNativeMenuAction('object_toggle_shadow');
      const updated = useRuntimeStore.getState().objects.find(o => o.id === id);
      expect(updated?.props.shadow).toBe(true);
    });
  });

  describe('File menu actions', () => {
    it('handles file_exit using requestClose when provided', async () => {
      const { getCurrentWebviewWindow } = await import('@tauri-apps/api/webviewWindow');
      const appWindow = getCurrentWebviewWindow();
      const requestClose = vi.fn().mockResolvedValue(true);
      await handleNativeMenuAction('file_exit', { requestClose });
      expect(requestClose).toHaveBeenCalled();
      expect(appWindow.close).not.toHaveBeenCalled();
    });

    it('falls back to appWindow.close on file_exit when requestClose is omitted', async () => {
      const { getCurrentWebviewWindow } = await import('@tauri-apps/api/webviewWindow');
      const appWindow = getCurrentWebviewWindow();
      await handleNativeMenuAction('file_exit');
      expect(appWindow.close).toHaveBeenCalled();
    });
  });

  describe('View menu actions', () => {
    it('handles view_fullscreen', async () => {
      mockIsFullscreen.mockResolvedValueOnce(false);
      await handleNativeMenuAction('view_fullscreen');
      expect(mockSetFullscreen).toHaveBeenCalledWith(true);
    });

    it('handles view_clip_to_canvas', async () => {
      const { useProjectStore } = await import('@/stores/projectStore');
      const initial = useProjectStore.getState().projectSettings.clipToCanvas;
      await handleNativeMenuAction('view_clip_to_canvas');
      expect(useProjectStore.getState().projectSettings.clipToCanvas).toBe(!initial);
    });

    it('handles view_snap_grid', async () => {
      const { useProjectStore } = await import('@/stores/projectStore');
      const initial = useProjectStore.getState().projectSettings.gridSnap;
      await handleNativeMenuAction('view_snap_grid');
      expect(useProjectStore.getState().projectSettings.gridSnap).toBe(!initial);
    });

    it('handles view_snap_guides', async () => {
      const { useProjectStore } = await import('@/stores/projectStore');
      const initial = useProjectStore.getState().projectSettings.showSnapGuides ?? true;
      await handleNativeMenuAction('view_snap_guides');
      expect(useProjectStore.getState().projectSettings.showSnapGuides).toBe(!initial);
    });

    it('handles view_reset by emitting menu-reset-view', async () => {
      await handleNativeMenuAction('view_reset');
      expect(mockEmit).toHaveBeenCalledWith('menu-reset-view');
    });
  });
});
