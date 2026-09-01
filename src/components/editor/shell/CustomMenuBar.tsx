/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useState, useEffect, useRef, useCallback } from 'react';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import {
  Minus,
  Square,
  X,
  ChevronRight,
  Check,
} from 'lucide-react';
import { useProjectStore } from '@/stores/projectStore';
import { useEditorStore } from '@/stores/editorStore';
import { useHistoryStore } from '@/stores/historyStore';
import { useDockStore } from '@/stores/dockStore';
import { useSettings } from '@/hooks/useSettings';
import { useFileSystem } from '@/hooks/useFileSystem';
import { handleNativeMenuAction } from '@/hooks/useNativeMenu';
import { getProjectName } from '@/lib/core/utils';
import { AboutDialog } from '@/components/editor/shell/AboutDialog';
import LogoLight from '@/assets/morphable_icon_light.png';
import LogoDark from '@/assets/morphable_icon_dark.png';
import { IS_APPLE_PLATFORM, shortcutLabel } from '@/lib/interaction/shortcuts';
import { ScrollArea } from '@/components/ui/scroll-area';
const appWindow = getCurrentWebviewWindow()

export interface CustomMenuBarProps {
  onOpenExport?: () => void | Promise<void>;
  onOpenSettings?: () => void | Promise<void>;
}

type MenuType = 'file' | 'edit' | 'objects' | 'view' | 'help' | null;
type SubmenuType = 'new_object' | 'new_animation' | 'panels' | 'arrange' | 'snapping' | null;

/** Human-readable names for animation types shown in the New Animation submenu. */
const ANIM_TYPE_MENU_ITEMS: { type: string; label: string }[] = [
  { type: 'move', label: 'Move' },
  { type: 'direct', label: 'Direct' },
  { type: 'waypoints', label: 'Waypoints' },
  { type: 'bezier', label: 'Bezier' },
  { type: 'scale', label: 'Scale' },
  { type: 'rotate', label: 'Rotate' },
  { type: 'opacity', label: 'Opacity' },
  { type: 'color', label: 'Color' },
  { type: 'shadow', label: 'Shadow' },
  { type: 'visibility', label: 'Hide / Show' },
  { type: 'resize', label: 'Resize' },
  { type: 'cornerRadius', label: 'Corner Radius' },
  { type: 'stroke', label: 'Stroke' },
  { type: 'skew', label: 'Skew' },
  { type: 'rotate3d', label: '3D Rotate' },
  { type: 'text', label: 'Text' },
  { type: 'videoFreeze', label: 'Video Freeze' },
  { type: 'volume', label: 'Volume' },
  { type: 'morph', label: 'Morph' },
  { type: 'blur', label: 'Blur' },
  { type: 'backgroundBlur', label: 'Background Blur' },
];

export function CustomMenuBar({ onOpenExport, onOpenSettings }: CustomMenuBarProps) {
  const [activeMenu, setActiveMenu] = useState<MenuType>(null);
  const [activeSubmenu, setActiveSubmenu] = useState<SubmenuType>(null);
  const [aboutOpen, setAboutOpen] = useState(false);
  const menuBarRef = useRef<HTMLDivElement>(null);

  const { appSettings, updateSetting } = useSettings();
  const { saveProjectAs, loadProject, saveProjectToPath, requestClose } = useFileSystem();
  const currentProjectPath = useProjectStore((s) => s.currentProjectPath);
  const isDirty = useProjectStore((s) => s.isDirty);
  const projectSettings = useProjectStore((s) => s.projectSettings);
  const selectedIds = useEditorStore((s) => s.selectedIds);
  const { canUndo, canRedo } = useHistoryStore();
  const dockStore = useDockStore();

  const projectName = currentProjectPath ? getProjectName(currentProjectPath) : 'Untitled Project';
  const windowTitle = `Morphable - ${projectName}${isDirty ? ' •' : ''}`;
  const hasSelection = selectedIds.length > 0;
  const canGroup = selectedIds.length >= 2;

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (menuBarRef.current && !menuBarRef.current.contains(e.target as Node)) {
        setActiveMenu(null);
        setActiveSubmenu(null);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveMenu(null);
        setActiveSubmenu(null);
      }
    };

    window.addEventListener('mousedown', handleOutsideClick);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handleOutsideClick);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const runAction = useCallback(
    async (actionId: string) => {
      setActiveMenu(null);
      setActiveSubmenu(null);
      await handleNativeMenuAction(actionId, {
        appSettings,
        updateSetting,
        saveProjectAs,
        loadProject,
        saveProjectToPath,
        requestClose,
        onOpenExport,
        onOpenSettings,
        onOpenAbout: () => setAboutOpen(true),
      });
    },
    [appSettings, updateSetting, saveProjectAs, loadProject, saveProjectToPath, requestClose, onOpenExport, onOpenSettings]
  );

  const handleMenuClick = (menu: MenuType) => {
    if (activeMenu === menu) {
      setActiveMenu(null);
      setActiveSubmenu(null);
    } else {
      setActiveMenu(menu);
      setActiveSubmenu(null);
    }
  };

  const handleMenuHover = (menu: MenuType) => {
    if (activeMenu !== null && activeMenu !== menu) {
      setActiveMenu(menu);
      setActiveSubmenu(null);
    }
  };

  const getMenuButtonClass = (menu: MenuType) => {
    const isActive = activeMenu === menu;
    return `h-6 px-2.5 flex items-center justify-center text-xs leading-none rounded cursor-default select-none transition-none ${
      isActive
        ? 'bg-accent text-accent-foreground'
        : 'text-foreground/80 hover:bg-accent/70 hover:text-foreground'
    }`;
  };

  return (
    <>
      <header
        ref={menuBarRef}
        className="relative z-50 flex h-8 w-full flex-none items-center justify-between border-b border-border/40 bg-background px-2 text-xs select-none"
      >
        <div className={`flex items-center space-x-1 ${IS_APPLE_PLATFORM ? 'pl-[78px]' : ''}`}>
          <button
            type="button"
            onClick={() => {
              setActiveMenu(null);
              setActiveSubmenu(null);
              setAboutOpen(true);
            }}
            title="About Morphable"
            className="flex h-5 w-5 items-center justify-center mr-1.5 opacity-90 hover:opacity-100 cursor-pointer focus:outline-none transition-opacity"
          >
            <img
              src={appSettings.theme === 'dark' ? LogoDark : LogoLight}
              alt="Morphable"
              className="h-4 w-4 object-contain"
            />
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => handleMenuClick('file')}
              onMouseEnter={() => handleMenuHover('file')}
              className={getMenuButtonClass('file')}
            >
              File
            </button>

            {activeMenu === 'file' && (
              <div
                className="absolute left-0 top-full mt-1 w-max min-w-[210px] rounded-md border border-border bg-popover py-1 text-popover-foreground shadow-xl animate-in fade-in-50 duration-75 z-50 before:absolute before:-top-2 before:left-0 before:right-0 before:h-2 before:content-['']"
                onMouseLeave={() => setActiveSubmenu(null)}
              >
                <MenuItem label="New Project" shortcut="Ctrl+N" onClick={() => runAction('file_new')} />
                <MenuItem label="Open Project..." shortcut="Ctrl+O" onClick={() => runAction('file_open')} />
                <MenuSeparator />
                <MenuItem label="Save Project" shortcut="Ctrl+S" onClick={() => runAction('file_save')} />
                <MenuItem label="Save Project As..." shortcut="Ctrl+Shift+S" onClick={() => runAction('file_save_as')} />
                <MenuSeparator />
                <MenuItem label="Export Project..." shortcut="Ctrl+E" onClick={() => runAction('file_export')} />
                <MenuItem label="Project Settings..." shortcut="Ctrl+Shift+P" onClick={() => runAction('file_settings')} />
                <MenuSeparator />
                <MenuItem label="Exit" shortcut={IS_APPLE_PLATFORM ? 'Cmd+Q' : 'Alt+F4'} onClick={() => runAction('file_exit')} />
              </div>
            )}
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => handleMenuClick('edit')}
              onMouseEnter={() => handleMenuHover('edit')}
              className={getMenuButtonClass('edit')}
            >
              Edit
            </button>

            {activeMenu === 'edit' && (
              <div
                className="absolute left-0 top-full mt-1 w-max min-w-[220px] rounded-md border border-border bg-popover py-1 text-popover-foreground shadow-xl animate-in fade-in-50 duration-75 z-50 before:absolute before:-top-2 before:left-0 before:right-0 before:h-2 before:content-['']"
                onMouseLeave={() => setActiveSubmenu(null)}
              >
                <MenuItem label="Undo" shortcut="Ctrl+Z" disabled={!canUndo()} onMouseEnter={() => setActiveSubmenu(null)} onClick={() => runAction('edit_undo')} />
                <MenuItem label="Redo" shortcut="Ctrl+Y" disabled={!canRedo()} onMouseEnter={() => setActiveSubmenu(null)} onClick={() => runAction('edit_redo')} />
                <MenuSeparator />
                <MenuItem label="Cut" shortcut="Ctrl+X" disabled={!hasSelection} onMouseEnter={() => setActiveSubmenu(null)} onClick={() => runAction('edit_cut')} />
                <MenuItem label="Copy" shortcut="Ctrl+C" disabled={!hasSelection} onMouseEnter={() => setActiveSubmenu(null)} onClick={() => runAction('edit_copy')} />
                <MenuItem label="Paste" shortcut="Ctrl+V" onMouseEnter={() => setActiveSubmenu(null)} onClick={() => runAction('edit_paste')} />
                <MenuItem label="Duplicate" shortcut="Ctrl+D" disabled={!hasSelection} onMouseEnter={() => setActiveSubmenu(null)} onClick={() => runAction('edit_duplicate')} />
                <MenuItem label="Delete" shortcut="Del" disabled={!hasSelection} onMouseEnter={() => setActiveSubmenu(null)} onClick={() => runAction('edit_delete')} />
                <MenuSeparator />
                <MenuItem label="Select All" shortcut="Ctrl+A" onMouseEnter={() => setActiveSubmenu(null)} onClick={() => runAction('edit_select_all')} />
                <MenuItem label="Deselect All" shortcut="Esc" onMouseEnter={() => setActiveSubmenu(null)} onClick={() => runAction('edit_deselect')} />
                <MenuSeparator />
                <MenuItem label="Rename" shortcut="F2" disabled={!hasSelection} onMouseEnter={() => setActiveSubmenu(null)} onClick={() => runAction('edit_rename')} />

                <MenuSeparator />
                <div
                  className="relative"
                  onMouseEnter={() => setActiveSubmenu('arrange')}
                  onMouseLeave={() => setActiveSubmenu(null)}
                >
                  <div
                    className={`flex items-center justify-between px-3 py-1.5 cursor-pointer rounded-sm transition-none hover:bg-accent hover:text-accent-foreground ${
                      activeSubmenu === 'arrange' ? 'bg-accent text-accent-foreground' : ''
                    }`}
                  >
                    <span className="whitespace-nowrap">Arrange</span>
                    <ChevronRight className="h-3.5 w-3.5 opacity-60 ml-6 shrink-0" />
                  </div>

                  {activeSubmenu === 'arrange' && (
                    <div className="absolute left-full top-0 -ml-1 w-max min-w-[220px] rounded-md border border-border bg-popover py-1 text-popover-foreground shadow-xl animate-in fade-in-50 duration-75 z-50 before:absolute before:top-0 before:-left-2 before:w-2 before:bottom-0 before:content-['']">
                      <MenuItem label="Bring to Front" shortcut={shortcutLabel(']', { shift: true })} disabled={!hasSelection} onClick={() => runAction('edit_arrange_front')} />
                      <MenuItem label="Bring Forward" shortcut={shortcutLabel(']')} disabled={!hasSelection} onClick={() => runAction('edit_arrange_forward')} />
                      <MenuItem label="Send Backward" shortcut={shortcutLabel('[')} disabled={!hasSelection} onClick={() => runAction('edit_arrange_backward')} />
                      <MenuItem label="Send to Back" shortcut={shortcutLabel('[', { shift: true })} disabled={!hasSelection} onClick={() => runAction('edit_arrange_back')} />
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => handleMenuClick('objects')}
              onMouseEnter={() => handleMenuHover('objects')}
              className={getMenuButtonClass('objects')}
            >
              Objects
            </button>

            {activeMenu === 'objects' && (
              <div
                className="absolute left-0 top-full mt-1 w-max min-w-[240px] rounded-md border border-border bg-popover py-1 text-popover-foreground shadow-xl animate-in fade-in-50 duration-75 z-50 before:absolute before:-top-2 before:left-0 before:right-0 before:h-2 before:content-['']"
                onMouseLeave={() => setActiveSubmenu(null)}
              >
                <div
                  className="relative"
                  onMouseEnter={() => setActiveSubmenu('new_object')}
                  onMouseLeave={() => setActiveSubmenu(null)}
                >
                  <div
                    className={`flex items-center justify-between px-3 py-1.5 cursor-pointer rounded-sm transition-none hover:bg-accent hover:text-accent-foreground ${
                      activeSubmenu === 'new_object' ? 'bg-accent text-accent-foreground' : ''
                    }`}
                  >
                    <span className="whitespace-nowrap">New Object</span>
                    <ChevronRight className="h-3.5 w-3.5 opacity-60 ml-6 shrink-0" />
                  </div>

                  {activeSubmenu === 'new_object' && (
                    <div className="absolute left-full top-0 -ml-1 w-max min-w-[180px] rounded-md border border-border bg-popover py-1 text-popover-foreground shadow-xl animate-in fade-in-50 duration-75 z-50 before:absolute before:top-0 before:-left-2 before:w-2 before:bottom-0 before:content-['']">
                      <MenuItem label="Box" onClick={() => runAction('object_box')} />
                      <MenuItem label="Circle" onClick={() => runAction('object_circle')} />
                      <MenuItem label="Text" onClick={() => runAction('object_text')} />
                      <MenuItem label="Shape" onClick={() => runAction('object_shape')} />
                      <MenuSeparator />
                      <MenuItem label="Image..." onClick={() => runAction('object_image')} />
                      <MenuItem label="SVG..." onClick={() => runAction('object_svg')} />
                      <MenuItem label="Video..." onClick={() => runAction('object_video')} />
                      <MenuItem label="Audio..." onClick={() => runAction('object_audio')} />
                    </div>
                  )}
                </div>

                <div
                  className="relative"
                  onMouseEnter={() => setActiveSubmenu('new_animation')}
                  onMouseLeave={() => setActiveSubmenu(null)}
                >
                  <div
                    className={`flex items-center justify-between px-3 py-1.5 cursor-pointer rounded-sm transition-none hover:bg-accent hover:text-accent-foreground ${
                      activeSubmenu === 'new_animation' ? 'bg-accent text-accent-foreground' : ''
                    }`}
                  >
                    <span className="whitespace-nowrap">New Animation</span>
                    <ChevronRight className="h-3.5 w-3.5 opacity-60 ml-6 shrink-0" />
                  </div>

                  {activeSubmenu === 'new_animation' && (
                    <div className="absolute left-full top-0 -ml-1 w-max min-w-[180px] rounded-md border border-border bg-popover text-popover-foreground shadow-xl animate-in fade-in-50 duration-75 z-50 overflow-hidden before:absolute before:top-0 before:-left-2 before:w-2 before:bottom-0 before:content-['']">
                      <ScrollArea className="h-[min(380px,80vh)] w-full">
                        <div className="py-1">
                          {ANIM_TYPE_MENU_ITEMS.map(({ type, label }) => (
                            <MenuItem key={type} label={label} onClick={() => runAction(`object_new_anim_${type}`)} />
                          ))}
                        </div>
                      </ScrollArea>
                    </div>
                  )}
                </div>

                <MenuSeparator />
                <MenuItem label="Group" shortcut="Ctrl+G" disabled={!canGroup} onMouseEnter={() => setActiveSubmenu(null)} onClick={() => runAction('object_group')} />
                <MenuItem label="Ungroup" shortcut="Ctrl+Shift+G" disabled={!hasSelection} onMouseEnter={() => setActiveSubmenu(null)} onClick={() => runAction('object_ungroup')} />
                <MenuSeparator />
                <MenuItem label="Show/Hide Selection" shortcut="Ctrl+Shift+H" disabled={!hasSelection} onMouseEnter={() => setActiveSubmenu(null)} onClick={() => runAction('object_toggle_visibility')} />
                <MenuItem label="Lock/Unlock Selection" shortcut="Ctrl+Shift+L" disabled={!hasSelection} onMouseEnter={() => setActiveSubmenu(null)} onClick={() => runAction('object_toggle_lock')} />
                <MenuItem label="Mask/Unmask" shortcut="Ctrl+M" disabled={!hasSelection} onMouseEnter={() => setActiveSubmenu(null)} onClick={() => runAction('object_toggle_mask')} />
                <MenuSeparator />
                <MenuItem label="Add/Remove Fill" shortcut="Alt+/" disabled={!hasSelection} onMouseEnter={() => setActiveSubmenu(null)} onClick={() => runAction('object_toggle_fill')} />
                <MenuItem label="Add/Remove Stroke" shortcut="Shift+/" disabled={!hasSelection} onMouseEnter={() => setActiveSubmenu(null)} onClick={() => runAction('object_toggle_stroke')} />
                <MenuItem label="Add/Remove Shadow" shortcut="Alt+Shift+/" disabled={!hasSelection} onMouseEnter={() => setActiveSubmenu(null)} onClick={() => runAction('object_toggle_shadow')} />
              </div>
            )}
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => handleMenuClick('view')}
              onMouseEnter={() => handleMenuHover('view')}
              className={getMenuButtonClass('view')}
            >
              View
            </button>

            {activeMenu === 'view' && (
              <div
                className="absolute left-0 top-full mt-1 w-max min-w-[220px] rounded-md border border-border bg-popover py-1 text-popover-foreground shadow-xl animate-in fade-in-50 duration-75 z-50 before:absolute before:-top-2 before:left-0 before:right-0 before:h-2 before:content-['']"
                onMouseLeave={() => setActiveSubmenu(null)}
              >
                <MenuItem label="Toggle Theme" onMouseEnter={() => setActiveSubmenu(null)} onClick={() => runAction('view_theme')} />

                <div
                  className="relative"
                  onMouseEnter={() => setActiveSubmenu('panels')}
                  onMouseLeave={() => setActiveSubmenu(null)}
                >
                  <div
                    className={`flex items-center justify-between px-3 py-1.5 cursor-pointer rounded-sm transition-none hover:bg-accent hover:text-accent-foreground ${
                      activeSubmenu === 'panels' ? 'bg-accent text-accent-foreground' : ''
                    }`}
                  >
                    <span className="whitespace-nowrap">Panels</span>
                    <ChevronRight className="h-3.5 w-3.5 opacity-60 ml-6 shrink-0" />
                  </div>

                  {activeSubmenu === 'panels' && (
                    <div className="absolute left-full top-0 -ml-1 w-max min-w-[200px] rounded-md border border-border bg-popover py-1 text-popover-foreground shadow-xl animate-in fade-in-50 duration-75 z-50 before:absolute before:top-0 before:-left-2 before:w-2 before:bottom-0 before:content-['']">
                      <MenuItem label="Toggle All Panels" shortcut="Tab" onClick={() => runAction('view_toggle_panels')} />
                      <MenuSeparator />
                      <MenuItem
                        label="Scene"
                        checked={dockStore.isPanelOpen('scene')}
                        onClick={() => runAction('panel_scene')}
                      />
                      <MenuItem
                        label="Properties"
                        checked={dockStore.isPanelOpen('properties')}
                        onClick={() => runAction('panel_properties')}
                      />
                      <MenuItem
                        label="Animate"
                        checked={dockStore.isPanelOpen('animate')}
                        onClick={() => runAction('panel_animate')}
                      />
                      <MenuItem
                        label="Timeline"
                        checked={dockStore.isPanelOpen('timeline')}
                        onClick={() => runAction('panel_timeline')}
                      />
                      <MenuSeparator />
                      <MenuItem label="Reset Layout" onClick={() => runAction('panel_reset')} />
                    </div>
                  )}
                </div>

                <MenuSeparator />
                <MenuItem
                  label="Toggle Grid"
                  checked={projectSettings.showGrid}
                  onMouseEnter={() => setActiveSubmenu(null)}
                  onClick={() => runAction('view_toggle_grid')}
                />
                <MenuItem
                  label="Toggle Ghost Preview"
                  checked={projectSettings.showGhostPreview}
                  onMouseEnter={() => setActiveSubmenu(null)}
                  onClick={() => runAction('view_ghost_preview')}
                />
                <MenuItem
                  label="Clip to Canvas"
                  checked={!!projectSettings.clipToCanvas}
                  onMouseEnter={() => setActiveSubmenu(null)}
                  onClick={() => runAction('view_clip_to_canvas')}
                />

                <div
                  className="relative"
                  onMouseEnter={() => setActiveSubmenu('snapping')}
                  onMouseLeave={() => setActiveSubmenu(null)}
                >
                  <div
                    className={`flex items-center justify-between px-3 py-1.5 cursor-pointer rounded-sm transition-none hover:bg-accent hover:text-accent-foreground ${
                      activeSubmenu === 'snapping' ? 'bg-accent text-accent-foreground' : ''
                    }`}
                  >
                    <span className="whitespace-nowrap">Snapping</span>
                    <ChevronRight className="h-3.5 w-3.5 opacity-60 ml-6 shrink-0" />
                  </div>

                  {activeSubmenu === 'snapping' && (
                    <div className="absolute left-full top-0 -ml-1 w-max min-w-[190px] rounded-md border border-border bg-popover py-1 text-popover-foreground shadow-xl animate-in fade-in-50 duration-75 z-50 before:absolute before:top-0 before:-left-2 before:w-2 before:bottom-0 before:content-['']">
                      <MenuItem
                        label="Snap to Grid"
                        checked={projectSettings.gridSnap}
                        onClick={() => runAction('view_snap_grid')}
                      />
                      <MenuItem
                        label="Snap Guides"
                        checked={projectSettings.showSnapGuides !== false}
                        onClick={() => runAction('view_snap_guides')}
                      />
                    </div>
                  )}
                </div>

                <MenuSeparator />
                <MenuItem label="Fullscreen" shortcut="F11" onMouseEnter={() => setActiveSubmenu(null)} onClick={() => runAction('view_fullscreen')} />
                <MenuItem label="Reset View" shortcut="Ctrl+0" onMouseEnter={() => setActiveSubmenu(null)} onClick={() => runAction('view_reset')} />
              </div>
            )}
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => handleMenuClick('help')}
              onMouseEnter={() => handleMenuHover('help')}
              className={getMenuButtonClass('help')}
            >
              Help
            </button>

            {activeMenu === 'help' && (
              <div
                className="absolute left-0 top-full mt-1 w-max min-w-[190px] rounded-md border border-border bg-popover py-1 text-popover-foreground shadow-xl animate-in fade-in-50 duration-75 z-50 before:absolute before:-top-2 before:left-0 before:right-0 before:h-2 before:content-['']"
                onMouseLeave={() => setActiveSubmenu(null)}
              >
                <MenuItem label="Documentation" onMouseEnter={() => setActiveSubmenu(null)} onClick={() => runAction('help_docs')} />
                <MenuItem
                  label="About Morphable"
                  onMouseEnter={() => setActiveSubmenu(null)}
                  onClick={() => {
                    setActiveMenu(null);
                    setActiveSubmenu(null);
                    setAboutOpen(true);
                  }}
                />
              </div>
            )}
          </div>
        </div>

        <div
          data-tauri-drag-region
          className="flex-1 h-full flex items-center justify-center text-xs text-muted-foreground/80 font-normal select-none truncate px-4 cursor-default"
        >
          <span data-tauri-drag-region className="truncate pointer-events-none tracking-tight">
            {windowTitle}
          </span>
        </div>

        {!IS_APPLE_PLATFORM && (
          <div className="flex items-center -mr-2 h-full">
            <button
              type="button"
              title="Minimize"
              aria-label="Minimize"
              onClick={() => appWindow.minimize()}
              className="inline-flex h-8 w-11 items-center justify-center text-muted-foreground transition-colors hover:bg-accent hover:text-foreground active:bg-accent/80"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title="Maximize / Restore"
              aria-label="Maximize"
              onClick={() => appWindow.toggleMaximize()}
              className="inline-flex h-8 w-11 items-center justify-center text-muted-foreground transition-colors hover:bg-accent hover:text-foreground active:bg-accent/80"
            >
              <Square className="h-3 w-3" />
            </button>
            <button
              type="button"
              title="Close"
              aria-label="Close"
              onClick={() => void requestClose()}
              className="inline-flex h-8 w-11 items-center justify-center text-muted-foreground transition-colors hover:bg-red-600 hover:text-white active:bg-red-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
      </header>

      {aboutOpen && <AboutDialog open={aboutOpen} onOpenChange={setAboutOpen} />}
    </>
  );
}

interface MenuItemProps {
  label: string;
  shortcut?: string;
  disabled?: boolean;
  checked?: boolean;
  onClick: () => void;
  onMouseEnter?: () => void;
}

function MenuItem({ label, shortcut, disabled = false, checked, onClick, onMouseEnter }: MenuItemProps) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      className={`flex w-full items-center justify-between px-3 py-1.5 text-left text-xs transition-none rounded-sm ${
        disabled
          ? 'cursor-not-allowed opacity-40'
          : 'cursor-pointer hover:bg-accent hover:text-accent-foreground'
      }`}
    >
      <span className="flex items-center space-x-2 shrink-0">
        {checked !== undefined && (
          <span className="w-3.5 flex items-center justify-center shrink-0">
            {checked && <Check className="h-3.5 w-3.5 text-primary" />}
          </span>
        )}
        <span className="whitespace-nowrap">{label}</span>
      </span>
      {shortcut && (
        <span className="ml-6 shrink-0 whitespace-nowrap text-[10px] text-muted-foreground font-mono">
          {shortcut}
        </span>
      )}
    </button>
  );
}

function MenuSeparator() {
  return <div className="my-1 h-px bg-border/60" />;
}
