/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import {
  Fragment,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/core/utils';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '@/components/ui/resizable';
import { useDockStore } from '@/stores/dockStore';
import {
  collectPanelIds,
  isGroupNode,
  type DockGroupNode,
  type DockNode,
  type DockSplitNode,
} from '@/lib/dock/dockLayout';
import {
  getPanelDefinition,
  listPanelDefinitions,
  type PanelDefinition,
} from './panelRegistry';
import { DockDropOverlay } from './DockDropOverlay';
import { useDockDragEscape, useDockDragSource } from './useDockDrag';

/** Floor for any panel along its split's axis, in px. */
const DEFAULT_MIN_SIZE = 140;

/**
 * Every panel renders into a `div` created once and never replaced. The dock
 * moves that element between slots with `appendChild` instead of re-rendering
 * the panel somewhere else, so a panel keeps its scroll position, its focus
 * and — the reason this exists at all — its live Konva stage and WebGL
 * context when the user drags it to the other side of the window. React never
 * sees the move, because as far as it is concerned the portal container is
 * exactly where it always was.
 *
 * The map is never pruned, and does not need to be: it is keyed off the panel
 * registry, which is fixed at module load, so it holds one host per registered
 * panel and can never hold more. A closed panel leaves an empty detached div
 * behind on purpose — reopening it lands back in the same element, with
 * whatever the panel had in it.
 */
const DockHostContext = createContext<Map<string, HTMLDivElement> | null>(null);

function useDockHosts(definitions: readonly PanelDefinition[]): Map<string, HTMLDivElement> {
  const hostsRef = useRef<Map<string, HTMLDivElement>>(null);
  if (!hostsRef.current) hostsRef.current = new Map();

  for (const definition of definitions) {
    if (hostsRef.current.has(definition.id)) continue;
    const host = document.createElement('div');
    host.className = 'flex h-full w-full min-h-0 min-w-0 flex-col';
    host.dataset.dockPanel = definition.id;
    hostsRef.current.set(definition.id, host);
  }

  return hostsRef.current;
}

/**
 * The visible half of a panel: an empty box whose only job is to adopt the
 * panel's host element. `replaceChildren` rather than `appendChild` because
 * switching tabs reuses this slot, and the outgoing panel has to leave.
 */
function DockPanelSlot({ panelId }: { panelId: string }) {
  const hosts = useContext(DockHostContext);
  const host = hosts?.get(panelId) ?? null;

  const attach = useCallback(
    (element: HTMLDivElement | null) => {
      if (element && host) element.replaceChildren(host);
    },
    [host],
  );

  return <div ref={attach} className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" />;
}

function DockTab({
  panelId,
  active,
  onActivate,
}: {
  panelId: string;
  active: boolean;
  onActivate: () => void;
}) {
  const definition = getPanelDefinition(panelId);
  const beginDrag = useDockDragSource(panelId);
  const isDragging = useDockStore((state) => state.drag?.panelId === panelId);
  const Icon = definition?.icon;

  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      data-dock-tab={panelId}
      title={definition?.title}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(event) => {
        onActivate();
        beginDrag(event);
      }}
      className={cn(
        'relative flex cursor-grab items-center gap-1.5 px-2.5 text-[11px] font-medium',
        'transition-colors active:cursor-grabbing',
        active ? 'text-foreground' : 'text-foreground/45 hover:text-foreground/75',
        isDragging && 'opacity-40',
      )}
    >
      {Icon && <Icon className="h-3.5 w-3.5" />}
      <span className="max-w-[10rem] truncate">{definition?.title ?? panelId}</span>
      {/* Sits on the strip's bottom border rather than above it. */}
      {active && <span className="absolute inset-x-0 -bottom-px h-0.5 bg-primary" />}
    </button>
  );
}

/**
 * A group's title bar. It is the panel's header too: registered panels put
 * their own controls in `actions` instead of drawing a second header row.
 */
function DockTabStrip({ group }: { group: DockGroupNode }) {
  const activatePanel = useDockStore((state) => state.activatePanel);
  const Actions = getPanelDefinition(group.activePanel)?.actions;

  return (
    <div
      role="tablist"
      onContextMenu={(e) => e.preventDefault()}
      className="bg-panel-header flex h-9 shrink-0 select-none items-stretch border-b border-border/60 pr-1"
    >
      {group.panels.map((panelId) => (
        <DockTab
          key={panelId}
          panelId={panelId}
          active={panelId === group.activePanel}
          onActivate={() => activatePanel(panelId)}
        />
      ))}
      {Actions && (
        <div className="ml-auto flex shrink-0 items-center gap-0.5 pl-2">
          <Actions />
        </div>
      )}
    </div>
  );
}

/** The largest floor any panel in the subtree asks for. */
function minSizeFor(node: DockNode): number {
  const sizes = collectPanelIds(node).map((id) => getPanelDefinition(id)?.minSize ?? 0);
  return Math.max(DEFAULT_MIN_SIZE, ...sizes);
}

/**
 * The first-run size for a slot, from whichever of its panels declares one.
 *
 * Only groups get a size: a nested split holds the panels that were meant to
 * absorb the leftover space, and pinning it would leave nothing to flex. With
 * no answer here the library divides the group evenly, which is how three
 * columns ended up a third of the window each.
 */
function defaultSizeFor(node: DockNode): number | undefined {
  if (!isGroupNode(node)) return undefined;
  for (const panelId of node.panels) {
    const size = getPanelDefinition(panelId)?.defaultSize;
    if (size !== undefined) return size;
  }
  return undefined;
}

function DockGroupView({ group }: { group: DockGroupNode }) {
  return (
    <div
      data-dock-group={group.id}
      onContextMenu={(e) => e.preventDefault()}
      // `w-full` matters when this group *is* the whole layout — with every
      // other panel closed, the dock root is a flex row and a group that only
      // sized itself vertically collapsed to the width of its tab, leaving the
      // rest of the window empty. Inside a split the parent panel already gives
      // it a definite width, so it is a no-op there.
      className="bg-panel text-panel-foreground relative flex h-full w-full min-h-0 min-w-0 flex-col"
    >
      <DockTabStrip group={group} />
      <DockPanelSlot panelId={group.activePanel} />
    </div>
  );
}

function DockSplitView({ split }: { split: DockSplitNode }) {
  const setSizes = useDockStore((state) => state.setSizes);

  return (
    <ResizablePanelGroup
      id={split.id}
      orientation={split.orientation}
      defaultLayout={split.sizes}
      onLayoutChanged={(layout) => setSizes(split.id, layout)}
      className="min-h-0 min-w-0"
    >
      {split.children.map((child, index) => (
        <Fragment key={child.id}>
          {index > 0 && <ResizableHandle />}
          <ResizablePanel
            id={child.id}
            defaultSize={defaultSizeFor(child)}
            minSize={minSizeFor(child)}
            className="min-h-0 min-w-0"
          >
            <DockNodeView node={child} />
          </ResizablePanel>
        </Fragment>
      ))}
    </ResizablePanelGroup>
  );
}

function DockNodeView({ node }: { node: DockNode }) {
  return isGroupNode(node) ? (
    <DockGroupView group={node} />
  ) : (
    // Keyed by its children so a structural edit rebuilds the group with a
    // fresh layout rather than trying to apply the old sizes to new panels.
    // Panels themselves live in detached hosts, so nothing they own remounts.
    <DockSplitView key={node.children.map((child) => child.id).join('|')} split={node} />
  );
}

/**
 * The dockable panel area.
 *
 * Renders whatever the registry holds, in whatever arrangement the user last
 * left it. Callers pass no children and describe no layout: to add a panel,
 * register it.
 */
export function Dock({ className }: { className?: string }) {
  const layout = useDockStore((state) => state.layout);
  const rootRef = useRef<HTMLDivElement>(null);

  // The registry is filled at module load, so one read at mount is enough.
  const definitions = useMemo(() => listPanelDefinitions(), []);
  const hosts = useDockHosts(definitions);

  // A closed panel is not merely hidden: its body is unmounted, so it stops
  // subscribing to stores and running effects. Reopening rebuilds it, which is
  // the difference between closing a panel and switching away from its tab.
  const openPanelIds = useMemo(
    () => new Set(layout ? collectPanelIds(layout) : []),
    [layout],
  );

  useDockDragEscape();

  useEffect(() => {
    // Reads the layout file through the Tauri host, so the first paint has no
    // layout yet; the dock renders its chrome and fills in a tick later.
    void useDockStore.getState().hydrate();
  }, []);

  // A drag crosses whatever panels lie between the tab and the drop, and every
  // one of them would otherwise start selecting its own text on the way past.
  const isDragging = useDockStore((state) => state.drag !== null);
  useEffect(() => {
    if (!isDragging) return;
    const { body } = document;
    const previousSelect = body.style.userSelect;
    const previousCursor = body.style.cursor;
    body.style.userSelect = 'none';
    body.style.cursor = 'grabbing';
    return () => {
      body.style.userSelect = previousSelect;
      body.style.cursor = previousCursor;
    };
  }, [isDragging]);

  return (
    <DockHostContext.Provider value={hosts}>
      <div
        ref={rootRef}
        data-dock-root=""
        className={cn('relative flex min-h-0 min-w-0 flex-1', className)}
      >
        {layout && <DockNodeView node={layout} />}
        <DockDropOverlay rootRef={rootRef} />
      </div>

      {/*
        Panel bodies. They render here, once, for the lifetime of the editor
        and are portalled into their host elements; the dock only ever moves
        those hosts around. An inactive tab stays mounted for the same reason;
        a closed panel does not.
      */}
      {definitions.map((definition) => {
        const host = hosts.get(definition.id);
        if (!host || !openPanelIds.has(definition.id)) return null;
        return createPortal(
          <ErrorBoundary>
            <definition.content />
          </ErrorBoundary>,
          host,
          definition.id,
        );
      })}
    </DockHostContext.Provider>
  );
}
