/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useEffect } from 'react';
import { listen, emit } from '@tauri-apps/api/event';
import { open } from '@tauri-apps/plugin-dialog';
import { readTextFile } from '@tauri-apps/plugin-fs';
import { convertFileSrc } from '@tauri-apps/api/core';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { useProjectStore } from '@/stores/projectStore';
import { useEditorStore } from '@/stores/editorStore';
import { useHistoryStore } from '@/stores/historyStore';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { useTimelineStore } from '@/stores/timelineStore';
import { useDockStore } from '@/stores/dockStore';
import { useSettings } from '@/hooks/useSettings';
import { useFileSystem } from '@/hooks/useFileSystem';
import { AddObjectCommand } from '@/engine/commands/AddObjectCommand';
import { UpdatePropertyCommand, DISCRETE_EDIT } from '@/engine/commands/UpdatePropertyCommand';
import { BatchCommand } from '@/engine/Command';
import { listPanelIds } from '@/components/dock/panelRegistry';
import { askDialogWindow, showDialogWindow, openExternalUrl, grantAssetFiles } from '@/lib/platform/tauri';
import { unsavedWorkMessage, UNSAVED_WORK_CHOICES } from '@/lib/project/unsavedWork';
import { getSvgIntrinsicSize, isSvgSource } from '@/lib/svg/svgHelper';
import { toggleFullscreen } from '@/lib/platform/fullscreen';
import { sanitizeSvg } from '@/lib/svg/svgSanitizer';
import { WINDOW_EVENTS } from '@/lib/core/constants';
import type { TAnimationType } from '@/engine/Types';
const appWindow = getCurrentWebviewWindow()

const getFileName = (path: string): string => {
  const base = path.split(/[/\\]/).pop() || 'Untitled';
  return base.replace(/\.[^/.]+$/, '');
};

const randomHex = (): string => {
  const h = Math.random() * 360;
  const s = 0.7;
  const l = 0.6;
  const chroma = s * Math.min(l, 1 - l);
  const toHexChannel = (channelOffset: number) => {
    const hueSector = (channelOffset + h / 30) % 12;
    const channelValue = l - chroma * Math.max(-1, Math.min(hueSector - 3, Math.min(9 - hueSector, 1)));
    return Math.round(255 * channelValue).toString(16).padStart(2, '0');
  };
  return `#${toHexChannel(0)}${toHexChannel(8)}${toHexChannel(4)}`;
};

export interface NativeMenuContext {
  saveProjectAs?: () => Promise<{ error?: unknown; path?: string }>;
  loadProject?: () => Promise<{ error: boolean; path?: string }>;
  saveProjectToPath?: (path: string) => Promise<boolean>;
  requestClose?: () => Promise<boolean>;
  appSettings?: { theme: 'dark' | 'light' };
  updateSetting?: (key: 'theme', value: 'dark' | 'light') => Promise<boolean>;
  onOpenExport?: () => void | Promise<void>;
  onOpenSettings?: () => void | Promise<void>;
  onOpenAbout?: () => void;
}

/**
 * Handles incoming native desktop menu actions.
 */
export async function handleNativeMenuAction(action: string, context: NativeMenuContext = {}): Promise<void> {
  const { saveProjectAs, loadProject, saveProjectToPath, requestClose, appSettings, updateSetting, onOpenExport, onOpenSettings, onOpenAbout } = context;

  switch (action) {
    case 'file_new': {
      if (useProjectStore.getState().isDirty) {
        const currentProjectPath = useProjectStore.getState().currentProjectPath;
        const answer = await askDialogWindow(
          unsavedWorkMessage(currentProjectPath, 'opening'),
          UNSAVED_WORK_CHOICES,
        );
        if (answer === 'save') {
          const ok = currentProjectPath && saveProjectToPath
            ? await saveProjectToPath(currentProjectPath)
            : saveProjectAs
              ? !(await saveProjectAs()).error
              : false;
          if (!ok) return;
        } else if (answer !== 'discard') {
          return;
        }
      }
      useProjectStore.getState().setCurrentProjectPath(null);
      useProjectStore.getState().resetProjectSettings();
      useProjectStore.getState().markSaved();
      useHistoryStore.getState().clearHistory();
      useRuntimeStore.getState().initRuntime('youtube_video');
      useEditorStore.getState().clearSelection();
      useEditorStore.getState().setEditorMode('edit');
      useTimelineStore.getState().setCurrentTime(0);
      await emit('menu-reset-view');
      break;
    }

    case 'file_open': {
      if (loadProject) {
        await loadProject();
      }
      break;
    }

    case 'file_save': {
      const currentPath = useProjectStore.getState().currentProjectPath;
      if (!currentPath && saveProjectAs) {
        const saved = await saveProjectAs();
        if (!saved.error) await showDialogWindow('Project saved', 'info');
      } else if (currentPath && saveProjectToPath) {
        const saved = await saveProjectToPath(currentPath);
        if (saved) await showDialogWindow('Project saved', 'info');
        else await showDialogWindow('Failed to save project', 'error');
      }
      break;
    }

    case 'file_save_as': {
      if (saveProjectAs) {
        const saved = await saveProjectAs();
        if (!saved.error) await showDialogWindow('Project saved', 'info');
      }
      break;
    }

    case 'file_export': {
      if (onOpenExport) {
        await onOpenExport();
      }
      break;
    }

    case 'file_settings': {
      if (onOpenSettings) {
        await onOpenSettings();
      }
      break;
    }

    case 'file_exit': {
      if (requestClose) {
        await requestClose();
      } else {
        await appWindow.close();
      }
      break;
    }

    case 'edit_undo': {
      useHistoryStore.getState().undo();
      break;
    }

    case 'edit_redo': {
      useHistoryStore.getState().redo();
      break;
    }

    case 'edit_cut': {
      const editor = useEditorStore.getState();
      await editor.copyFocused();
      editor.deleteFocused();
      break;
    }

    case 'edit_copy': {
      await useEditorStore.getState().copyFocused();
      break;
    }

    case 'edit_paste': {
      await useEditorStore.getState().pasteFocused();
      break;
    }

    case 'edit_delete': {
      useEditorStore.getState().deleteFocused();
      break;
    }

    case 'edit_select_all': {
      const objects = useRuntimeStore.getState().objects;
      useEditorStore.getState().selectMany(objects.map((o) => o.id));
      break;
    }

    case 'edit_duplicate': {
      useEditorStore.getState().duplicateFocused();
      break;
    }

    case 'edit_deselect': {
      useEditorStore.getState().clearSelection();
      break;
    }

    case 'edit_rename': {
      useEditorStore.getState().renameFocused();
      break;
    }

    case 'edit_arrange_front': {
      useEditorStore.getState().reorderSelected('front');
      break;
    }

    case 'edit_arrange_forward': {
      useEditorStore.getState().reorderSelected('forward');
      break;
    }

    case 'edit_arrange_backward': {
      useEditorStore.getState().reorderSelected('backward');
      break;
    }

    case 'edit_arrange_back': {
      useEditorStore.getState().reorderSelected('back');
      break;
    }

    case 'object_box': {
      const runtime = useRuntimeStore.getState().runtime;
      if (!runtime) return;
      const cmd = new AddObjectCommand('box', {
        x: Math.round(Math.random() * 400 + 100),
        y: Math.round(Math.random() * 400 + 100),
        size: 100,
        color: randomHex(),
      });
      useHistoryStore.getState().executeCommand(cmd);
      const id = cmd.getCreatedId();
      if (id) useEditorStore.getState().selectObject(id, false);
      break;
    }

    case 'object_circle': {
      const runtime = useRuntimeStore.getState().runtime;
      if (!runtime) return;
      const cmd = new AddObjectCommand('circle', {
        x: Math.round(Math.random() * 400 + 100),
        y: Math.round(Math.random() * 400 + 100),
        size: 100,
        color: randomHex(),
      });
      useHistoryStore.getState().executeCommand(cmd);
      const id = cmd.getCreatedId();
      if (id) useEditorStore.getState().selectObject(id, false);
      break;
    }

    case 'object_text': {
      const runtime = useRuntimeStore.getState().runtime;
      if (!runtime) return;
      const cmd = new AddObjectCommand('text', {
        x: Math.round(Math.random() * 400 + 100),
        y: Math.round(Math.random() * 400 + 100),
        text: 'New Text',
        fontSize: 32,
        fontFamily: 'Montserrat',
        fontWeight: 400,
        textAlign: 'center',
        verticalAlign: 'middle',
        autoResize: 'both',
        color: '#ffffff',
      });
      useHistoryStore.getState().executeCommand(cmd);
      const id = cmd.getCreatedId();
      if (id) useEditorStore.getState().selectObject(id, false);
      break;
    }

    case 'object_shape': {
      const runtime = useRuntimeStore.getState().runtime;
      if (!runtime) return;
      const cmd = new AddObjectCommand('shape', {
        x: Math.round(Math.random() * 400 + 200),
        y: Math.round(Math.random() * 400 + 200),
        color: randomHex(),
      });
      useHistoryStore.getState().executeCommand(cmd);
      const id = cmd.getCreatedId();
      if (id) useEditorStore.getState().selectObject(id, false);
      break;
    }

    case 'object_image': {
      const runtime = useRuntimeStore.getState().runtime;
      if (!runtime) return;
      const selected = await open({
        multiple: false,
        filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }],
      });
      if (selected && typeof selected === 'string') {
        await grantAssetFiles([selected]);
        const src = convertFileSrc(selected);
        const name = getFileName(selected);
        const img = new Image();
        img.src = src;
        await new Promise<void>((resolve) => {
          const timeout = setTimeout(() => resolve(), 2000);
          img.onload = () => {
            clearTimeout(timeout);
            const width = img.naturalWidth || 200;
            const height = img.naturalHeight || 200;
            const cmd = new AddObjectCommand('image', {
              src,
              name,
              x: Math.round(Math.random() * 400 + 100),
              y: Math.round(Math.random() * 400 + 100),
              width,
              height,
            });
            useHistoryStore.getState().executeCommand(cmd);
            const id = cmd.getCreatedId();
            if (id) useEditorStore.getState().selectObject(id, false);
            resolve();
          };
          img.onerror = () => {
            clearTimeout(timeout);
            const cmd = new AddObjectCommand('image', {
              src,
              name,
              x: Math.round(Math.random() * 400 + 100),
              y: Math.round(Math.random() * 400 + 100),
              width: 200,
              height: 200,
            });
            useHistoryStore.getState().executeCommand(cmd);
            const id = cmd.getCreatedId();
            if (id) useEditorStore.getState().selectObject(id, false);
            resolve();
          };
        });
      }
      break;
    }

    case 'object_svg': {
      const runtime = useRuntimeStore.getState().runtime;
      if (!runtime) return;
      const selected = await open({
        multiple: false,
        filters: [{ name: 'SVG', extensions: ['svg'] }],
      });
      if (selected && typeof selected === 'string') {
        await grantAssetFiles([selected]);
        const rawSvgSource = await readTextFile(selected);
        if (!isSvgSource(rawSvgSource)) {
          await showDialogWindow('That file could not be parsed as an SVG.', 'error');
          return;
        }
        const { markup: svgSource } = sanitizeSvg(rawSvgSource);
        const { width, height } = getSvgIntrinsicSize(svgSource);
        const largest = Math.max(width, height);
        const scale = largest < 100 || largest > 600 ? 300 / largest : 1;
        const cmd = new AddObjectCommand('svg', {
          src: convertFileSrc(selected),
          svgSource,
          x: Math.round(Math.random() * 400 + 100),
          y: Math.round(Math.random() * 400 + 100),
          width: Math.round(width * scale),
          height: Math.round(height * scale),
        });
        useHistoryStore.getState().executeCommand(cmd);
        const id = cmd.getCreatedId();
        if (id) useEditorStore.getState().selectObject(id, false);
      }
      break;
    }

    case 'object_video': {
      const runtime = useRuntimeStore.getState().runtime;
      if (!runtime) return;
      const selected = await open({
        multiple: false,
        filters: [{ name: 'Videos', extensions: ['mp4', 'webm', 'mov', 'avi'] }],
      });
      if (selected && typeof selected === 'string') {
        await grantAssetFiles([selected]);
        const src = convertFileSrc(selected);
        const name = getFileName(selected);
        const video = document.createElement('video');
        video.preload = 'metadata';
        video.src = src;
        await new Promise<void>((resolve) => {
          const timeout = setTimeout(() => resolve(), 3000);
          video.onloadedmetadata = () => {
            clearTimeout(timeout);
            const width = video.videoWidth || 320;
            const height = video.videoHeight || 240;
            const cmd = new AddObjectCommand('video', {
              src,
              name,
              x: Math.round(Math.random() * 400 + 100),
              y: Math.round(Math.random() * 400 + 100),
              width,
              height,
              autoplay: false,
              loop: false,
              duration: video.duration || 0,
            });
            useHistoryStore.getState().executeCommand(cmd);
            const id = cmd.getCreatedId();
            if (id) useEditorStore.getState().selectObject(id, false);
            resolve();
          };
          video.onerror = () => {
            clearTimeout(timeout);
            const cmd = new AddObjectCommand('video', {
              src,
              name,
              x: Math.round(Math.random() * 400 + 100),
              y: Math.round(Math.random() * 400 + 100),
              width: 320,
              height: 240,
              autoplay: false,
              loop: false,
              duration: 0,
            });
            useHistoryStore.getState().executeCommand(cmd);
            const id = cmd.getCreatedId();
            if (id) useEditorStore.getState().selectObject(id, false);
            resolve();
          };
          video.load();
        });
      }
      break;
    }

    case 'object_audio': {
      const runtime = useRuntimeStore.getState().runtime;
      if (!runtime) return;
      const selected = await open({
        multiple: false,
        filters: [{ name: 'Audio', extensions: ['mp3', 'wav', 'ogg', 'm4a', 'aac'] }],
      });
      if (selected && typeof selected === 'string') {
        await grantAssetFiles([selected]);
        const src = convertFileSrc(selected);
        const name = getFileName(selected);
        const audio = new Audio();
        audio.src = src;
        await new Promise<void>((resolve) => {
          const timeout = setTimeout(() => resolve(), 3000);
          audio.onloadedmetadata = () => {
            clearTimeout(timeout);
            const cmd = new AddObjectCommand('audio', {
              src,
              name,
              x: Math.round(Math.random() * 400 + 100),
              y: Math.round(Math.random() * 400 + 100),
              width: 48,
              height: 48,
              autoplay: false,
              loop: false,
              duration: audio.duration || 0,
            });
            useHistoryStore.getState().executeCommand(cmd);
            const id = cmd.getCreatedId();
            if (id) useEditorStore.getState().selectObject(id, false);
            resolve();
          };
          audio.onerror = () => {
            clearTimeout(timeout);
            const cmd = new AddObjectCommand('audio', {
              src,
              name,
              x: Math.round(Math.random() * 400 + 100),
              y: Math.round(Math.random() * 400 + 100),
              width: 48,
              height: 48,
              autoplay: false,
              loop: false,
              duration: 0,
            });
            useHistoryStore.getState().executeCommand(cmd);
            const id = cmd.getCreatedId();
            if (id) useEditorStore.getState().selectObject(id, false);
            resolve();
          };
          audio.load();
        });
      }
      break;
    }

    case 'object_group': {
      const { selectedIds: currentIds } = useEditorStore.getState();
      if (currentIds.length > 0) {
        useRuntimeStore.getState().groupObjects(currentIds);
      }
      break;
    }

    case 'object_ungroup': {
      const { selectedIds: currentIds } = useEditorStore.getState();
      if (currentIds.length > 0) {
        useRuntimeStore.getState().ungroupObjects(currentIds);
      }
      break;
    }

    case 'object_toggle_visibility': {
      const { selectedIds: ids } = useEditorStore.getState();
      const objects = useRuntimeStore.getState().objects;
      if (ids.length === 0) break;
      const selected = objects.filter(o => ids.includes(o.id));
      // If any are visible (or default visible), hide all; otherwise show all
      const anyVisible = selected.some(o => o.props.visible !== false);
      const cmds = selected.map(o =>
        new UpdatePropertyCommand(o.id, { visible: o.props.visible }, { visible: !anyVisible }, DISCRETE_EDIT),
      );
      if (cmds.length === 1) useHistoryStore.getState().executeCommand(cmds[0]);
      else if (cmds.length > 1) useHistoryStore.getState().executeCommand(new BatchCommand('Toggle visibility', cmds));
      break;
    }

    case 'object_toggle_lock': {
      const { selectedIds: ids } = useEditorStore.getState();
      const objects = useRuntimeStore.getState().objects;
      if (ids.length === 0) break;
      const selected = objects.filter(o => ids.includes(o.id));
      const anyLocked = selected.some(o => o.props.locked === true);
      const cmds = selected.map(o =>
        new UpdatePropertyCommand(o.id, { locked: o.props.locked }, { locked: !anyLocked }, DISCRETE_EDIT),
      );
      if (cmds.length === 1) useHistoryStore.getState().executeCommand(cmds[0]);
      else if (cmds.length > 1) useHistoryStore.getState().executeCommand(new BatchCommand('Toggle lock', cmds));
      break;
    }

    case 'object_toggle_mask': {
      const { selectedIds: ids } = useEditorStore.getState();
      const objects = useRuntimeStore.getState().objects;
      if (ids.length === 0) break;
      const selected = objects.filter(o => ids.includes(o.id));
      const anyMasked = selected.some(o => o.props.mask === true);
      const cmds = selected.map(o =>
        new UpdatePropertyCommand(o.id, { mask: o.props.mask }, { mask: !anyMasked }, DISCRETE_EDIT),
      );
      if (cmds.length === 1) useHistoryStore.getState().executeCommand(cmds[0]);
      else if (cmds.length > 1) useHistoryStore.getState().executeCommand(new BatchCommand('Toggle mask', cmds));
      break;
    }

    case 'object_toggle_fill': {
      const { selectedIds: ids } = useEditorStore.getState();
      const objects = useRuntimeStore.getState().objects;
      if (ids.length === 0) break;
      const selected = objects.filter(o => ids.includes(o.id));
      // colorEnabled defaults to true when absent
      const anyFilled = selected.some(o => o.props.colorEnabled !== false);
      const cmds = selected.map(o =>
        new UpdatePropertyCommand(o.id, { colorEnabled: o.props.colorEnabled }, { colorEnabled: !anyFilled }, DISCRETE_EDIT),
      );
      if (cmds.length === 1) useHistoryStore.getState().executeCommand(cmds[0]);
      else if (cmds.length > 1) useHistoryStore.getState().executeCommand(new BatchCommand('Toggle fill', cmds));
      break;
    }

    case 'object_toggle_stroke': {
      const { selectedIds: ids } = useEditorStore.getState();
      const objects = useRuntimeStore.getState().objects;
      if (ids.length === 0) break;
      const selected = objects.filter(o => ids.includes(o.id));
      const anyStroked = selected.some(o => o.props.stroke === true);
      const cmds = selected.map(o =>
        new UpdatePropertyCommand(o.id, { stroke: o.props.stroke }, { stroke: !anyStroked }, DISCRETE_EDIT),
      );
      if (cmds.length === 1) useHistoryStore.getState().executeCommand(cmds[0]);
      else if (cmds.length > 1) useHistoryStore.getState().executeCommand(new BatchCommand('Toggle stroke', cmds));
      break;
    }

    case 'object_toggle_shadow': {
      const { selectedIds: ids } = useEditorStore.getState();
      const objects = useRuntimeStore.getState().objects;
      if (ids.length === 0) break;
      const selected = objects.filter(o => ids.includes(o.id));
      const anyShadowed = selected.some(o => o.props.shadow === true);
      const cmds = selected.map(o =>
        new UpdatePropertyCommand(o.id, { shadow: o.props.shadow }, { shadow: !anyShadowed }, DISCRETE_EDIT),
      );
      if (cmds.length === 1) useHistoryStore.getState().executeCommand(cmds[0]);
      else if (cmds.length > 1) useHistoryStore.getState().executeCommand(new BatchCommand('Toggle shadow', cmds));
      break;
    }

    case 'view_theme': {
      if (appSettings && updateSetting) {
        const nextTheme = appSettings.theme === 'dark' ? 'light' : 'dark';
        await updateSetting('theme', nextTheme);
        await emit(WINDOW_EVENTS.refreshAppSettings);
      }
      break;
    }

    case 'view_toggle_panels': {
      const dock = useDockStore.getState();
      const panelIds = listPanelIds().filter((id) => dock.canClosePanel(id));
      const anyOpen = panelIds.some((id) => dock.isPanelOpen(id));
      if (anyOpen) {
        panelIds.forEach((id) => {
          if (dock.isPanelOpen(id)) dock.closePanel(id);
        });
      } else {
        dock.closedPanels.slice().forEach((id) => {
          dock.openPanel(id);
        });
      }
      break;
    }

    case 'panel_scene': {
      useDockStore.getState().togglePanel('scene');
      break;
    }

    case 'panel_properties': {
      useDockStore.getState().togglePanel('properties');
      break;
    }

    case 'panel_animate': {
      useDockStore.getState().togglePanel('animate');
      break;
    }

    case 'panel_timeline': {
      useDockStore.getState().togglePanel('timeline');
      break;
    }

    case 'panel_reset': {
      useDockStore.getState().resetLayout();
      break;
    }

    case 'view_toggle_grid': {
      const { projectSettings, setProjectSettings } = useProjectStore.getState();
      setProjectSettings({ ...projectSettings, showGrid: !projectSettings.showGrid });
      break;
    }

    case 'view_ghost_preview': {
      const { projectSettings, setProjectSettings } = useProjectStore.getState();
      setProjectSettings({ ...projectSettings, showGhostPreview: !projectSettings.showGhostPreview });
      break;
    }

    case 'view_clip_to_canvas': {
      const { projectSettings, setProjectSettings } = useProjectStore.getState();
      setProjectSettings({ ...projectSettings, clipToCanvas: !projectSettings.clipToCanvas });
      break;
    }

    case 'view_snap_grid': {
      const { projectSettings, setProjectSettings } = useProjectStore.getState();
      setProjectSettings({ ...projectSettings, gridSnap: !projectSettings.gridSnap });
      break;
    }

    case 'view_snap_guides': {
      const { projectSettings, setProjectSettings } = useProjectStore.getState();
      setProjectSettings({ ...projectSettings, showSnapGuides: !(projectSettings.showSnapGuides ?? true) });
      break;
    }

    case 'view_fullscreen': {
      await toggleFullscreen();
      break;
    }

    case 'view_reset': {
      await emit('menu-reset-view');
      break;
    }

    case 'help_docs': {
      await openExternalUrl('https://morphable.video');
      break;
    }

    case 'help_about': {
      if (onOpenAbout) {
        onOpenAbout();
      } else {
        await showDialogWindow(
          'Morphable — Community Edition\nVersion 26.1.0\nCopyright (C) 2026 Bezio Interactive',
          'info',
        );
      }
      break;
    }

    // Dynamic actions, e.g. `object_new_anim_<type>`, arrive here as the
    // default case rather than as fixed ones.
    default: {
      if (action.startsWith('object_new_anim_')) {
        const animType = action.replace('object_new_anim_', '') as TAnimationType;
        const dock = useDockStore.getState();
        if (!dock.isPanelOpen('animate')) dock.openPanel('animate');
        dock.activatePanel('animate');
        useEditorStore.getState().setAnimationPanelOpen(true);
        useEditorStore.getState().setStagedAnimType(animType);
        if (animType === 'direct' || animType === 'waypoints' || animType === 'bezier') {
          useEditorStore.getState().setMoveSubType(animType);
        } else if (animType === 'move') {
          useEditorStore.getState().setMoveSubType('direct');
        }
        break;
      }
      console.warn('[Menu] Unhandled menu event:', action);
      break;
    }
  }
}

export interface UseNativeMenuOptions {
  onOpenExport?: () => void | Promise<void>;
  onOpenSettings?: () => void | Promise<void>;
  onOpenAbout?: () => void;
}

/**
 * Handles incoming menu events and dispatches actions.
 */
export function useNativeMenu(options: UseNativeMenuOptions = {}) {
  const { onOpenExport, onOpenSettings, onOpenAbout } = options;
  const { appSettings, updateSetting } = useSettings();
  const { saveProjectAs, loadProject, saveProjectToPath, requestClose } = useFileSystem();

  useEffect(() => {
    const unlistenPromise = listen<string>('menu-event', (event) => {
      void handleNativeMenuAction(event.payload, {
        appSettings,
        updateSetting,
        saveProjectAs,
        loadProject,
        saveProjectToPath,
        requestClose,
        onOpenExport,
        onOpenSettings,
        onOpenAbout,
      });
    });

    return () => {
      unlistenPromise.then((unlisten) => unlisten?.());
    };
  }, [appSettings, updateSetting, saveProjectAs, loadProject, saveProjectToPath, requestClose, onOpenExport, onOpenSettings, onOpenAbout]);
}
