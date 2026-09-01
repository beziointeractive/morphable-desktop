/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { useTimelineStore } from '@/stores/timelineStore';
import { useEditorStore } from '@/stores/editorStore';
import { open } from '@tauri-apps/plugin-dialog';
import { readTextFile } from '@tauri-apps/plugin-fs';
import { convertFileSrc } from '@tauri-apps/api/core';
import { getSvgIntrinsicSize, isSvgSource } from '@/lib/svg/svgHelper';
import { sanitizeSvg } from '@/lib/svg/svgSanitizer';
import { AddObjectCommand } from '@/engine/commands/AddObjectCommand';
import { useHistoryStore } from '@/stores/historyStore';
import {
  Play,
  Pause,
  Square,
  Circle,
  Type,
  Image as ImageIcon,
  FileImage,
  Video as VideoIcon,
  Download,
  Settings,
  Plus,
  Edit3,
  Eye,
  Grid3x3,
  Volume2,
  Layers,
  Shapes,
  Undo2,
  Redo2,
  PenTool,
  ChevronDown,
  Check,
} from 'lucide-react';
import { useProjectStore } from '@/stores/projectStore';
import { showDialogWindow, grantAssetFiles } from '@/lib/platform/tauri';
import { getFileName } from '@/lib/core/utils';
import { showsAnimations } from '@/lib/core/editorMode';
import type { EditorMode } from '@/types/editor';

/**
 * The three viewport modes, in the order they read as a workflow: compose the
 * artwork, animate it, watch it back.
 */
const EDITOR_MODES: {
  mode: EditorMode;
  label: string;
  hint: string;
  icon: typeof Edit3;
}[] = [
  {
    mode: 'design',
    label: 'Design Mode',
    hint: 'Compose objects at their base state, animations are ignored entirely',
    icon: PenTool,
  },
  {
    mode: 'edit',
    label: 'Edit Mode',
    hint: 'Author and tune animations, with the scene shown at the playhead',
    icon: Edit3,
  },
  {
    mode: 'preview',
    label: 'Preview',
    hint: 'Watch the scene as the exported video will show it',
    icon: Eye,
  },
];

interface ToolbarProps {
  onOpenExport?: () => void;
  onClose?: () => void;
  onOpenSettings?: () => void;
}

export function Toolbar({ onOpenExport, onOpenSettings }: ToolbarProps) {
  const runtime = useRuntimeStore(s => s.runtime);
  const selectObject = useEditorStore(s => s.selectObject);
  const playing = useTimelineStore(s => s.playing);
  const play = useTimelineStore(s => s.play);
  const pause = useTimelineStore(s => s.pause);
  const { editorMode, setEditorMode } = useEditorStore();
  const { projectSettings, setProjectSettings } = useProjectStore();
  const { undo, redo, canUndo, canRedo } = useHistoryStore();
  const animationsShown = showsAnimations(editorMode);
  const activeMode = EDITOR_MODES.find(m => m.mode === editorMode) ?? EDITOR_MODES[1];

  const handleTogglePlaying = () => {
    if (!runtime || !animationsShown) return;
    if (playing) {
      pause();
      runtime.pauseAll(useTimelineStore.getState().currentTime);
    } else {
      play();
      runtime.resumeAll(useTimelineStore.getState().currentTime);
    }
  };

  const handleUndoAction = () => {
    undo();
  };

  const handleRedoAction = () => {
    redo();
  };

  /** Generate a random vivid hex color (equivalent to hsl(*, 70%, 60%)) */
  const randomHex = () => {
    const h = Math.random() * 360;
    const s = 0.7, l = 0.6;
    const chroma = s * Math.min(l, 1 - l);
    const toHexChannel = (channelOffset: number) => {
      const hueSector = (channelOffset + h / 30) % 12;
      const channelValue = l - chroma * Math.max(-1, Math.min(hueSector - 3, Math.min(9 - hueSector, 1)));
      return Math.round(255 * channelValue).toString(16).padStart(2, '0');
    };
    return `#${toHexChannel(0)}${toHexChannel(8)}${toHexChannel(4)}`;
  };

  const handleSpawnBox = () => {
    if (!runtime) return;
    const cmd = new AddObjectCommand('box', {
      x: Math.round(Math.random() * 400 + 100),
      y: Math.round(Math.random() * 400 + 100),
      size: 100,
      color: randomHex(),
    });
    useHistoryStore.getState().executeCommand(cmd);
    const id = cmd.getCreatedId();
    if (id) selectObject(id, false);
  };

  const handleSpawnCircle = () => {
    if (!runtime) return;
    const cmd = new AddObjectCommand('circle', {
      x: Math.round(Math.random() * 400 + 100),
      y: Math.round(Math.random() * 400 + 100),
      size: 100,
      color: randomHex(),
    });
    useHistoryStore.getState().executeCommand(cmd);
    const id = cmd.getCreatedId();
    if (id) selectObject(id, false);
  };

  const handleSpawnText = () => {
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
    if (id) selectObject(id, false);
  };

  const handleSpawnShape = () => {
    if (!runtime) return;
    const cmd = new AddObjectCommand('shape', {
      x: Math.round(Math.random() * 400 + 200),
      y: Math.round(Math.random() * 400 + 200),
      color: randomHex(),
    });
    useHistoryStore.getState().executeCommand(cmd);
    const id = cmd.getCreatedId();
    if (id) selectObject(id, false);
  };

  /**
   * Starts tracing a brand new shape object.
   *
   * Draw mode targets whatever `editingShapeId` or the selection points at, so
   * entering it with a shape already selected made the first click append a
   * point to that shape instead of creating one. This item sits under Add
   * Object, so it has to begin from nothing — extending an existing shape with
   * another sub-path is what ctrl+click inside the path editor is for.
   */
  const handleStartDrawShape = () => {
    if (!runtime) return;
    const editor = useEditorStore.getState();
    // A morph target being edited would otherwise suppress drawing entirely.
    if (editor.morphEditingAnimId) editor.stopMorphEditing();
    editor.setEditingShapeId(null);
    editor.clearSelection();
    editor.setActivePathIndex(0);
    editor.setActiveShapePointIndex(null);
    editor.setToolMode('draw-shape');
  };

  const handleSpawnImage = async () => {
    if (!runtime) return;

    try {
      const selected = await open({
        multiple: false,
        filters: [
          {
            name: 'Images',
            extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'],
          },
        ],
      });

      if (selected && typeof selected === 'string') {
        // The asset protocol only serves paths it has been explicitly granted;
        // a file picked here has never been through that, unlike a project's
        // own media (granted on load) — without this the object spawns with a
        // src the renderer refuses.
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
            if (id) selectObject(id, false);

            resolve();
          };
          img.onerror = () => {
            clearTimeout(timeout);
            // Use default dimensions if image fails to load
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
            if (id) selectObject(id, false);

            resolve();
          };
        });
      }
    } catch (error) {
      console.error('Error spawning image:', error);
    }
  };

  const handleSpawnSvg = async () => {
    if (!runtime) return;

    try {
      const selected = await open({
        multiple: false,
        filters: [
          {
            name: 'SVG',
            extensions: ['svg'],
          },
        ],
      });

      if (!selected || typeof selected !== 'string') return;

      // Grants both the fs read below and the `asset:` src stored on the
      // object; neither scope covers an arbitrary picked path otherwise.
      await grantAssetFiles([selected]);

      // The markup is embedded in the object so the project stays self-contained
      const rawSvgSource = await readTextFile(selected);

      if (!isSvgSource(rawSvgSource)) {
        await showDialogWindow('That file could not be parsed as an SVG.', 'error');
        return;
      }

      // Imported markup is untrusted. Strip scripts, event handlers, entity
      // declarations and remote references before the source is embedded in the
      // project, so a shared .mrp cannot carry executable content.
      const { markup: svgSource, removed } = sanitizeSvg(rawSvgSource);
      if (removed.length > 0) {
        console.warn('[SVG import] Removed unsafe constructs:', removed);
      }

      const { width, height } = getSvgIntrinsicSize(svgSource);

      // Icon-sized artwork would be invisible on a 1920x1080 stage and poster-sized
      // artwork would swamp it, so normalize anything outside a sane range.
      const largest = Math.max(width, height);
      const scale = (largest < 100 || largest > 600) ? 300 / largest : 1;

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
      if (id) selectObject(id, false);
    } catch (error) {
      console.error('Error spawning SVG:', error);
      await showDialogWindow('Could not load that SVG file.', 'error').catch((err: unknown) => console.error('Error showing dialog:', err));
    }
  };

  const handleSpawnAudio = async () => {
    if (!runtime) return;

    try {
      const selected = await open({
        multiple: false,
        filters: [
          {
            name: 'Audio',
            extensions: ['mp3', 'wav', 'ogg', 'm4a', 'aac'],
          },
        ],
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
            if (id) selectObject(id, false);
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
            if (id) selectObject(id, false);
            resolve();
          };
          audio.load();
        });
      }
    } catch (error) {
      console.error('Error spawning audio:', error);
    }
  };

  const handleSpawnVideo = async () => {
    if (!runtime) return;

    try {
      const selected = await open({
        multiple: false,
        filters: [
          {
            name: 'Videos',
            extensions: ['mp4', 'webm', 'mov', 'avi'],
          },
        ],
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
            if (id) selectObject(id, false);
            resolve();
          };
          video.onerror = () => {
            clearTimeout(timeout);
            // Use default dimensions if video fails to load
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
            if (id) selectObject(id, false);
            resolve();
          };
          video.load();
        });
      }
    } catch (error) {
      console.error('Error spawning video:', error);
    }
  };


  return (
    <div
      className="flex h-9 items-center gap-1.5 border-b border-border/60 bg-background px-3 select-none"
      onContextMenu={(e) => e.preventDefault()}
    >
      <Button
        variant="ghost"
        size="sm"
        className="h-7 w-7 p-0"
        onClick={handleTogglePlaying}
        disabled={!runtime || !animationsShown}
        title={animationsShown ? (playing ? 'Pause' : 'Play') : 'Playback is unavailable in Design Mode'}
      >
        {playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
      </Button>

      <Separator orientation="vertical" className="h-4.5" />

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs font-medium gap-1.5" disabled={!runtime}>
            <Plus className="size-3.5" />
            Add Object
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem onClick={handleSpawnShape}>
            <Shapes className="mr-2 size-3.5" />
            Shape
          </DropdownMenuItem>
          <DropdownMenuItem onClick={handleStartDrawShape}>
            <Edit3 className="mr-2 size-3.5" />
            Custom Shape
          </DropdownMenuItem>
          <DropdownMenuItem onClick={handleSpawnBox}>
            <Square className="mr-2 size-3.5" />
            Box
          </DropdownMenuItem>
          <DropdownMenuItem onClick={handleSpawnCircle}>
            <Circle className="mr-2 size-3.5" />
            Circle
          </DropdownMenuItem>
          <DropdownMenuItem onClick={handleSpawnText}>
            <Type className="mr-2 size-3.5" />
            Text
          </DropdownMenuItem>
          <DropdownMenuItem onClick={handleSpawnImage}>
            <ImageIcon className="mr-2 size-3.5" />
            Image
          </DropdownMenuItem>
          <DropdownMenuItem onClick={handleSpawnSvg}>
            <FileImage className="mr-2 size-3.5" />
            SVG
          </DropdownMenuItem>
          <DropdownMenuItem onClick={handleSpawnVideo}>
            <VideoIcon className="mr-2 size-3.5" />
            Video
          </DropdownMenuItem>
          <DropdownMenuItem onClick={handleSpawnAudio}>
            <Volume2 className="mr-2 size-3.5" />
            Audio
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>


      <Separator orientation="vertical" className="h-4.5" />

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant={editorMode === 'preview' ? 'ghost' : 'default'}
            size="sm"
            className="h-7 w-[152px] justify-between px-2.5 text-xs font-medium shrink-0"
            disabled={!runtime}
            title={activeMode.hint}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <activeMode.icon className="size-3.5 shrink-0" />
              <span className="whitespace-nowrap">{activeMode.label}</span>
            </div>
            <ChevronDown className="size-3.5 shrink-0 opacity-70 ml-1.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-[260px]">
          {EDITOR_MODES.map(({ mode, label, hint, icon: Icon }) => (
            <DropdownMenuItem
              key={mode}
              onClick={() => setEditorMode(mode)}
              className="items-start gap-2.5 py-2 cursor-pointer"
            >
              <Icon className="mt-0.5 size-4 shrink-0" />
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-xs">{label}</span>
                  {editorMode === mode && <Check className="size-3.5 text-primary shrink-0" />}
                </div>
                <p className="text-xs text-muted-foreground mt-0.5 leading-normal">{hint}</p>
              </div>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <Button
        variant={projectSettings.showGrid ? 'default' : 'ghost'}
        size="sm"
        className="h-7 w-7 p-0"
        onClick={() => setProjectSettings({ ...projectSettings, showGrid: !projectSettings.showGrid })}
        disabled={!runtime}
        title={projectSettings.showGrid ? 'Hide Grid' : 'Show Grid'}
      >
        <Grid3x3 className="size-3.5" />
      </Button>

      <Button
        variant={projectSettings.showGhostPreview ? 'default' : 'ghost'}
        size="sm"
        className="h-7 w-7 p-0"
        onClick={() => setProjectSettings({ ...projectSettings, showGhostPreview: !projectSettings.showGhostPreview })}
        disabled={!runtime}
        title={projectSettings.showGhostPreview ? 'Hide Animation Preview' : 'Show Animation Preview'}
      >
        <Layers className="size-3.5" />
      </Button>

      {/* Spacer */}
      <div className="flex-1" />

      <Separator orientation="vertical" className="h-4.5" />
      <Button variant="ghost" size="sm" className="h-7 w-7 p-0" title="Undo" onClick={handleUndoAction} disabled={!canUndo()}>
        <Undo2 className="size-3.5" />
      </Button>

      <Button variant="ghost" size="sm" className="h-7 w-7 p-0" title="Redo" onClick={handleRedoAction} disabled={!canRedo()}>
        <Redo2 className="size-3.5" />
      </Button>
      <Separator orientation="vertical" className="h-4.5" />


      {onOpenSettings && (
        <Button variant="ghost" size="sm" className="h-7 w-7 p-0" title="Settings" onClick={onOpenSettings}>
          <Settings className="size-3.5" />
        </Button>
      )}
      <Separator orientation="vertical" className="h-4.5" />

      {onOpenExport && (
        <Button
          variant="default"
          size="sm"
          className="h-7 px-2.5 text-xs font-medium gap-1.5"
          onClick={onOpenExport}
          disabled={!runtime}
          title="Export Animation"
        >
          <Download className="size-3.5" />
          Export
        </Button>
      )}
    </div>
  );
}