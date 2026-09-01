/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { ComponentType } from 'react';
import type { DockPlacement, DockZone } from '@/lib/dock/dockLayout';

/**
 * The registry of dockable panels.
 *
 * A panel is defined once, here, and the dock takes care of the rest: it gets
 * a tab, it can be dragged anywhere in the layout, and it survives a reload.
 * Nothing else in the app needs to know it exists — in particular the editor
 * page does not lay panels out, so adding one never means editing a layout.
 *
 * A layout stored by an earlier build is reconciled against this registry on
 * load, so a panel added today appears at its `defaultDock` for users who
 * already have a saved layout, and one removed today simply disappears.
 */
export interface PanelDefinition {
  /** Stable across releases: it is what a persisted layout stores. */
  id: string;
  /** Shown on the tab. */
  title: string;
  /** Optional tab glyph; anything that renders like a Lucide icon. */
  icon?: ComponentType<{ className?: string }>;
  /** The panel body. Rendered once and kept mounted as the panel is moved. */
  content: ComponentType;
  /** Optional controls pinned to the right of the tab strip when active. */
  actions?: ComponentType;
  /**
   * Size along the parent split's axis on a first run, in px.
   *
   * Only consulted when there is no stored layout to restore, and only for a
   * panel that should be a fixed-ish sidebar or tray. Leave it out for the
   * panel meant to absorb the remaining space — the viewport — since every
   * panel declaring a size leaves nothing to flex.
   */
  defaultSize?: number;
  /** Smallest useful size along the parent split's axis, in px. */
  minSize?: number;
  /**
   * Whether the user may close this panel. Defaults to true.
   *
   * A panel the editor cannot function without — the viewport — sets this
   * false, so no arrangement of the dock can leave the app unusable.
   */
  closable?: boolean;
  /**
   * Where this panel lands for a user whose stored layout predates it.
   * `relativeTo` names another panel; when it is absent or not in the layout,
   * the panel docks against the outer edge of the whole dock instead.
   */
  defaultDock?: { relativeTo?: string; zone: DockZone };
}

/** Insertion-ordered, so first-run layouts follow the order panels are declared. */
const registry = new Map<string, PanelDefinition>();

export function registerPanel(definition: PanelDefinition): void {
  registry.set(definition.id, definition);
}

export function registerPanels(definitions: readonly PanelDefinition[]): void {
  definitions.forEach(registerPanel);
}

export function getPanelDefinition(id: string): PanelDefinition | undefined {
  return registry.get(id);
}

export function listPanelDefinitions(): PanelDefinition[] {
  return [...registry.values()];
}

export function listPanelIds(): string[] {
  return [...registry.keys()];
}

/** The registry's default placements, in the shape `reconcileLayout` wants. */
export function panelPlacements(): DockPlacement[] {
  return listPanelDefinitions().map(({ id, defaultDock }) => ({
    panelId: id,
    relativeTo: defaultDock?.relativeTo,
    zone: defaultDock?.zone ?? 'right',
  }));
}
