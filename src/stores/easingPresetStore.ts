/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { create } from 'zustand';
import type { EasingPoints } from '@/lib/core/constants';
import {
  deleteEasingPreset,
  loadEasingPresets,
  saveEasingPreset,
} from '@/lib/platform/tauri';
import { dropEasingCurveImages } from '@/lib/easing/easingCurveCache';
import {
  makeEasingDuplicateName,
  makeEasingPresetId,
  normalizeEasingPoints,
  parseEasingPreset,
  presetEasingCacheOwner,
  sanitizeEasingPresetName,
  type EasingPreset,
} from '@/lib/easing/easingPresets';

type EasingPresetStatus = 'idle' | 'loading' | 'ready' | 'error';

interface EasingPresetStore {
  presets: EasingPreset[];
  status: EasingPresetStatus;
  error: string | null;

  /** Reads the saved presets once per window; later calls are no-ops. */
  loadPresets: () => Promise<void>;
  createPreset: (name: string, points: EasingPoints) => Promise<EasingPreset | null>;
  updatePreset: (
    id: string,
    changes: { name?: string; points?: EasingPoints }
  ) => Promise<EasingPreset | null>;
  duplicatePreset: (id: string) => Promise<EasingPreset | null>;
  removePreset: (id: string) => Promise<void>;
}

const byName = (a: EasingPreset, b: EasingPreset): number => a.name.localeCompare(b.name);

const describeFailure = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Shown when a curve cannot be saved because the existing ones are unknown. */
const UNREADABLE_LIST_MESSAGE =
  'Your saved curves could not be read, so this one was not saved.';

/**
 * The user's saved easing curves.
 *
 * Kept in one store rather than per picker: an animation panel can show a
 * dozen easing controls at once, and each holding its own copy would mean a
 * dozen reads of the same folder and a list that goes stale in eleven of them
 * the moment the twelfth saves a curve.
 */
export const useEasingPresetStore = create<EasingPresetStore>((set, get) => ({
  presets: [],
  status: 'idle',
  error: null,

  async loadPresets() {
    // Everything but a failure is terminal. `ready` is why this store exists —
    // a panel can show a dozen easing controls and each remount would otherwise
    // re-read the folder — but `error` was terminal too, so one failed read
    // left the list empty for the life of the window, and every later call
    // returned here without trying again.
    if (get().status === 'loading' || get().status === 'ready') return;
    set({ status: 'loading', error: null });

    try {
      const raw = await loadEasingPresets();
      const parsed = JSON.parse(raw) as unknown[];
      const presets = parsed
        .map(parseEasingPreset)
        .filter((preset): preset is EasingPreset => preset !== null)
        .sort(byName);

      set({ presets, status: 'ready' });
    } catch (error) {
      console.error('Failed to load easing presets:', error);
      set({ status: 'error', error: describeFailure(error) });
    }
  },

  async createPreset(name: string, points: EasingPoints) {
    // The new preset's id is made unique against the list this store holds, so
    // creating while that list is unknown makes it unique among nothing — and
    // the host then writes it over whichever preset already answered to it.
    // One more attempt at the read; no create at all if that fails too.
    if (get().status !== 'ready') await get().loadPresets();
    if (get().status !== 'ready') {
      set({ error: UNREADABLE_LIST_MESSAGE });
      return null;
    }

    const { presets } = get();
    const timestamp = new Date().toISOString();
    const preset: EasingPreset = {
      id: makeEasingPresetId(name, presets.map((existing) => existing.id)),
      name: sanitizeEasingPresetName(name),
      points: normalizeEasingPoints(points),
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    return await persist(preset, set, () => [...get().presets, preset].sort(byName));
  },

  async updatePreset(id: string, changes: { name?: string; points?: EasingPoints }) {
    const existing = get().presets.find((preset) => preset.id === id);
    if (!existing) return null;

    const preset: EasingPreset = {
      ...existing,
      name: changes.name === undefined ? existing.name : sanitizeEasingPresetName(changes.name),
      points: changes.points === undefined ? existing.points : normalizeEasingPoints(changes.points),
      updatedAt: new Date().toISOString(),
    };

    return await persist(preset, set, () =>
      get()
        .presets.map((candidate) => (candidate.id === id ? preset : candidate))
        .sort(byName)
    );
  },

  async duplicatePreset(id: string) {
    const source = get().presets.find((preset) => preset.id === id);
    if (!source) return null;

    const names = get().presets.map((preset) => preset.name);
    return await get().createPreset(makeEasingDuplicateName(source.name, names), source.points);
  },

  async removePreset(id: string) {
    try {
      await deleteEasingPreset(id);
      set({ presets: get().presets.filter((preset) => preset.id !== id), error: null });
      await dropEasingCurveImages(presetEasingCacheOwner(id));
    } catch (error) {
      console.error('Failed to delete an easing preset:', error);
      set({ error: describeFailure(error) });
    }
  },
}));

/**
 * Write a preset to disk and only then admit it to the list, so a list the
 * user is choosing from never contains a curve that failed to save.
 */
async function persist(
  preset: EasingPreset,
  set: (partial: Partial<EasingPresetStore>) => void,
  nextPresets: () => EasingPreset[]
): Promise<EasingPreset | null> {
  try {
    await saveEasingPreset(preset.id, JSON.stringify(preset, null, 2));
    set({ presets: nextPresets(), error: null });
    return preset;
  } catch (error) {
    console.error('Failed to save an easing preset:', error);
    set({ error: describeFailure(error) });
    return null;
  }
}
