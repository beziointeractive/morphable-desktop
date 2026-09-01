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

/**
 * Stands in for the Tauri host's config file. Mocked at the module boundary so
 * the test never loads `@tauri-apps/api`, which needs a webview to talk to.
 */
let storedLayout: string | null = null;

vi.mock('@/lib/platform/tauri', () => ({
  saveDockLayout: vi.fn(async (layout: string) => {
    storedLayout = layout;
  }),
  loadDockLayout: vi.fn(async () => storedLayout),
}));

const { useDockStore } = await import('./dockStore');
import { registerPanels, listPanelIds } from '@/components/dock/panelRegistry';
import { collectPanelIds, findGroupWithPanel, type DockNode } from '@/lib/dock/dockLayout';

/** A stand-in body; the store never renders one. */
const Body = () => null;

registerPanels([
  { id: 'viewport', title: 'Viewport', content: Body, closable: false },
  { id: 'scene', title: 'Scene', content: Body, defaultDock: { relativeTo: 'viewport', zone: 'left' } },
  { id: 'properties', title: 'Properties', content: Body, defaultDock: { relativeTo: 'viewport', zone: 'right' } },
  { id: 'animate', title: 'Animate', content: Body, defaultDock: { relativeTo: 'properties', zone: 'center' } },
]);

const dock = () => useDockStore.getState();

/** Waits out the store's save debounce so the mock file reflects the change. */
const settle = () => vi.advanceTimersByTimeAsync(500);
const layout = () => dock().layout as DockNode;
const openIds = () => collectPanelIds(layout());

beforeEach(async () => {
  vi.useFakeTimers();
  storedLayout = null;
  useDockStore.setState({ layout: null, drag: null, closedPanels: [], anchors: {} });
  await dock().hydrate();
});

describe('hydrate', () => {
  it('opens every registered panel on a first run', () => {
    expect(openIds().sort()).toEqual(listPanelIds().sort());
  });

  it('follows the registry placements', () => {
    // Animate asked to share Properties' group.
    expect(findGroupWithPanel(layout(), 'animate')?.panels).toContain('properties');
  });

  it('restores a stored layout instead of rebuilding the default', async () => {
    dock().movePanel('scene', { kind: 'group', groupId: findGroupWithPanel(layout(), 'properties')!.id, zone: 'center' });
    const stored = layout();
    await settle();

    useDockStore.setState({ layout: null, closedPanels: [], anchors: {} });
    await dock().hydrate();

    expect(layout()).toEqual(stored);
  });
});

describe('closePanel', () => {
  it('takes the panel out of the layout', () => {
    dock().closePanel('scene');
    expect(openIds()).not.toContain('scene');
    expect(dock().closedPanels).toEqual(['scene']);
    expect(dock().isPanelOpen('scene')).toBe(false);
  });

  it('refuses a panel the registry marked unclosable', () => {
    dock().closePanel('viewport');
    expect(openIds()).toContain('viewport');
    expect(dock().closedPanels).toEqual([]);
  });

  it('refuses the last panel standing', () => {
    dock().closePanel('scene');
    dock().closePanel('properties');
    dock().closePanel('animate');
    // Only the viewport is left, and it is unclosable anyway — but even a
    // closable panel must not be able to empty the dock.
    useDockStore.setState({ layout: { type: 'group', id: 'g', panels: ['scene'], activePanel: 'scene' } });
    expect(dock().canClosePanel('scene')).toBe(false);
    dock().closePanel('scene');
    expect(openIds()).toEqual(['scene']);
  });

  it('does nothing for a panel that is already closed', () => {
    dock().closePanel('scene');
    const before = layout();
    dock().closePanel('scene');
    expect(layout()).toBe(before);
    expect(dock().closedPanels).toEqual(['scene']);
  });
});

describe('openPanel', () => {
  it('puts the panel back in the group it was closed from', () => {
    const groupId = findGroupWithPanel(layout(), 'animate')!.id;
    dock().closePanel('animate');
    dock().openPanel('animate');

    expect(findGroupWithPanel(layout(), 'animate')?.id).toBe(groupId);
    expect(dock().closedPanels).toEqual([]);
  });

  it('restores its position in the tab strip', () => {
    // properties, animate → close the first, reopen it, it leads again.
    dock().closePanel('properties');
    dock().openPanel('properties');
    expect(findGroupWithPanel(layout(), 'properties')?.panels).toEqual(['properties', 'animate']);
  });

  it('falls back to the registered placement when its old group is gone', () => {
    dock().closePanel('scene'); // scene was alone, so its group dissolved
    dock().openPanel('scene');
    expect(openIds()).toContain('scene');
    expect(dock().isPanelOpen('scene')).toBe(true);
  });

  it('honours an explicit target over the remembered one', () => {
    dock().closePanel('scene');
    const groupId = findGroupWithPanel(layout(), 'properties')!.id;
    dock().openPanel('scene', { kind: 'group', groupId, zone: 'center' });
    expect(findGroupWithPanel(layout(), 'scene')?.id).toBe(groupId);
  });

  it('just raises a panel that is already open', () => {
    dock().openPanel('properties');
    expect(findGroupWithPanel(layout(), 'properties')?.activePanel).toBe('properties');
    expect(openIds().filter((id) => id === 'properties')).toHaveLength(1);
  });

  it('ignores a panel the build does not have', () => {
    const before = layout();
    dock().openPanel('nonexistent');
    expect(layout()).toBe(before);
  });
});

describe('togglePanel', () => {
  it('closes an open panel and reopens a closed one', () => {
    dock().togglePanel('scene');
    expect(dock().isPanelOpen('scene')).toBe(false);
    dock().togglePanel('scene');
    expect(dock().isPanelOpen('scene')).toBe(true);
  });
});

describe('persistence', () => {
  it('writes the layout through the Tauri host, not the browser', async () => {
    dock().closePanel('scene');
    await settle();

    expect(storedLayout).not.toBeNull();
    expect(JSON.parse(storedLayout!)).toMatchObject({ version: 1, closedPanels: ['scene'] });
  });

  it('coalesces a burst of edits into one write', async () => {
    const { saveDockLayout } = await import('@/lib/platform/tauri');
    vi.mocked(saveDockLayout).mockClear();

    dock().activatePanel('animate');
    dock().activatePanel('properties');
    dock().closePanel('scene');
    await settle();

    expect(saveDockLayout).toHaveBeenCalledTimes(1);
  });

  it('remembers closed panels across a reload', async () => {
    dock().closePanel('scene');
    await settle();

    // A fresh store, as on the next launch.
    useDockStore.setState({ layout: null, closedPanels: [], anchors: {} });
    await dock().hydrate();

    expect(dock().closedPanels).toEqual(['scene']);
    expect(openIds()).not.toContain('scene');
  });

  it('does not resurrect a closed panel that the build has dropped', async () => {
    useDockStore.setState({ closedPanels: ['retired'] });
    await dock().hydrate();
    expect(dock().closedPanels).toEqual([]);
  });

  it('reopens everything on a reset', () => {
    dock().closePanel('scene');
    dock().resetLayout();
    expect(dock().closedPanels).toEqual([]);
    expect(openIds().sort()).toEqual(listPanelIds().sort());
  });

  it('survives a stored file that cannot be parsed', async () => {
    storedLayout = '{ not json';
    useDockStore.setState({ layout: null, closedPanels: [], anchors: {} });
    await expect(dock().hydrate()).resolves.toBeUndefined();
    expect(openIds().sort()).toEqual(listPanelIds().sort());
  });

  it('shares one load between concurrent hydrations', async () => {
    const { loadDockLayout } = await import('@/lib/platform/tauri');
    vi.mocked(loadDockLayout).mockClear();

    useDockStore.setState({ layout: null, closedPanels: [], anchors: {} });
    await Promise.all([dock().hydrate(), dock().hydrate()]);

    expect(loadDockLayout).toHaveBeenCalledTimes(1);
  });
});
