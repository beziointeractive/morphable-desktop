/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { matchesLetter } from '../interaction/keyBinding';

/**
 * Checks if a keyboard event corresponds to blocked browser shortcuts:
 * - Ctrl+P (browser print dialog), while allowing Ctrl+Shift+P (Project Settings)
 * - Ctrl+R / Ctrl+Shift+R (browser page reload)
 */
export function isBlockedBrowserShortcut(e: KeyboardEvent): boolean {
    const isMod = e.ctrlKey || e.metaKey;
    if (!isMod) return false;

    if (matchesLetter(e, 'p') && !e.shiftKey) {
        return true;
    }

    if (matchesLetter(e, 'r')) {
        return true;
    }

    return false;
}

/**
 * Checks whether a contextmenu event should be prevented (blocking the browser's default menu).
 * Returns true for non-editable elements, blocking default browser menus ("Refresh", "Inspect", etc.).
 * Allows native context menu on input and textarea elements for standard text editing.
 */
export function isBlockedBrowserContextMenu(e: MouseEvent): boolean {
    const target = e.target as HTMLElement | null;
    if (!target) return true;

    if (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable ||
        target.closest?.('input, textarea, [contenteditable="true"]')
    ) {
        return false;
    }

    return true;
}

/**
 * Installs a capture-phase keydown listener on the current window
 * to block Ctrl+P and Ctrl+R, and a contextmenu listener to block
 * the browser's default context menu on non-editable elements.
 */
export function installBrowserShortcutBlocker(): () => void {
    if (typeof window === 'undefined') return () => {};

    const onKeyDown = (e: KeyboardEvent) => {
        if (isBlockedBrowserShortcut(e)) {
            e.preventDefault();
            e.stopPropagation();
        }
    };

    const onContextMenu = (e: MouseEvent) => {
        if (isBlockedBrowserContextMenu(e)) {
            e.preventDefault();
        }
    };

    window.addEventListener('keydown', onKeyDown, { capture: true });
    window.addEventListener('contextmenu', onContextMenu);

    return () => {
        window.removeEventListener('keydown', onKeyDown, { capture: true });
        window.removeEventListener('contextmenu', onContextMenu);
    };
}
