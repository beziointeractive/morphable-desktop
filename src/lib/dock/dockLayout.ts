/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

/**
 * The layout model behind the dockable editor panels.
 *
 * A layout is a tree of two node kinds: a *split*, which arranges its children
 * along one axis, and a *group*, which holds one or more panels as tabs and
 * shows one of them. Panels themselves are not in the tree — only their ids —
 * so what a panel renders is entirely the registry's business and none of this
 * module's.
 *
 * Everything here is pure and immutable: an operation returns a new tree and
 * leaves the old one alone. That keeps the drag interaction able to compute a
 * "what would happen if I dropped here" tree without committing to it, and
 * keeps this file testable without a DOM.
 */

export type DockOrientation = 'horizontal' | 'vertical';

/**
 * Where a dragged panel lands relative to its drop target: as another tab in
 * the target ('center'), or splitting it along one of its four edges.
 */
export type DockZone = 'center' | 'left' | 'right' | 'top' | 'bottom';

export interface DockGroupNode {
  type: 'group';
  id: string;
  /** Panel ids, in tab order. */
  panels: string[];
  /** The visible tab. Always one of `panels` while the group exists. */
  activePanel: string;
}

export interface DockSplitNode {
  type: 'split';
  id: string;
  orientation: DockOrientation;
  children: DockNode[];
  /**
   * Child id → flex-grow, as `react-resizable-panels` reports it. Children
   * missing from the map are sized evenly, so a structural edit may simply
   * drop the entries it invalidated rather than trying to rebalance them.
   */
  sizes?: Record<string, number>;
}

export type DockNode = DockGroupNode | DockSplitNode;

export interface DockRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Where a drag would deposit the panel it is carrying. */
export type DockDropTarget =
  | { kind: 'group'; groupId: string; zone: DockZone; index?: number }
  /** The outer edge of the whole dock, producing a full-length row or column. */
  | { kind: 'root'; zone: Exclude<DockZone, 'center'> };

export const isGroupNode = (node: DockNode): node is DockGroupNode => node.type === 'group';
export const isSplitNode = (node: DockNode): node is DockSplitNode => node.type === 'split';

let idCounter = 0;
/** Unique enough within one document, and readable in the React devtools tree. */
export function createDockId(prefix = 'dock'): string {
  idCounter += 1;
  return `${prefix}_${idCounter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export type IdFactory = (prefix?: string) => string;

// ---------------------------------------------------------------- queries --

export function collectPanelIds(node: DockNode): string[] {
  return isGroupNode(node) ? [...node.panels] : node.children.flatMap(collectPanelIds);
}

export function findGroupById(node: DockNode, groupId: string): DockGroupNode | null {
  if (isGroupNode(node)) return node.id === groupId ? node : null;
  for (const child of node.children) {
    const found = findGroupById(child, groupId);
    if (found) return found;
  }
  return null;
}

export function findGroupWithPanel(node: DockNode, panelId: string): DockGroupNode | null {
  if (isGroupNode(node)) return node.panels.includes(panelId) ? node : null;
  for (const child of node.children) {
    const found = findGroupWithPanel(child, panelId);
    if (found) return found;
  }
  return null;
}

export function countGroups(node: DockNode): number {
  return isGroupNode(node) ? 1 : node.children.reduce((n, c) => n + countGroups(c), 0);
}

// ------------------------------------------------------------ maintenance --

/** Keeps only the size entries whose child is still present. */
function retainSizes(
  sizes: Record<string, number> | undefined,
  children: DockNode[],
): Record<string, number> | undefined {
  if (!sizes) return undefined;
  const kept: Record<string, number> = {};
  for (const child of children) {
    if (sizes[child.id] !== undefined) kept[child.id] = sizes[child.id];
  }
  return Object.keys(kept).length ? kept : undefined;
}

/**
 * Removes the debris a structural edit leaves behind: empty groups, splits
 * with nothing in them, splits down to a single child (which is just that
 * child), and a split nested directly inside a split of the same orientation
 * (which is the same layout written two ways, and would otherwise accumulate
 * a resize handle the user cannot explain).
 *
 * Returns null when the subtree has no panels left at all.
 */
export function pruneLayout(node: DockNode): DockNode | null {
  if (isGroupNode(node)) return node.panels.length > 0 ? node : null;

  const pruned = node.children
    .map(pruneLayout)
    .filter((child): child is DockNode => child !== null);

  if (pruned.length === 0) return null;
  if (pruned.length === 1) return pruned[0];

  const flattened: DockNode[] = [];
  for (const child of pruned) {
    if (isSplitNode(child) && child.orientation === node.orientation) flattened.push(...child.children);
    else flattened.push(child);
  }

  return { ...node, children: flattened, sizes: retainSizes(node.sizes, flattened) };
}

// ------------------------------------------------------------- operations --

function newGroup(panelId: string, makeId: IdFactory): DockGroupNode {
  return { type: 'group', id: makeId('group'), panels: [panelId], activePanel: panelId };
}

const orientationFor = (zone: Exclude<DockZone, 'center'>): DockOrientation =>
  zone === 'left' || zone === 'right' ? 'horizontal' : 'vertical';

const isLeadingZone = (zone: Exclude<DockZone, 'center'>): boolean =>
  zone === 'left' || zone === 'top';

/** Detaches a panel wherever it currently sits, then tidies up after it. */
export function removePanel(root: DockNode, panelId: string): DockNode | null {
  const strip = (node: DockNode): DockNode => {
    if (isGroupNode(node)) {
      if (!node.panels.includes(panelId)) return node;
      const panels = node.panels.filter((id) => id !== panelId);
      return {
        ...node,
        panels,
        activePanel: panels.includes(node.activePanel) ? node.activePanel : (panels[0] ?? ''),
      };
    }
    return { ...node, children: node.children.map(strip) };
  };
  return pruneLayout(strip(root));
}

/**
 * Places a new single-panel group next to an existing node.
 *
 * When the target's parent already runs along the needed axis the group joins
 * it as another sibling; otherwise the target is wrapped in a fresh split.
 * Without that first case, docking three panels side by side would nest two
 * splits and give the middle panel two different resize behaviours.
 */
function insertBeside(
  node: DockNode,
  targetId: string,
  group: DockGroupNode,
  orientation: DockOrientation,
  leading: boolean,
  makeId: IdFactory,
): DockNode {
  if (node.id === targetId) {
    return {
      type: 'split',
      id: makeId('split'),
      orientation,
      children: leading ? [group, node] : [node, group],
    };
  }

  if (isGroupNode(node)) return node;

  const index = node.children.findIndex((child) => child.id === targetId);
  if (index >= 0 && node.orientation === orientation) {
    const children = [...node.children];
    children.splice(leading ? index : index + 1, 0, group);
    return { ...node, children, sizes: retainSizes(node.sizes, children) };
  }

  return {
    ...node,
    children: node.children.map((child) =>
      insertBeside(child, targetId, group, orientation, leading, makeId)),
  };
}

/** Adds a panel as a tab of an existing group, optionally at a tab position. */
export function addPanelToGroup(
  root: DockNode,
  panelId: string,
  groupId: string,
  index?: number,
): DockNode {
  const visit = (node: DockNode): DockNode => {
    if (isGroupNode(node)) {
      if (node.id !== groupId) return node;
      const panels = node.panels.filter((id) => id !== panelId);
      const at = index === undefined ? panels.length : Math.max(0, Math.min(index, panels.length));
      panels.splice(at, 0, panelId);
      return { ...node, panels, activePanel: panelId };
    }
    return { ...node, children: node.children.map(visit) };
  };
  return visit(root);
}

/** Docks a panel against the outer edge of the whole layout. */
export function dockAtRoot(
  root: DockNode,
  panelId: string,
  zone: Exclude<DockZone, 'center'>,
  makeId: IdFactory = createDockId,
): DockNode {
  const orientation = orientationFor(zone);
  const leading = isLeadingZone(zone);
  const group = newGroup(panelId, makeId);

  if (isSplitNode(root) && root.orientation === orientation) {
    const children = leading ? [group, ...root.children] : [...root.children, group];
    return { ...root, children };
  }
  return {
    type: 'split',
    id: makeId('split'),
    orientation,
    children: leading ? [group, root] : [root, group],
  };
}

/**
 * Adds a panel that is *not* currently in the layout at a drop target.
 *
 * The counterpart to `removePanel`: between them they are all of `movePanel`,
 * and they are also what reopening a closed panel is made of.
 *
 * A target naming a group that no longer exists falls back to the equivalent
 * outer edge, so a stale anchor cannot lose the panel.
 */
export function insertPanel(
  root: DockNode,
  panelId: string,
  target: DockDropTarget,
  makeId: IdFactory = createDockId,
): DockNode {
  if (target.kind === 'root') return dockAtRoot(root, panelId, target.zone, makeId);

  if (!findGroupById(root, target.groupId)) {
    return dockAtRoot(root, panelId, target.zone === 'center' ? 'right' : target.zone, makeId);
  }

  if (target.zone === 'center') {
    return addPanelToGroup(root, panelId, target.groupId, target.index);
  }

  return insertBeside(
    root,
    target.groupId,
    newGroup(panelId, makeId),
    orientationFor(target.zone),
    isLeadingZone(target.zone),
    makeId,
  );
}

/**
 * Moves a panel to a drop target, returning the resulting layout.
 *
 * Drops that cannot change anything — a lone panel dropped on the edge of its
 * own group, a tab dropped back where it already was — return the original
 * tree by identity, so callers can use that to skip a state update.
 */
export function movePanel(
  root: DockNode,
  panelId: string,
  target: DockDropTarget,
  makeId: IdFactory = createDockId,
): DockNode {
  const source = findGroupWithPanel(root, panelId);
  if (!source) return root;

  if (target.kind === 'group') {
    const isSameGroup = source.id === target.groupId;

    if (target.zone === 'center') {
      // Reordering within one group must not go through remove/insert: removing
      // the last panel would delete the very group being dropped into.
      if (isSameGroup) {
        const current = source.panels.indexOf(panelId);
        const desired = target.index ?? source.panels.length - 1;
        // `desired` indexes the strip as the user sees it, which still contains
        // the dragged tab; landing on either side of its own slot is a no-op.
        if (desired === current || desired === current + 1) return root;
        return addPanelToGroup(root, panelId, target.groupId, desired > current ? desired - 1 : desired);
      }
      const detached = removePanel(root, panelId);
      if (!detached) return root;
      return insertPanel(detached, panelId, target, makeId);
    }

    // Splitting a group off itself only makes sense when something stays behind.
    if (isSameGroup && source.panels.length === 1) return root;

    const detached = removePanel(root, panelId);
    if (!detached) return root;
    return insertPanel(detached, panelId, target, makeId);
  }

  // Root edge: a lone panel already spanning the layout has nowhere to go.
  if (isGroupNode(root) && root.panels.length === 1) return root;
  const detached = removePanel(root, panelId);
  if (!detached) return root;
  return dockAtRoot(detached, panelId, target.zone, makeId);
}

/** Brings a panel's tab to the front, wherever it is docked. */
export function activatePanel(root: DockNode, panelId: string): DockNode {
  const visit = (node: DockNode): DockNode => {
    if (isGroupNode(node)) {
      if (!node.panels.includes(panelId) || node.activePanel === panelId) return node;
      return { ...node, activePanel: panelId };
    }
    return { ...node, children: node.children.map(visit) };
  };
  return visit(root);
}

/** Records the flex-grow values a split's separators were dragged to. */
export function setSplitSizes(
  root: DockNode,
  splitId: string,
  sizes: Record<string, number>,
): DockNode {
  const visit = (node: DockNode): DockNode => {
    if (isGroupNode(node)) return node;
    if (node.id === splitId) return { ...node, sizes: retainSizes(sizes, node.children) };
    return { ...node, children: node.children.map(visit) };
  };
  return visit(root);
}

// ------------------------------------------------------------ reconcilers --

/** Where a panel should appear when the stored layout has never seen it. */
export interface DockPlacement {
  panelId: string;
  /** Dock beside this panel's group; falls back to the root edge if absent. */
  relativeTo?: string;
  zone: DockZone;
}

/**
 * Resolves a registry placement against a layout, naming an actual drop target.
 *
 * A placement is written in terms of another *panel* ("below the timeline"),
 * which only becomes a group once there is a layout to look in — and the
 * neighbour may not be there at all, in which case the outer edge stands in.
 */
export function targetForPlacement(root: DockNode, placement: DockPlacement): DockDropTarget {
  const neighbour = placement.relativeTo ? findGroupWithPanel(root, placement.relativeTo) : null;
  if (neighbour) return { kind: 'group', groupId: neighbour.id, zone: placement.zone };
  return { kind: 'root', zone: placement.zone === 'center' ? 'right' : placement.zone };
}

/**
 * Reconciles a stored layout with the panels the build actually has.
 *
 * A layout persisted by an older build names panels that no longer exist and
 * omits ones added since. Dropping the former and docking the latter at their
 * declared default means a new panel is a registry entry away from working,
 * and a removed one cannot strand the layout on a blank tab.
 */
export function reconcileLayout(
  root: DockNode | null,
  knownPanelIds: readonly string[],
  placements: readonly DockPlacement[],
  makeId: IdFactory = createDockId,
): DockNode {
  const known = new Set(knownPanelIds);
  let next: DockNode | null = root;

  if (next) {
    for (const panelId of collectPanelIds(next)) {
      if (!known.has(panelId)) next = next ? removePanel(next, panelId) : null;
    }
  }

  const placementFor = (panelId: string): DockPlacement =>
    placements.find((p) => p.panelId === panelId) ?? { panelId, zone: 'right' };

  for (const panelId of knownPanelIds) {
    if (next && collectPanelIds(next).includes(panelId)) continue;

    if (!next) {
      next = newGroup(panelId, makeId);
      continue;
    }

    next = insertPanel(next, panelId, targetForPlacement(next, placementFor(panelId)), makeId);
  }

  // Only reachable when the build registers no panels at all.
  return next ?? { type: 'group', id: makeId('group'), panels: [], activePanel: '' };
}

// -------------------------------------------------------------- hit-testing --

/**
 * How much of a group's width or height, at each edge, counts as a split zone
 * rather than a tab drop. A quarter leaves a comfortable centre while still
 * making the edges easy to hit in a narrow sidebar.
 */
export const DOCK_EDGE_RATIO = 0.25;

/**
 * Which zone of a group the pointer is over.
 *
 * The tab strip always reads as 'center' regardless of how near an edge it is:
 * a pointer among the tabs is unambiguously asking to become one of them.
 */
export function zoneForPoint(
  rect: DockRect,
  x: number,
  y: number,
  tabStripHeight = 0,
): DockZone {
  if (rect.width <= 0 || rect.height <= 0) return 'center';
  if (y - rect.top <= tabStripHeight) return 'center';

  const fx = (x - rect.left) / rect.width;
  const fy = (y - rect.top) / rect.height;

  const distances: Array<[Exclude<DockZone, 'center'>, number]> = [
    ['left', fx],
    ['right', 1 - fx],
    ['top', fy],
    ['bottom', 1 - fy],
  ];

  let nearest = distances[0];
  for (const entry of distances) {
    if (entry[1] < nearest[1]) nearest = entry;
  }
  return nearest[1] < DOCK_EDGE_RATIO ? nearest[0] : 'center';
}

/**
 * The area a drop would occupy, for drawing the preview highlight.
 *
 * `fraction` is how much of the target the arriving panel takes. Splitting a
 * group really does halve it, but a drop against the outer edge of the dock
 * makes a sidebar rather than a half-screen, so that caller passes less.
 */
export function previewRectFor(rect: DockRect, zone: DockZone, fraction = 0.5): DockRect {
  const halfWidth = rect.width * fraction;
  const halfHeight = rect.height * fraction;
  switch (zone) {
    case 'left':
      return { ...rect, width: halfWidth };
    case 'right':
      return { ...rect, left: rect.left + rect.width - halfWidth, width: halfWidth };
    case 'top':
      return { ...rect, height: halfHeight };
    case 'bottom':
      return { ...rect, top: rect.top + rect.height - halfHeight, height: halfHeight };
    default:
      return rect;
  }
}
