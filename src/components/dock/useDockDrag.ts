/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useCallback } from 'react';
import { useDockStore } from '@/stores/dockStore';
import { useEscapeClaim } from '@/hooks/useEscapeClaim';
import { previewRectFor, zoneForPoint, type DockDropTarget, type DockRect, type DockZone } from '@/lib/dock/dockLayout';

/** Height of a group's tab strip, in px. Keep in step with `DockTabStrip`. */
export const DOCK_TAB_STRIP_HEIGHT = 36;

/**
 * How near the dock's outer edge the pointer must be for the drop to mean
 * "give this panel its own full-length row or column" rather than "split the
 * group I happen to be over". Narrow enough that it stays out of the way, and
 * always checked first so an edge drop is reachable even over a small group.
 */
const ROOT_EDGE_BAND = 26;

/** How much of the dock a root-edge drop takes; a sidebar, not half the app. */
const ROOT_DROP_FRACTION = 0.28;

/** Pointer travel before a press on a tab becomes a drag rather than a click. */
const DRAG_THRESHOLD = 4;

const toRect = (rect: DOMRect): DockRect => ({
  left: rect.left,
  top: rect.top,
  width: rect.width,
  height: rect.height,
});

export function getDockRootElement(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-dock-root]');
}

/**
 * Which tab slot a pointer sits in, counting the gaps either side of each tab
 * so a panel can be dropped at the very start or the very end of the strip.
 */
function tabIndexAt(groupEl: HTMLElement, x: number): number {
  const tabs = [...groupEl.querySelectorAll<HTMLElement>('[data-dock-tab]')];
  for (let i = 0; i < tabs.length; i++) {
    const rect = tabs[i].getBoundingClientRect();
    if (x < rect.left + rect.width / 2) return i;
  }
  return tabs.length;
}

export interface DockHit {
  target: DockDropTarget;
  preview: DockRect;
  hovered: DockRect | null;
}

/**
 * Resolves a viewport point to the drop it would perform.
 *
 * Reads the live DOM rather than a cached geometry map: panels are resizable
 * and scrollable while a drag is in flight, and a stale rect would land the
 * panel somewhere the user was not pointing.
 */
export function hitTestDock(x: number, y: number): DockHit | null {
  const root = getDockRootElement();
  if (!root) return null;

  const rootRect = root.getBoundingClientRect();
  const outside =
    x < rootRect.left || x > rootRect.right || y < rootRect.top || y > rootRect.bottom;
  if (outside) return null;

  const edges: Array<[Exclude<DockZone, 'center'>, number]> = [
    ['left', x - rootRect.left],
    ['right', rootRect.right - x],
    ['top', y - rootRect.top],
    ['bottom', rootRect.bottom - y],
  ];

  let nearest = edges[0];
  for (const edge of edges) if (edge[1] < nearest[1]) nearest = edge;

  if (nearest[1] < ROOT_EDGE_BAND) {
    return {
      target: { kind: 'root', zone: nearest[0] },
      preview: previewRectFor(toRect(rootRect), nearest[0], ROOT_DROP_FRACTION),
      hovered: null,
    };
  }

  // The drag overlay is pointer-transparent, so this reaches the group beneath.
  const groupEl = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-dock-group]');
  const groupId = groupEl?.dataset.dockGroup;
  if (!groupEl || !groupId) return null;

  const rect = toRect(groupEl.getBoundingClientRect());
  const zone = zoneForPoint(rect, x, y, DOCK_TAB_STRIP_HEIGHT);

  return {
    target:
      zone === 'center'
        ? { kind: 'group', groupId, zone, index: tabIndexAt(groupEl, x) }
        : { kind: 'group', groupId, zone },
    preview: previewRectFor(rect, zone),
    hovered: rect,
  };
}

/**
 * Turns a tab into a drag handle.
 *
 * Uses raw pointer events rather than the HTML drag-and-drop API: the drop
 * decision depends on where in a panel the pointer is, which needs continuous
 * coordinates, and native drag images cannot be styled to match the app.
 */
export function useDockDragSource(panelId: string) {
  return useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      // Left button only; a right-click on a tab belongs to the context menu.
      if (event.button !== 0) return;

      const originX = event.clientX;
      const originY = event.clientY;
      let started = false;

      const onMove = (moveEvent: PointerEvent) => {
        const { clientX: x, clientY: y } = moveEvent;

        if (!started) {
          if (Math.hypot(x - originX, y - originY) < DRAG_THRESHOLD) return;
          started = true;
          useDockStore.getState().beginDrag(panelId, { x, y });
        }

        const hit = hitTestDock(x, y);
        useDockStore.getState().updateDrag({
          pointer: { x, y },
          target: hit?.target ?? null,
          preview: hit?.preview ?? null,
          hovered: hit?.hovered ?? null,
        });
      };

      const finish = (commit: boolean) => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        if (!started) return;
        if (commit) useDockStore.getState().commitDrag();
        else useDockStore.getState().cancelDrag();
      };

      const onUp = () => finish(true);
      const onCancel = () => finish(false);

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
    },
    [panelId],
  );
}

/** Lets Escape abandon a drag in progress, as every other drag here does. */
export function useDockDragEscape() {
  useEscapeClaim('gesture', () => {
    if (!useDockStore.getState().drag) return false;
    useDockStore.getState().cancelDrag();
    return true;
  });
}
