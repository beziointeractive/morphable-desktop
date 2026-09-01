/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { describe, it, expect, vi } from 'vitest';
import { isBlockedBrowserShortcut, installBrowserShortcutBlocker } from './blockBrowserShortcuts';

interface MockEventOptions {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
}

function mockKeyEvent(options: MockEventOptions): KeyboardEvent {
  const event = {
    key: options.key,
    code: options.code ?? `Key${options.key.toUpperCase()}`,
    ctrlKey: options.ctrlKey ?? false,
    metaKey: options.metaKey ?? false,
    shiftKey: options.shiftKey ?? false,
    defaultPrevented: false,
    propagationStopped: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    stopPropagation() {
      this.propagationStopped = true;
    },
  };
  return event as unknown as KeyboardEvent;
}

describe('isBlockedBrowserShortcut', () => {
  it('blocks Ctrl+P (print dialog)', () => {
    const event = mockKeyEvent({ key: 'p', ctrlKey: true });
    expect(isBlockedBrowserShortcut(event)).toBe(true);
  });

  it('blocks Cmd+P on macOS', () => {
    const event = mockKeyEvent({ key: 'p', metaKey: true });
    expect(isBlockedBrowserShortcut(event)).toBe(true);
  });

  it('does NOT block Ctrl+Shift+P (reserved for Project Settings)', () => {
    const event = mockKeyEvent({ key: 'P', ctrlKey: true, shiftKey: true });
    expect(isBlockedBrowserShortcut(event)).toBe(false);
  });

  it('blocks Ctrl+R (reload)', () => {
    const event = mockKeyEvent({ key: 'r', ctrlKey: true });
    expect(isBlockedBrowserShortcut(event)).toBe(true);
  });

  it('blocks Ctrl+Shift+R (hard reload)', () => {
    const event = mockKeyEvent({ key: 'R', ctrlKey: true, shiftKey: true });
    expect(isBlockedBrowserShortcut(event)).toBe(true);
  });

  it('does NOT block plain p or r without modifier keys', () => {
    expect(isBlockedBrowserShortcut(mockKeyEvent({ key: 'p' }))).toBe(false);
    expect(isBlockedBrowserShortcut(mockKeyEvent({ key: 'r' }))).toBe(false);
  });

  it('does NOT block other Ctrl shortcuts like Ctrl+S, Ctrl+Z, Ctrl+E', () => {
    expect(isBlockedBrowserShortcut(mockKeyEvent({ key: 's', ctrlKey: true }))).toBe(false);
    expect(isBlockedBrowserShortcut(mockKeyEvent({ key: 'z', ctrlKey: true }))).toBe(false);
    expect(isBlockedBrowserShortcut(mockKeyEvent({ key: 'e', ctrlKey: true }))).toBe(false);
  });
});

describe('installBrowserShortcutBlocker', () => {
  it('installs a keydown listener that prevents default on blocked shortcuts', () => {
    const listeners: Record<string, ((e: KeyboardEvent) => void)[]> = {};
    const mockWindow = {
      addEventListener: vi.fn((type: string, listener: (e: KeyboardEvent) => void) => {
        listeners[type] = listeners[type] || [];
        listeners[type].push(listener);
      }),
      removeEventListener: vi.fn(),
    };
    vi.stubGlobal('window', mockWindow);

    const uninstall = installBrowserShortcutBlocker();
    expect(mockWindow.addEventListener).toHaveBeenCalledWith('keydown', expect.any(Function), { capture: true });

    const keydownListener = listeners['keydown'][0];

    const printEvent = mockKeyEvent({ key: 'p', ctrlKey: true });
    keydownListener(printEvent);
    expect(printEvent.defaultPrevented).toBe(true);

    const reloadEvent = mockKeyEvent({ key: 'r', ctrlKey: true });
    keydownListener(reloadEvent);
    expect(reloadEvent.defaultPrevented).toBe(true);

    const settingsEvent = mockKeyEvent({ key: 'P', ctrlKey: true, shiftKey: true });
    keydownListener(settingsEvent);
    expect(settingsEvent.defaultPrevented).toBe(false);

    uninstall();
    vi.unstubAllGlobals();
  });

  it('installs a contextmenu listener that blocks default browser context menu on non-editable elements', () => {
    const listeners: Record<string, ((e: Event) => void)[]> = {};
    const mockWindow = {
      addEventListener: vi.fn((type: string, listener: (e: Event) => void) => {
        listeners[type] = listeners[type] || [];
        listeners[type].push(listener);
      }),
      removeEventListener: vi.fn(),
    };
    vi.stubGlobal('window', mockWindow);

    const uninstall = installBrowserShortcutBlocker();
    expect(mockWindow.addEventListener).toHaveBeenCalledWith('contextmenu', expect.any(Function));

    const contextMenuListener = listeners['contextmenu'][0];

    let divPrevented = false;
    const divEvent = {
      target: { tagName: 'DIV', isContentEditable: false, closest: () => null } as unknown as HTMLElement,
      preventDefault: () => {
        divPrevented = true;
      },
    } as unknown as MouseEvent;
    contextMenuListener(divEvent);
    expect(divPrevented).toBe(true);

    let inputPrevented = false;
    const inputEvent = {
      target: { tagName: 'INPUT', isContentEditable: false, closest: () => null } as unknown as HTMLElement,
      preventDefault: () => {
        inputPrevented = true;
      },
    } as unknown as MouseEvent;
    contextMenuListener(inputEvent);
    expect(inputPrevented).toBe(false);

    uninstall();
    vi.unstubAllGlobals();
  });
});
