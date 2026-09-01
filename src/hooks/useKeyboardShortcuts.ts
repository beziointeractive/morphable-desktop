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
import { useRuntimeStore } from '@/stores/runtimeStore';
import { useHistoryStore } from '@/stores/historyStore';
import { useProjectStore } from '@/stores/projectStore';
import { useFileSystem } from './useFileSystem';
import { useTimelineStore } from '@/stores/timelineStore';
import { showDialogWindow } from '@/lib/platform/tauri';
import { useEditorStore } from '@/stores/editorStore';
import { isAuthoringMode, showsAnimations } from '@/lib/core/editorMode';
import { isTextEntryTarget } from '@/lib/interaction/editRouting';
import { handleTextFieldClipboard } from '@/lib/text/textFieldClipboard';
import { matchesBracket, matchesLetter } from '@/lib/interaction/keyBinding';
import { WINDOW_LABELS, WINDOW_SIZES } from '@/lib/core/constants';
import { isBlockedBrowserShortcut } from '@/lib/platform/blockBrowserShortcuts';
import { handleNativeMenuAction } from '@/hooks/useNativeMenu';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { toggleFullscreen, exitFullscreen } from '@/lib/platform/fullscreen';
const appWindow = getCurrentWebviewWindow()

/**
 * Each of the handlers below answers one question — did this chord belong to me
 * — and the router stops at the first that says yes.
 *
 * It used to test every chord in sequence with no early exit, so a single
 * keystroke could run two actions. That was not hypothetical: on a German
 * keyboard Ctrl+Z matched Undo by its letter and Redo by its physical key, both
 * ran, and Undo therefore did nothing at all. `matchesLetter` closes the
 * collision; stopping at the first match closes the shape of it, so the next
 * chord added below cannot reintroduce the same thing.
 *
 * It also puts every `preventDefault` before the first `await`. In one flat
 * handler the save branch awaited a dialog and then carried on into the chords
 * below, where `preventDefault` on an event the browser had long since finished
 * dispatching does nothing — a trap set for whoever added the next chord.
 */
type ChordResult = boolean | Promise<boolean>;

/** Play/pause on Space. */
function handleTransport(e: KeyboardEvent): boolean {
    if (e.key !== ' ') return false;

    // Claimed only when there is something to play, on the same principle as
    // Copy below. `stopImmediatePropagation` is app-wide, so claiming Space in
    // design mode — where no animation is evaluated, which is why the transport
    // buttons are disabled there — took the key from every control that has its
    // own use for it and gave nothing back.
    const runtime = useRuntimeStore.getState().runtime;
    if (!runtime) return false;
    if (!showsAnimations(useEditorStore.getState().editorMode)) return false;

    // Space on a focused button means "press it again", and the button most
    // likely to have focus at this moment is the one that started playback.
    if (e.target instanceof HTMLButtonElement || e.target instanceof HTMLAnchorElement) {
        e.target.blur();
    }
    e.preventDefault();
    e.stopImmediatePropagation();

    const { playing, play, pause, currentTime } = useTimelineStore.getState();
    if (playing) {
        pause();
        runtime.pauseAll(currentTime);
    } else {
        play();
        runtime.resumeAll(currentTime);
    }
    return true;
}

/** Undo on Ctrl+Z, redo on Ctrl+Y or Ctrl+Shift+Z. */
function handleHistory(e: KeyboardEvent, isMod: boolean): boolean {
    if (!isMod) return false;

    if (matchesLetter(e, 'y') || (e.shiftKey && matchesLetter(e, 'z'))) {
        e.preventDefault();
        useHistoryStore.getState().redo();
        return true;
    }

    if (matchesLetter(e, 'z') && !e.shiftKey) {
        e.preventDefault();
        useHistoryStore.getState().undo();
        return true;
    }
    return false;
}

interface SaveHandlers {
    readonly currentProjectPath: string | null;
    readonly saveProjectAs: () => Promise<{ error?: unknown }>;
    readonly saveProjectToPath: (path: string) => Promise<boolean>;
}

/**
 * Save on Ctrl+S, Save As on Ctrl+Shift+S.
 *
 * A project with no path behind it has nowhere to save to, so plain Ctrl+S
 * becomes Save As — and stays silent afterwards, because its own file dialog
 * already told the user where the file went.
 */
async function handleSave(e: KeyboardEvent, isMod: boolean, handlers: SaveHandlers): Promise<boolean> {
    if (!isMod || !matchesLetter(e, 's')) return false;
    e.preventDefault();

    if (e.shiftKey || !handlers.currentProjectPath) {
        // Writes a copy under a new name and continues editing it. The recents
        // list and the window title follow from the path this returns, so
        // neither is updated here.
        const saved = await handlers.saveProjectAs();
        if (e.shiftKey && !saved.error) await showDialogWindow('Project saved', 'info');
        return true;
    }

    const saved = await handlers.saveProjectToPath(handlers.currentProjectPath);
    if (saved) await showDialogWindow('Project saved', 'info');
    else await showDialogWindow('Failed to save project', 'error');
    return true;
}

/**
 * Export on Ctrl+E.
 */
export async function handleExport(
    e: KeyboardEvent,
    isMod: boolean,
    onOpenExport?: () => void | Promise<void>
): Promise<boolean> {
    if (!isMod || e.shiftKey || !matchesLetter(e, 'e')) return false;
    e.preventDefault();

    if (onOpenExport) {
        await onOpenExport();
        return true;
    }

    try {
        const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
        const open = await WebviewWindow.getByLabel(WINDOW_LABELS.export);
        if (open) {
            await open.show();
            await open.setFocus();
            return true;
        }

        const exportWindow = new WebviewWindow(WINDOW_LABELS.export, {
            url: 'export.html',
            title: 'Export Animation',
            width: WINDOW_SIZES.exportWidth,
            height: WINDOW_SIZES.exportHeight,
            resizable: false,
            center: true,
            alwaysOnTop: true,
            visible: false,
        });

        exportWindow.once('tauri://error', (err) => {
            console.error('[Shortcuts] Export window failed to create:', err);
        }).catch((err) => console.error('[Shortcuts] Failed to watch export window:', err));
    } catch (error) {
        console.error('[Shortcuts] Error opening export window:', error);
    }
    return true;
}

/**
 * Project Settings on Ctrl+Shift+P.
 */
export async function handleProjectSettings(
    e: KeyboardEvent,
    isMod: boolean,
    onOpenSettings?: () => void | Promise<void>
): Promise<boolean> {
    if (!isMod || !e.shiftKey || !matchesLetter(e, 'p')) return false;
    e.preventDefault();

    if (onOpenSettings) {
        await onOpenSettings();
        return true;
    }

    try {
        const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
        const settingsWindow = await WebviewWindow.getByLabel(WINDOW_LABELS.projectSettings);
        if (settingsWindow) {
            await settingsWindow.show();
            await settingsWindow.setFocus();
            return true;
        }

        const win = new WebviewWindow(WINDOW_LABELS.projectSettings, {
            url: 'projectsettings.html',
            title: 'Project Settings',
            width: WINDOW_SIZES.projectSettingsWidth,
            height: WINDOW_SIZES.projectSettingsHeight,
            resizable: false,
            center: true,
            visible: false,
        });

        win.once('tauri://error', (err) => {
            console.error('[Shortcuts] Settings window failed to create:', err);
        }).catch((err) => console.error('[Shortcuts] Failed to watch settings window:', err));
    } catch (error) {
        console.error('[Shortcuts] Error opening settings window:', error);
    }
    return true;
}

/**
 * Copy on Ctrl+C, claimed only when there is something to copy.
 *
 * The copy goes to the system clipboard, so swallowing the key with an empty
 * selection would block the webview's own copy of whatever text was highlighted
 * and put nothing there in its place.
 */
async function handleCopy(e: KeyboardEvent, isMod: boolean): Promise<boolean> {
    if (!isMod || !matchesLetter(e, 'c')) return false;

    const editor = useEditorStore.getState();
    const hasTarget = editor.resolveScope() === 'objects'
        ? editor.selectedIds.length > 0
        : useTimelineStore.getState().selectedItemId !== null;
    if (!hasTarget) return false;

    e.preventDefault();
    await editor.copyFocused();
    return true;
}

/**
 * Restack on Ctrl+] and Ctrl+[, a step at a time, with Shift to go all the way.
 *
 * The bracket keys are what every editor that stacks anything uses.
 */
function handleRestack(e: KeyboardEvent, isMod: boolean): boolean {
    if (!isMod) return false;
    const editor = useEditorStore.getState();

    if (matchesBracket(e, ']')) {
        e.preventDefault();
        editor.reorderSelected(e.shiftKey ? 'front' : 'forward');
        return true;
    }
    if (matchesBracket(e, '[')) {
        e.preventDefault();
        editor.reorderSelected(e.shiftKey ? 'back' : 'backward');
        return true;
    }
    return false;
}

/**
 * Delete on Del or Backspace — the key a Mac keyboard prints `delete` on, and
 * the one the canvas has always taken for removing a path point. Routed by
 * where the user is working, and asked about path points first: while a shape
 * is being edited the canvas is working on points rather than on the object
 * that holds them.
 */
function handleDelete(e: KeyboardEvent): boolean {
    if (e.key !== 'Delete' && e.key !== 'Del' && e.key !== 'Backspace') return false;
    e.preventDefault();
    useEditorStore.getState().deleteFocused();
    return true;
}

/** Paste, duplicate and group, all routed by where the user is working. */
async function handleEdits(e: KeyboardEvent, isMod: boolean): Promise<boolean> {
    if (!isMod) return false;

    if (matchesLetter(e, 'v')) {
        e.preventDefault();
        await useEditorStore.getState().pasteFocused();
        return true;
    }
    if (matchesLetter(e, 'd')) {
        e.preventDefault();
        useEditorStore.getState().duplicateFocused();
        return true;
    }
    if (matchesLetter(e, 'g')) {
        e.preventDefault();
        const { selectedIds } = useEditorStore.getState();
        const runtime = useRuntimeStore.getState();
        if (e.shiftKey) runtime.ungroupObjects(selectedIds);
        else runtime.groupObjects(selectedIds);
        return true;
    }
    return false;
}

/** The chords that change the document, so preview mode never reaches them. */
export async function handleAuthoring(e: KeyboardEvent, isMod: boolean): Promise<boolean> {
    if (await handleEdits(e, isMod)) return true;
    if (handleRestack(e, isMod) || handleDelete(e)) return true;

    // Rename on F2, on whatever the routing says is being worked on. The field
    // it opens is drawn wherever that thing is listed.
    if (e.key === 'F2') {
        e.preventDefault();
        useEditorStore.getState().renameFocused();
        return true;
    }

    // Object property toggles via menu actions.
    if (isMod && e.shiftKey && matchesLetter(e, 'h')) {
        e.preventDefault();
        await handleNativeMenuAction('object_toggle_visibility');
        return true;
    }
    if (isMod && e.shiftKey && matchesLetter(e, 'l')) {
        e.preventDefault();
        await handleNativeMenuAction('object_toggle_lock');
        return true;
    }
    if (isMod && !e.shiftKey && matchesLetter(e, 'm')) {
        e.preventDefault();
        await handleNativeMenuAction('object_toggle_mask');
        return true;
    }
    // Alt+/ — toggle fill, Shift+/ — toggle stroke, Alt+Shift+/ — toggle shadow.
    if (e.key === '/' || e.key === '?' || e.code === 'Slash') {
        if (e.altKey && e.shiftKey && !isMod) {
            e.preventDefault();
            await handleNativeMenuAction('object_toggle_shadow');
            return true;
        }
        if (e.altKey && !e.shiftKey && !isMod) {
            e.preventDefault();
            await handleNativeMenuAction('object_toggle_fill');
            return true;
        }
        if (e.shiftKey && !e.altKey && !isMod) {
            e.preventDefault();
            await handleNativeMenuAction('object_toggle_stroke');
            return true;
        }
    }

    return false;
}

/** Toggle fullscreen on F11 — global, not gated by authoring mode. */
export async function handleFullscreen(e: KeyboardEvent): Promise<boolean> {
    if (e.key !== 'F11') return false;
    e.preventDefault();
    await toggleFullscreen();
    return true;
}

/** When in fullscreen and Esc is pressed, exit fullscreen and restore window size. */
export async function handleEscape(e: KeyboardEvent): Promise<boolean> {
    if (e.key !== 'Escape') return false;
    const isFullscreen = await appWindow.isFullscreen();
    if (isFullscreen) {
        e.preventDefault();
        await exitFullscreen();
        return true;
    }
    return false;
}

/** Toggle all panels/tabs on Tab key — not gated by authoring mode. */
export async function handleTogglePanels(e: KeyboardEvent): Promise<boolean> {
    if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey) return false;
    e.preventDefault();
    await handleNativeMenuAction('view_toggle_panels');
    return true;
}

/** Exit editor on Alt+F4 (or Cmd+Q on macOS), routing through requestClose() to maintain save/dirty workflow. */
export async function handleExit(e: KeyboardEvent, requestClose?: () => Promise<boolean>): Promise<boolean> {
    const isAltF4 = e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'F4' || e.code === 'F4');
    const isCmdQ = e.metaKey && !e.ctrlKey && !e.altKey && matchesLetter(e, 'q');
    if (!isAltF4 && !isCmdQ) return false;

    e.preventDefault();
    e.stopPropagation?.();
    if (requestClose) {
        await requestClose();
    } else {
        await appWindow.close();
    }
    return true;
}

export interface KeyboardShortcutOptions {
    readonly onOpenExport?: () => void | Promise<void>;
    readonly onOpenSettings?: () => void | Promise<void>;
}

export function useKeyboardShortcuts(options: KeyboardShortcutOptions = {}) {
    const { onOpenExport, onOpenSettings } = options;
    const { currentProjectPath } = useProjectStore();
    const { saveProjectAs, saveProjectToPath, requestClose } = useFileSystem();

    useEffect(() => {
        const handleKeyDown = async (e: KeyboardEvent) => {
            // Async DOM listener — nothing upstream handles a rejection, so
            // catch everything here to avoid unhandled promise rejections.
            try {
                // Block unwanted browser defaults (Ctrl+P print, Ctrl+R reload)
                if (isBlockedBrowserShortcut(e)) {
                    e.preventDefault();
                    e.stopPropagation();
                    return;
                }

                const isMod = e.ctrlKey || e.metaKey;

                // Save, Export, Project Settings, and Exit are document/window-level actions
                // that should remain accessible even if focus is in a field.
                const isExitChord = (
                    (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'F4' || e.code === 'F4')) ||
                    (e.metaKey && !e.ctrlKey && !e.altKey && matchesLetter(e, 'q'))
                );
                const isGlobalAction = isExitChord || (isMod && (
                    matchesLetter(e, 's') ||
                    (!e.shiftKey && matchesLetter(e, 'e')) ||
                    (e.shiftKey && matchesLetter(e, 'p'))
                ));

                if (isTextEntryTarget(e.target) && !isGlobalAction) {
                    await handleTextFieldClipboard(e);
                    return;
                }

                const handlers: SaveHandlers = { currentProjectPath, saveProjectAs, saveProjectToPath };
                const claims: readonly (() => ChordResult)[] = [
                    () => handleExit(e, requestClose),
                    () => handleEscape(e),
                    () => handleTogglePanels(e),
                    () => handleTransport(e),
                    () => handleHistory(e, isMod),
                    () => handleSave(e, isMod, handlers),
                    () => handleCopy(e, isMod),
                    () => handleExport(e, isMod, onOpenExport),
                    () => handleProjectSettings(e, isMod, onOpenSettings),
                    () => handleFullscreen(e),
                ];
                for (const claim of claims) {
                    if (await claim()) return;
                }

                // Everything below this line changes the document, and preview
                // mode is for watching rather than editing — it keeps the
                // selection on purpose, which is exactly what made Delete
                // reachable there. Undo, redo, save and copy stay available;
                // they are not edits to what is being previewed.
                if (!isAuthoringMode(useEditorStore.getState().editorMode)) return;
                await handleAuthoring(e, isMod);
            } catch (error) {
                console.error('[Shortcuts] Keyboard shortcut failed:', error);
            }
        };

        // Listen in capture phase to intercept before component-level handlers
        window.addEventListener('keydown', handleKeyDown, { capture: true });
        return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
    }, [currentProjectPath, saveProjectAs, saveProjectToPath, onOpenExport, onOpenSettings]);
}
