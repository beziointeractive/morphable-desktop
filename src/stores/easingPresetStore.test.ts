/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { EasingPoints } from '@/lib/core/constants';

/**
 * Stands in for the host's preset folder. Mocked at the module boundary, the
 * way `dockStore.test.ts` does, so the test never loads `@tauri-apps/api` —
 * which needs a webview to talk to.
 */
let stored: string[] = [];
let readFails = false;

vi.mock('@/lib/platform/tauri', () => ({
    loadEasingPresets: vi.fn(async () => {
        if (readFails) throw new Error('the preset folder could not be read');
        return JSON.stringify(stored.map(raw => JSON.parse(raw)));
    }),
    saveEasingPreset: vi.fn(async (_id: string, preset: string) => {
        stored.push(preset);
    }),
    deleteEasingPreset: vi.fn(async () => undefined),
}));

vi.mock('@/lib/easing/easingCurveCache', () => ({
    dropEasingCurveImages: vi.fn(async () => undefined),
}));

const { useEasingPresetStore } = await import('./easingPresetStore');

const POINTS: EasingPoints = [0.25, 0.1, 0.25, 1];

function reset() {
    stored = [];
    readFails = false;
    useEasingPresetStore.setState({ presets: [], status: 'idle', error: null });
}

describe('easingPresetStore — a read that failed', () => {
    beforeEach(reset);

    it('reads the folder on the first call', async () => {
        await useEasingPresetStore.getState().loadPresets();

        expect(useEasingPresetStore.getState().status).toBe('ready');
    });

    it('tries again after a failure', async () => {
        // The guard was `status !== 'idle'`, which made `error` as terminal as
        // `ready` — so one failed read left the list empty for the life of the
        // window, and the picker's every remount returned without retrying.
        readFails = true;
        await useEasingPresetStore.getState().loadPresets();
        expect(useEasingPresetStore.getState().status).toBe('error');

        readFails = false;
        await useEasingPresetStore.getState().loadPresets();

        expect(useEasingPresetStore.getState().status).toBe('ready');
    });

    it('does not re-read once it has a list', async () => {
        // Why the store exists: a panel can show a dozen easing controls, and
        // each remount re-reading the folder is what it is there to prevent.
        await useEasingPresetStore.getState().loadPresets();
        stored = [JSON.stringify({ id: 'late', name: 'Late', points: POINTS })];

        await useEasingPresetStore.getState().loadPresets();

        expect(useEasingPresetStore.getState().presets).toHaveLength(0);
    });
});

describe('easingPresetStore — creating while the list is unknown', () => {
    beforeEach(reset);

    it('refuses rather than deriving a name against nothing', async () => {
        // The id is made unique against the list this store holds. Unknown, it
        // is unique among nothing — and the host writes it over whichever
        // preset already answered to that name.
        readFails = true;

        const created = await useEasingPresetStore.getState().createPreset('Smooth', POINTS);

        expect(created).toBeNull();
        expect(useEasingPresetStore.getState().error).toBeTruthy();
        expect(stored).toHaveLength(0);
    });

    it('creates once a retry has read the list', async () => {
        readFails = true;
        await useEasingPresetStore.getState().loadPresets();
        readFails = false;

        const created = await useEasingPresetStore.getState().createPreset('Smooth', POINTS);

        expect(created).not.toBeNull();
        expect(stored).toHaveLength(1);
    });
});
