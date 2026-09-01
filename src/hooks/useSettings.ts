/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useState, useEffect } from 'react';
import { listen, emit } from '@tauri-apps/api/event';
import { loadAppSettings, saveAppSettings } from '@/lib/platform/tauri';
import { applyWindowTheme } from '@/lib/platform/windowTheme';
import type { AppSettings } from '@/types/project';
import { DEFAULT_SETTINGS } from '@/types/project';
import { WINDOW_EVENTS } from '@/lib/core/constants';

export function useSettings() {
  const [appSettings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [themeReady, setThemeReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    loadSettings();
  }, []);

  // Autosave used to live here. It does not any more: this hook is called by
  // eight components, two of them inside the editor window, so every caller
  // mounted its own interval against the same file. `useAutoSave` owns it, and
  // exactly one component calls that.

  /**
   * Settings live in one file that every window reads, so a change made in one
   * of them is stale everywhere else until it is heard about. Listening here
   * rather than in each page means a window is in step with the rest simply by
   * asking for its settings — including the ones created hidden and shown
   * later, which is where the theme used to arrive already out of date.
   */
  useEffect(() => {
    const unlistenPromise = listen(WINDOW_EVENTS.refreshAppSettings, () => {
      loadSettings();
    }).catch(err => {
      console.error(`Error listening for ${WINDOW_EVENTS.refreshAppSettings}:`, err);
      return null;
    });

    // Registration is asynchronous and this effect is mounted twice under
    // StrictMode, so the unlisten is awaited rather than captured — a cleanup
    // that runs while `listen` is still pending would tear down nothing and
    // leave a second live handler behind.
    return () => {
      unlistenPromise.then(unlisten => unlisten?.());
    };
  }, []);

  /**
   * The theme belongs to the document, not only to the page inside it.
   *
   * Every page puts the theme class on its own root `div`, which leaves `html`,
   * `body` and every portal that mounts on `body` resolving the light palette —
   * on the default dark theme, a near-white canvas behind a dark application.
   * It is invisible while the window is still and unmissable while it is being
   * resized, which is when the edge being dragged shows canvas before it shows
   * page. Here rather than in each page because this hook is the one thing that
   * already knows the theme in every window, including the ones that hear about
   * a change made in another.
   */
  useEffect(() => {
    let active = true;
    applyWindowTheme(appSettings.theme).finally(() => {
      if (active) setThemeReady(true);
    });
    return () => {
      active = false;
    };
  }, [appSettings.theme]);

  const loadSettings = async () => {
    try {
      setLoading(true);
      setError(null);
      const settingsJson = await loadAppSettings();
      // Nothing saved yet is the defaults, and they are declared once, here.
      const loadedSettings = settingsJson ? JSON.parse(settingsJson) : {};
      setSettings({ ...DEFAULT_SETTINGS, ...loadedSettings });
    } catch (err) {
      console.error('Error loading settings:', err);
      setError(err instanceof Error ? err.message : 'Failed to load settings');
      setSettings(DEFAULT_SETTINGS);
    } finally {
      setLoading(false);
    }
  };

  const updateSettings = async (newSettings: Partial<AppSettings>) => {
    try {
      const merged = { ...appSettings, ...newSettings };
      await saveAppSettings(JSON.stringify(merged, null, 2));
      setSettings(merged);
      void emit(WINDOW_EVENTS.refreshAppSettings);
      return true;
    } catch (err) {
      console.error('Error saving settings:', err);
      setError(err instanceof Error ? err.message : 'Failed to save settings');
      return false;
    }
  };

  const updateSetting = async <K extends keyof AppSettings>(
    key: K,
    value: AppSettings[K]
  ) => {
    return await updateSettings({ [key]: value });
  };

  const resetSettings = async () => {
    return await updateSettings(DEFAULT_SETTINGS);
  };

  return {
    appSettings,
    loading,
    themeReady,
    error,
    updateSettings,
    updateSetting,
    resetSettings,
    refreshSettings: loadSettings,
  };
}
