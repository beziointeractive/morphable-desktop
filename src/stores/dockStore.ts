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
import {
  activatePanel as activatePanelIn,
  findGroupById,
  findGroupWithPanel,
  insertPanel,
  movePanel as movePanelIn,
  reconcileLayout,
  removePanel,
  setSplitSizes,
  targetForPlacement,
  type DockDropTarget,
  type DockNode,
  type DockPlacement,
  type DockRect,
} from '@/lib/dock/dockLayout';
import {
  getPanelDefinition,
  listPanelIds,
  panelPlacements,
} from '@/components/dock/panelRegistry';
import { loadDockLayout, saveDockLayout } from '@/lib/platform/tauri';

/**
 * Bumped whenever the stored shape changes in a way older data cannot satisfy.
 * A version miss is treated as "no stored layout", which rebuilds the default.
 */
const STORAGE_VERSION = 1;

/**
 * How long to wait before writing the layout to disk.
 *
 * Every activate, move and resize asks to persist, and a resize can ask twice
 * in a row; a short coalescing window turns a burst of those into one file
 * write without the user ever noticing the delay.
 */
const SAVE_DEBOUNCE_MS = 250;

interface StoredLayout {
  version: typeof STORAGE_VERSION;
  layout: DockNode;
  /** Panels the user has closed. Absent in records written before closing existed. */
  closedPanels?: string[];
  /** Where each closed panel was, so reopening puts it back. */
  anchors?: Record<string, DockDropTarget>;
}

async function readStored(): Promise<StoredLayout | null> {
  try {
    const raw = await loadDockLayout();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredLayout;
    return parsed?.version === STORAGE_VERSION && parsed.layout ? parsed : null;
  } catch (error) {
    // A layout is a convenience, never a reason to fail to open the editor.
    console.warn('[dock] could not read the stored panel layout', error);
    return null;
  }
}

/** What the pointer is currently carrying, and where it would land. */
export interface DockDragState {
  panelId: string;
  /** Viewport coordinates, for the label that follows the cursor. */
  pointer: { x: number; y: number };
  /** Null while the pointer is somewhere no drop is possible. */
  target: DockDropTarget | null;
  /** Viewport-space area the drop would fill, for the preview highlight. */
  preview: DockRect | null;
  /** Viewport-space bounds of the group under the pointer, for the compass. */
  hovered: DockRect | null;
}

interface DockStore {
  /** Null until `hydrate` has reconciled storage against the registry. */
  layout: DockNode | null;
  drag: DockDragState | null;
  /**
   * Registered panels the user has closed. They keep their registry entry and
   * can be reopened; they are simply not in the layout, and `hydrate` must not
   * put them back.
   */
  closedPanels: string[];
  /**
   * Where each closed panel sat when it was closed, so reopening returns it
   * rather than dropping it at its first-run default. Stale entries are
   * harmless: a target naming a group that no longer exists falls back.
   */
  anchors: Record<string, DockDropTarget>;

  /**
   * Loads the stored arrangement and reconciles it against the registry.
   * Concurrent calls share one load, which is what StrictMode's double mount
   * and any second caller both need.
   */
  hydrate: () => Promise<void>;
  /** Back to the registry's defaults, with every panel open again. */
  resetLayout: () => void;

  activatePanel: (panelId: string) => void;
  movePanel: (panelId: string, target: DockDropTarget) => void;
  setSizes: (splitId: string, sizes: Record<string, number>) => void;

  /** Whether a registered panel is currently in the layout. */
  isPanelOpen: (panelId: string) => boolean;
  /** Whether a panel is allowed to be closed at all. */
  canClosePanel: (panelId: string) => boolean;
  /**
   * Removes a panel from the layout, remembering where it was.
   * Refuses when the panel is not closable or is the last one left.
   */
  closePanel: (panelId: string) => void;
  /**
   * Puts a closed panel back: at `target` when given, otherwise where it was
   * when it was closed, otherwise at its registered default placement.
   */
  openPanel: (panelId: string, target?: DockDropTarget) => void;
  togglePanel: (panelId: string, target?: DockDropTarget) => void;

  beginDrag: (panelId: string, pointer: { x: number; y: number }) => void;
  updateDrag: (patch: Partial<Omit<DockDragState, 'panelId'>>) => void;
  /** Applies the pending target, if there is one, and clears the drag. */
  commitDrag: () => void;
  cancelDrag: () => void;
}

/** In-flight hydration, so concurrent callers share one read of the file. */
let hydration: Promise<void> | null = null;

export const useDockStore = create<DockStore>((set, get) => {
  // Writes go through the Tauri host into the user's config directory, beside
  // the app settings — the layout is a per-machine preference, and storage
  // scoped to the webview is neither backed up nor inspectable. Closed panels
  // and their anchors ride along in the same record.
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let pending: string | null = null;

  const flush = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
    const payload = pending;
    pending = null;
    if (payload === null) return;
    saveDockLayout(payload).catch((error) =>
      console.warn('[dock] could not persist the panel layout', error));
  };

  // A layout dragged and then immediately closed would otherwise be lost in
  // the debounce window.
  if (typeof window !== 'undefined') window.addEventListener('beforeunload', flush);

  const persist = () => {
    const { layout, closedPanels, anchors } = get();
    if (!layout) return;
    pending = JSON.stringify({
      version: STORAGE_VERSION,
      layout,
      closedPanels,
      anchors,
    } satisfies StoredLayout);
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, SAVE_DEBOUNCE_MS);
  };

  /** Every structural edit goes through here, so persistence cannot be forgotten. */
  const commit = (next: DockNode) => {
    if (next === get().layout) return;
    set({ layout: next });
    persist();
  };

  const hydrateOnce = async () => {
    const stored = get().layout ? null : await readStored();
    const registered = listPanelIds();

    // A panel that has since been removed from the build must not linger in
    // the closed list, or re-adding it later would resurrect it closed.
    const closedPanels = (get().closedPanels.length ? get().closedPanels : stored?.closedPanels ?? [])
      .filter((id) => registered.includes(id));
    const anchors = Object.keys(get().anchors).length ? get().anchors : stored?.anchors ?? {};

    const open = registered.filter((id) => !closedPanels.includes(id));
    // Reconciling every time is cheap and idempotent, which matters because
    // StrictMode mounts the dock twice in development.
    const layout = reconcileLayout(get().layout ?? stored?.layout ?? null, open, panelPlacements());

    set({ layout, closedPanels, anchors });
    persist();
  };

  /** The placement the registry declares for a panel, or a sane stand-in. */
  const placementFor = (panelId: string): DockPlacement => {
    const dock = getPanelDefinition(panelId)?.defaultDock;
    return { panelId, relativeTo: dock?.relativeTo, zone: dock?.zone ?? 'right' };
  };

  return {
    layout: null,
    drag: null,
    closedPanels: [],
    anchors: {},

    hydrate: () => {
      if (hydration) return hydration;
      hydration = hydrateOnce().finally(() => {
        hydration = null;
      });
      return hydration;
    },

    resetLayout: () => {
      set({ closedPanels: [], anchors: {} });
      commit(reconcileLayout(null, listPanelIds(), panelPlacements()));
      persist();
    },

    activatePanel: (panelId) => {
      const { layout } = get();
      if (layout) commit(activatePanelIn(layout, panelId));
    },

    movePanel: (panelId, target) => {
      const { layout } = get();
      if (layout) commit(movePanelIn(layout, panelId, target));
    },

    setSizes: (splitId, sizes) => {
      const { layout } = get();
      if (layout) commit(setSplitSizes(layout, splitId, sizes));
    },

    isPanelOpen: (panelId) => {
      const { layout } = get();
      return layout ? findGroupWithPanel(layout, panelId) !== null : false;
    },

    canClosePanel: (panelId) => {
      if (getPanelDefinition(panelId)?.closable === false) return false;
      const { layout } = get();
      if (!layout || !findGroupWithPanel(layout, panelId)) return false;
      // The last panel cannot go: an empty dock has nothing to reopen into.
      return removePanel(layout, panelId) !== null;
    },

    closePanel: (panelId) => {
      const { layout } = get();
      if (!layout || !get().canClosePanel(panelId)) return;

      const group = findGroupWithPanel(layout, panelId);
      const next = removePanel(layout, panelId);
      if (!group || !next) return;

      set({
        closedPanels: [...new Set([...get().closedPanels, panelId])],
        anchors: {
          ...get().anchors,
          // Recorded as a tab drop so reopening restores its position in the
          // strip, not just the region of the screen it was in.
          [panelId]: {
            kind: 'group',
            groupId: group.id,
            zone: 'center',
            index: group.panels.indexOf(panelId),
          },
        },
      });
      commit(next);
    },

    openPanel: (panelId, target) => {
      if (!getPanelDefinition(panelId)) return;

      const { layout, anchors } = get();
      const closedPanels = get().closedPanels.filter((id) => id !== panelId);

      if (!layout) {
        // Nothing to insert into yet; hydrate will build around it.
        set({ closedPanels });
        get().hydrate();
        return;
      }

      if (findGroupWithPanel(layout, panelId)) {
        // Already open — treat this as "bring it to the front".
        set({ closedPanels });
        commit(activatePanelIn(layout, panelId));
        return;
      }

      const anchor = anchors[panelId];
      const resolved =
        target ??
        (anchor && (anchor.kind === 'root' || findGroupById(layout, anchor.groupId))
          ? anchor
          : targetForPlacement(layout, placementFor(panelId)));

      const { [panelId]: _spent, ...remaining } = anchors;
      set({ closedPanels, anchors: remaining });
      commit(insertPanel(layout, panelId, resolved));
    },

    togglePanel: (panelId, target) => {
      if (get().isPanelOpen(panelId)) get().closePanel(panelId);
      else get().openPanel(panelId, target);
    },

    beginDrag: (panelId, pointer) =>
      set({ drag: { panelId, pointer, target: null, preview: null, hovered: null } }),

    updateDrag: (patch) => {
      const { drag } = get();
      if (drag) set({ drag: { ...drag, ...patch } });
    },

    commitDrag: () => {
      const { drag } = get();
      set({ drag: null });
      if (drag?.target) get().movePanel(drag.panelId, drag.target);
    },

    cancelDrag: () => set({ drag: null }),
  };
});
