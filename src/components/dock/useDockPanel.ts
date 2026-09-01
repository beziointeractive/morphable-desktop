/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useDockStore } from '@/stores/dockStore';
import { findGroupWithPanel, removePanel } from '@/lib/dock/dockLayout';
import { getPanelDefinition } from './panelRegistry';

/**
 * Whether a panel is the visible tab of the group it sits in.
 *
 * Every registered panel stays mounted for the life of the editor, because
 * that is what keeps a panel's scroll position and its Konva stage alive
 * across a move. A panel whose work is worth skipping while it is behind
 * another tab — or one whose effects would otherwise run twice, once per
 * sibling tab — can use this to render nothing until it is on top.
 */
export function useIsPanelActive(panelId: string): boolean {
  return useDockStore((state) => {
    if (!state.layout) return false;
    return findGroupWithPanel(state.layout, panelId)?.activePanel === panelId;
  });
}

/**
 * Whether a panel is currently in the layout at all.
 *
 * A closed panel keeps its registry entry — it is simply not docked anywhere.
 * This is what a "Panels" menu would bind its checkmarks to.
 */
export function useIsPanelOpen(panelId: string): boolean {
  return useDockStore((state) =>
    state.layout ? findGroupWithPanel(state.layout, panelId) !== null : false);
}

/** Whether the close affordance for a panel should be offered at all. */
export function useCanClosePanel(panelId: string): boolean {
  const isClosable = getPanelDefinition(panelId)?.closable !== false;
  return useDockStore((state) => {
    if (!isClosable || !state.layout) return false;
    if (!findGroupWithPanel(state.layout, panelId)) return false;
    // The last panel cannot go: an empty dock has nothing to reopen into.
    return removePanel(state.layout, panelId) !== null;
  });
}
