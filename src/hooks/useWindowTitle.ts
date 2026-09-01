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
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { useProjectStore } from '@/stores/projectStore';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { getProjectName } from '@/lib/core/utils';
const appWindow = getCurrentWebviewWindow()

/** What an editor window with no project open is called. */
const UNTITLED = 'Untitled Project';

/**
 * Keeps the editor window's title showing the open project and whether it has
 * unsaved changes.
 *
 * Deriving the title here rather than setting it from each save, load and
 * failure path is what lets the unsaved marker be reliable: those paths know
 * about the project, but every edit anywhere in the editor changes whether the
 * marker belongs, and none of them are on that path.
 */
export function useWindowTitle(): void {
  const currentProjectPath = useProjectStore((s) => s.currentProjectPath);
  const isDirty = useProjectStore((s) => s.isDirty);
  const pendingProjectPath = useRuntimeStore((s) => s.pendingProjectPath);

  useEffect(() => {
    // A window opened for a specific project is titled with that project's name
    // before it exists here. Claiming it back as untitled for the moment the
    // load takes would read as the wrong file having opened.
    if (pendingProjectPath) return;

    const name = currentProjectPath ? getProjectName(currentProjectPath) : UNTITLED;
    const title = `Morphable - ${name}${isDirty ? ' *' : ''}`;

    appWindow.setTitle(title).catch((error) => {
      console.error('Failed to set window title:', error);
    });
  }, [currentProjectPath, isDirty, pendingProjectPath]);
}
