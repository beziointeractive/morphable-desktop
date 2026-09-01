/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { Clapperboard, Film, ListTree, SlidersHorizontal, Video } from 'lucide-react';
import { registerPanels } from '@/components/dock/panelRegistry';
import { Stage } from '@/components/editor/canvas/Canvas';
import { ObjectList, SceneActions } from '@/components/editor/panels/ScenePanel';
import { AnimatePanel, PropertiesPanel, PropertyPanelActions } from '@/components/editor/panels/PropertyPanel';
import { TimelineActions, TimelinePanel } from '@/components/editor/panels/TimelinePanel';

/**
 * The editor's dockable panels.
 *
 * This list is the whole contract: a panel added here gets a tab, can be
 * dragged anywhere in the layout, and is remembered between sessions. No
 * layout code has to be touched, and users with a saved layout pick the new
 * panel up at its `defaultDock` on next launch.
 *
 * `defaultDock` only decides where a panel appears the *first* time it is
 * seen. Declaration order matters for a first run, because the layout is
 * built by docking each panel in turn.
 */
registerPanels([
  {
    id: 'viewport',
    title: 'Viewport',
    icon: Clapperboard,
    content: Stage,
    minSize: 240,
    // Everything else is optional furniture; without the viewport there is no
    // editor, so it is the one panel that cannot be closed.
    closable: false,
  },
  {
    id: 'scene',
    title: 'Scene',
    icon: ListTree,
    content: ObjectList,
    actions: SceneActions,
    defaultSize: 240,
    minSize: 180,
    defaultDock: { relativeTo: 'viewport', zone: 'left' },
  },
  {
    id: 'properties',
    title: 'Properties',
    icon: SlidersHorizontal,
    content: PropertiesPanel,
    actions: PropertyPanelActions,
    defaultSize: 300,
    minSize: 240,
    defaultDock: { relativeTo: 'viewport', zone: 'right' },
  },
  {
    // The inspector's second tab. Registered as its own panel so the dock's
    // tab strip is its header, rather than the panel drawing a second one.
    id: 'animate',
    title: 'Animate',
    icon: Video,
    content: AnimatePanel,
    actions: PropertyPanelActions,
    defaultSize: 300,
    minSize: 240,
    defaultDock: { relativeTo: 'properties', zone: 'center' },
  },
  {
    id: 'timeline',
    title: 'Timeline',
    icon: Film,
    content: TimelinePanel,
    actions: TimelineActions,
    defaultSize: 260,
    minSize: 150,
    defaultDock: { relativeTo: 'viewport', zone: 'bottom' },
  },
]);
