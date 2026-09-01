/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { Minus, Square, X } from 'lucide-react';
import LogoLight from '@/assets/morphable_icon_light.png';
import LogoDark from '@/assets/morphable_icon_dark.png';
import { useSettings } from '@/hooks/useSettings';
import { IS_APPLE_PLATFORM } from '@/lib/interaction/shortcuts';
const appWindow = getCurrentWebviewWindow()

export function LauncherMenuBar() {
  const { appSettings } = useSettings();

  return (
    <header
      className="relative z-50 flex h-8 w-full flex-none items-center justify-between border-b border-border/40 bg-background px-2 text-xs select-none"
    >
      <div
        className={`flex items-center space-x-2 ${IS_APPLE_PLATFORM ? 'pl-[78px]' : 'pl-1.5'}`}
        data-tauri-drag-region
      >
        <img
          src={appSettings.theme === 'dark' ? LogoDark : LogoLight}
          alt="Morphable"
          className="h-4 w-4 object-contain pointer-events-none"
          data-tauri-drag-region
        />
        <span
          className="font-medium text-xs text-foreground/80 tracking-tight pointer-events-none"
          data-tauri-drag-region
        >
          Morphable
        </span>
      </div>

      <div
        data-tauri-drag-region
        className="flex-1 h-full cursor-default"
      />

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
            onClick={() => { void appWindow.destroy().catch(() => appWindow.close()); }}
            className="inline-flex h-8 w-11 items-center justify-center text-muted-foreground transition-colors hover:bg-red-600 hover:text-white active:bg-red-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
    </header>
  );
}
