/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { describe, it, expect } from 'vitest';
import {
  activatePanel,
  collectPanelIds,
  dockAtRoot,
  findGroupById,
  findGroupWithPanel,
  countGroups,
  movePanel,
  previewRectFor,
  pruneLayout,
  reconcileLayout,
  removePanel,
  setSplitSizes,
  zoneForPoint,
  type DockNode,
  type IdFactory,
} from './dockLayout';

/** Deterministic ids so structural assertions can name the nodes they expect. */
function counterIds(): IdFactory {
  let n = 0;
  return (prefix = 'dock') => `${prefix}${++n}`;
}

const group = (id: string, ...panels: string[]): DockNode => ({
  type: 'group',
  id,
  panels,
  activePanel: panels[0],
});

/** scene | (stage / timeline) | properties — the editor's default shape. */
const editorLayout = (): DockNode => ({
  type: 'split',
  id: 'root',
  orientation: 'horizontal',
  children: [
    group('g-left', 'scene'),
    {
      type: 'split',
      id: 'centre',
      orientation: 'vertical',
      children: [group('g-stage', 'stage'), group('g-time', 'timeline')],
    },
    group('g-right', 'properties'),
  ],
});

describe('queries', () => {
  it('finds a panel’s group anywhere in the tree', () => {
    expect(findGroupWithPanel(editorLayout(), 'timeline')?.id).toBe('g-time');
    expect(findGroupWithPanel(editorLayout(), 'nope')).toBeNull();
  });

  it('lists panels in layout order', () => {
    expect(collectPanelIds(editorLayout())).toEqual(['scene', 'stage', 'timeline', 'properties']);
  });
});

describe('pruneLayout', () => {
  it('replaces a split that is down to one child with that child', () => {
    const pruned = pruneLayout({
      type: 'split',
      id: 's',
      orientation: 'horizontal',
      children: [group('a', 'scene')],
    });
    expect(pruned).toEqual(group('a', 'scene'));
  });

  it('drops empty groups and reports an empty subtree as null', () => {
    expect(pruneLayout(group('a'))).toBeNull();
    expect(pruneLayout({ type: 'split', id: 's', orientation: 'vertical', children: [group('a')] }))
      .toBeNull();
  });

  it('flattens a split nested inside one of the same orientation', () => {
    const pruned = pruneLayout({
      type: 'split',
      id: 'outer',
      orientation: 'horizontal',
      children: [
        group('a', 'one'),
        {
          type: 'split',
          id: 'inner',
          orientation: 'horizontal',
          children: [group('b', 'two'), group('c', 'three')],
        },
      ],
    }) as Extract<DockNode, { type: 'split' }>;

    expect(pruned.children.map((c) => c.id)).toEqual(['a', 'b', 'c']);
  });

  it('leaves a split nested inside the other orientation alone', () => {
    const layout = editorLayout();
    expect(pruneLayout(layout)).toEqual(layout);
  });

  it('forgets sizes for children that are gone', () => {
    const pruned = pruneLayout({
      type: 'split',
      id: 's',
      orientation: 'horizontal',
      children: [group('a', 'one'), group('b', 'two'), group('c')],
      sizes: { a: 30, b: 40, c: 30 },
    }) as Extract<DockNode, { type: 'split' }>;

    expect(pruned.sizes).toEqual({ a: 30, b: 40 });
  });
});

describe('removePanel', () => {
  it('takes a tab out without disturbing the group it shared', () => {
    const layout = group('g', 'scene', 'assets');
    expect(removePanel(layout, 'assets')).toEqual(group('g', 'scene'));
  });

  it('moves the active tab off a panel it just removed', () => {
    const layout: DockNode = { type: 'group', id: 'g', panels: ['scene', 'assets'], activePanel: 'assets' };
    expect(removePanel(layout, 'assets')).toMatchObject({ panels: ['scene'], activePanel: 'scene' });
  });

  it('dissolves the group, and then the split, that held only it', () => {
    const layout = removePanel(editorLayout(), 'timeline') as Extract<DockNode, { type: 'split' }>;
    // The centre split had two children; with one left it collapses into it.
    expect(layout.children.map((c) => c.id)).toEqual(['g-left', 'g-stage', 'g-right']);
  });

  it('returns null when the last panel in the layout goes', () => {
    expect(removePanel(group('g', 'scene'), 'scene')).toBeNull();
  });
});

describe('movePanel — tabbing', () => {
  it('docks a panel as a tab of another group', () => {
    const moved = movePanel(editorLayout(), 'scene', { kind: 'group', groupId: 'g-right', zone: 'center' }, counterIds());
    expect(findGroupById(moved, 'g-right')).toMatchObject({
      panels: ['properties', 'scene'],
      activePanel: 'scene',
    });
    // Its old group had nothing else in it, so it is gone.
    expect(findGroupById(moved, 'g-left')).toBeNull();
  });

  it('honours the drop position within the tab strip', () => {
    const moved = movePanel(editorLayout(), 'scene', { kind: 'group', groupId: 'g-right', zone: 'center', index: 0 }, counterIds());
    expect(findGroupById(moved, 'g-right')?.panels).toEqual(['scene', 'properties']);
  });

  it('reorders tabs inside one group', () => {
    const layout = group('g', 'a', 'b', 'c');
    const moved = movePanel(layout, 'c', { kind: 'group', groupId: 'g', zone: 'center', index: 0 }, counterIds());
    expect(findGroupById(moved, 'g')?.panels).toEqual(['c', 'a', 'b']);
  });

  it('treats a tab dropped on either side of its own slot as no change', () => {
    const layout = group('g', 'a', 'b', 'c');
    expect(movePanel(layout, 'b', { kind: 'group', groupId: 'g', zone: 'center', index: 1 }, counterIds())).toBe(layout);
    expect(movePanel(layout, 'b', { kind: 'group', groupId: 'g', zone: 'center', index: 2 }, counterIds())).toBe(layout);
  });
});

describe('movePanel — splitting', () => {
  it('docks a panel under another, stacking them vertically', () => {
    const moved = movePanel(editorLayout(), 'scene', { kind: 'group', groupId: 'g-right', zone: 'bottom' }, counterIds());
    const root = moved as Extract<DockNode, { type: 'split' }>;
    const rightmost = root.children[root.children.length - 1] as Extract<DockNode, { type: 'split' }>;

    expect(rightmost.type).toBe('split');
    expect(rightmost.orientation).toBe('vertical');
    expect(collectPanelIds(rightmost)).toEqual(['properties', 'scene']);
  });

  it('joins an existing split rather than nesting another of the same axis', () => {
    const before = countGroups(editorLayout());
    const moved = movePanel(editorLayout(), 'timeline', { kind: 'group', groupId: 'g-right', zone: 'right' }, counterIds());
    const root = moved as Extract<DockNode, { type: 'split' }>;

    // The root already runs horizontally, so the panel becomes a fourth column
    // rather than wrapping g-right in a nested horizontal split.
    expect(root.orientation).toBe('horizontal');
    expect(root.children.every((c) => c.type === 'group')).toBe(true);
    expect(collectPanelIds(root)).toEqual(['scene', 'stage', 'properties', 'timeline']);
    expect(countGroups(moved)).toBe(before);
  });

  it('refuses to split a lone panel off its own group', () => {
    const layout = editorLayout();
    expect(movePanel(layout, 'scene', { kind: 'group', groupId: 'g-left', zone: 'right' }, counterIds())).toBe(layout);
  });

  it('splits a group away from its own tabs when others remain', () => {
    const layout = group('g', 'a', 'b');
    const moved = movePanel(layout, 'b', { kind: 'group', groupId: 'g', zone: 'right' }, counterIds());
    expect(moved).toMatchObject({ type: 'split', orientation: 'horizontal' });
    expect(collectPanelIds(moved)).toEqual(['a', 'b']);
  });

  it('does not let a two-panel layout dissolve itself into one column', () => {
    // g-left holds only `scene`, so honouring this drop would delete the very
    // group it names. The guard leaves the layout exactly as it was.
    const layout: DockNode = {
      type: 'split',
      id: 'root',
      orientation: 'horizontal',
      children: [group('g-left', 'scene'), group('g-right', 'properties')],
    };
    expect(movePanel(layout, 'scene', { kind: 'group', groupId: 'g-left', zone: 'bottom' }, counterIds())).toBe(layout);
  });
});

describe('movePanel — root edges', () => {
  it('gives the panel a full-length column down one side', () => {
    const moved = movePanel(editorLayout(), 'timeline', { kind: 'root', zone: 'left' }, counterIds());
    const root = moved as Extract<DockNode, { type: 'split' }>;
    expect(root.orientation).toBe('horizontal');
    expect(collectPanelIds(root.children[0])).toEqual(['timeline']);
  });

  it('wraps the layout when the root runs the other way', () => {
    const moved = movePanel(editorLayout(), 'timeline', { kind: 'root', zone: 'bottom' }, counterIds()) as Extract<DockNode, { type: 'split' }>;
    expect(moved.orientation).toBe('vertical');
    expect(collectPanelIds(moved.children[1])).toEqual(['timeline']);
  });

  it('does nothing when the layout is a single panel already', () => {
    const layout = group('g', 'scene');
    expect(movePanel(layout, 'scene', { kind: 'root', zone: 'top' }, counterIds())).toBe(layout);
  });
});

describe('dockAtRoot', () => {
  it('prepends to a matching root split instead of nesting', () => {
    const docked = dockAtRoot(editorLayout(), 'assets', 'left', counterIds()) as Extract<DockNode, { type: 'split' }>;
    expect(docked.id).toBe('root');
    expect(docked.children).toHaveLength(4);
  });
});

describe('activatePanel and setSplitSizes', () => {
  it('raises a tab and leaves other groups untouched', () => {
    const layout = { ...(group('g', 'a', 'b') as Extract<DockNode, { type: 'group' }>) };
    expect(activatePanel(layout, 'b')).toMatchObject({ activePanel: 'b' });
    expect(activatePanel(layout, 'a')).toBe(layout);
  });

  it('records sizes only for children the split still has', () => {
    const sized = setSplitSizes(editorLayout(), 'root', { 'g-left': 20, 'g-right': 25, ghost: 55 });
    expect((sized as Extract<DockNode, { type: 'split' }>).sizes).toEqual({ 'g-left': 20, 'g-right': 25 });
  });
});

describe('reconcileLayout', () => {
  const known = ['scene', 'stage', 'timeline', 'properties'];

  it('keeps a stored layout that still matches the build', () => {
    expect(reconcileLayout(editorLayout(), known, [], counterIds())).toEqual(editorLayout());
  });

  it('drops panels the build no longer has', () => {
    const stored = dockAtRoot(editorLayout(), 'retired', 'left', counterIds());
    const reconciled = reconcileLayout(stored, known, [], counterIds());
    expect(collectPanelIds(reconciled)).not.toContain('retired');
  });

  it('docks a newly registered panel where it asked to go', () => {
    const reconciled = reconcileLayout(
      editorLayout(),
      [...known, 'assets'],
      [{ panelId: 'assets', relativeTo: 'scene', zone: 'center' }],
      counterIds(),
    );
    expect(findGroupWithPanel(reconciled, 'assets')?.id).toBe('g-left');
  });

  it('splits beside the neighbour when the placement names an edge', () => {
    const reconciled = reconcileLayout(
      editorLayout(),
      [...known, 'assets'],
      [{ panelId: 'assets', relativeTo: 'timeline', zone: 'bottom' }],
      counterIds(),
    );
    const timelineGroup = findGroupWithPanel(reconciled, 'timeline');
    expect(timelineGroup?.panels).toEqual(['timeline']);
    expect(collectPanelIds(reconciled)).toContain('assets');
  });

  it('falls back to the root edge when the neighbour is not in the layout', () => {
    const reconciled = reconcileLayout(
      editorLayout(),
      [...known, 'assets'],
      [{ panelId: 'assets', relativeTo: 'missing', zone: 'left' }],
      counterIds(),
    );
    const root = reconciled as Extract<DockNode, { type: 'split' }>;
    expect(collectPanelIds(root.children[0])).toEqual(['assets']);
  });

  it('builds a layout from nothing on first run', () => {
    const reconciled = reconcileLayout(null, ['scene', 'properties'], [
      { panelId: 'properties', relativeTo: 'scene', zone: 'right' },
    ], counterIds());
    expect(collectPanelIds(reconciled)).toEqual(['scene', 'properties']);
  });
});

describe('zoneForPoint', () => {
  const rect = { left: 0, top: 0, width: 400, height: 400 };

  it('reads the middle as a tab drop', () => {
    expect(zoneForPoint(rect, 200, 200)).toBe('center');
  });

  it('reads each edge band as a split', () => {
    expect(zoneForPoint(rect, 10, 200)).toBe('left');
    expect(zoneForPoint(rect, 390, 200)).toBe('right');
    expect(zoneForPoint(rect, 200, 10)).toBe('top');
    expect(zoneForPoint(rect, 200, 390)).toBe('bottom');
  });

  it('picks the nearer edge in a corner', () => {
    expect(zoneForPoint(rect, 5, 30)).toBe('left');
    expect(zoneForPoint(rect, 30, 5)).toBe('top');
  });

  it('treats the tab strip as a tab drop even at the very edge', () => {
    expect(zoneForPoint(rect, 2, 4, 28)).toBe('center');
    expect(zoneForPoint(rect, 2, 40, 28)).toBe('left');
  });

  it('does not divide by zero on an unmeasured group', () => {
    expect(zoneForPoint({ left: 0, top: 0, width: 0, height: 0 }, 0, 0)).toBe('center');
  });
});

describe('previewRectFor', () => {
  const rect = { left: 100, top: 50, width: 400, height: 200 };

  it('covers the whole group for a tab drop', () => {
    expect(previewRectFor(rect, 'center')).toEqual(rect);
  });

  it('covers the half the panel would take', () => {
    expect(previewRectFor(rect, 'right')).toEqual({ left: 300, top: 50, width: 200, height: 200 });
    expect(previewRectFor(rect, 'bottom')).toEqual({ left: 100, top: 150, width: 400, height: 100 });
  });
});
