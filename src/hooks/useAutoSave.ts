/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useEffect, useRef } from 'react';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { useProjectStore } from '@/stores/projectStore';
import { useFileSystem } from './useFileSystem';
import { useSettings } from './useSettings';
import { WINDOW_LABELS } from '@/lib/core/constants';
const appWindow = getCurrentWebviewWindow()

/**
 * Writes the open project to its file on a timer.
 *
 * A hook of its own, called from exactly one place, because ownership is the
 * whole problem. It used to live inside `useSettings`, which is a plain hook
 * with its own state and is called by eight components — two of them in the
 * editor window — so two intervals ran against the same path. The guard was on
 * the window label, which cannot tell two callers in one window apart.
 */
export function useAutoSave(): void {
    const { appSettings } = useSettings();
    const { currentProjectPath } = useProjectStore();
    const { saveProjectToPath } = useFileSystem();

    /**
     * The writer, held apart from the interval that calls it.
     *
     * `useFileSystem` returns bare function literals, so their identity changes
     * on every render — and the editor re-renders on every property write,
     * because the stores it subscribes to hand out a new object per set. An
     * interval that depended on that identity was cleared and recreated on
     * every keystroke, so during any stretch of continuous editing it never
     * reached the configured delay. Which is precisely the stretch autosave
     * exists for.
     */
    const write = useRef(saveProjectToPath);
    useEffect(() => {
        write.current = saveProjectToPath;
    });

    useEffect(() => {
        if (appWindow.label !== WINDOW_LABELS.editor) return;
        if (!appSettings.autoSave || !currentProjectPath) return;

        const interval = setInterval(() => {
            void write.current(currentProjectPath);
        }, appSettings.autoSaveInterval);

        return () => clearInterval(interval);
    }, [appSettings.autoSave, appSettings.autoSaveInterval, currentProjectPath]);
}
