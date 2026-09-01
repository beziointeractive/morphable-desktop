/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useEffect, useState, type RefObject } from 'react';
import { cn } from '@/lib/core/utils';
import { useDockStore } from '@/stores/dockStore';
import { getPanelDefinition } from './panelRegistry';
import type { DockRect, DockZone } from '@/lib/dock/dockLayout';

/** Matches the accent the timeline uses for its playhead and active toggles. */
const DOCK_ACCENT = '#5297ff';

/** Size of one compass cell, in px. */
const CELL = 26;
const CELL_GAP = 3;

const ZONE_CELLS: Array<{ zone: DockZone; column: number; row: number }> = [
  { zone: 'top', column: 2, row: 1 },
  { zone: 'left', column: 1, row: 2 },
  { zone: 'center', column: 2, row: 2 },
  { zone: 'right', column: 3, row: 2 },
  { zone: 'bottom', column: 2, row: 3 },
];

/**
 * The glyph inside a compass cell: a miniature of the panel arrangement the
 * drop would produce, which reads faster than an arrow when four of the five
 * cells are otherwise identical.
 */
function ZoneGlyph({ zone }: { zone: DockZone }) {
  const fill = 'absolute bg-current';
  return (
    <span className="relative block h-3.5 w-3.5 rounded-[2px] border border-current/70">
      {zone === 'center' && <span className={cn(fill, 'inset-0')} />}
      {zone === 'left' && <span className={cn(fill, 'inset-y-0 left-0 w-1/2')} />}
      {zone === 'right' && <span className={cn(fill, 'inset-y-0 right-0 w-1/2')} />}
      {zone === 'top' && <span className={cn(fill, 'inset-x-0 top-0 h-1/2')} />}
      {zone === 'bottom' && <span className={cn(fill, 'inset-x-0 bottom-0 h-1/2')} />}
    </span>
  );
}

function DockCompass({ rect, activeZone }: { rect: DockRect; activeZone: DockZone | null }) {
  const size = CELL * 3 + CELL_GAP * 2;
  // A compass wider than the group it describes is worse than none at all.
  if (rect.width < size + 16 || rect.height < size + 16) return null;

  return (
    <div
      className="absolute grid"
      style={{
        left: rect.left + rect.width / 2 - size / 2,
        top: rect.top + rect.height / 2 - size / 2,
        width: size,
        height: size,
        gap: CELL_GAP,
        gridTemplateColumns: `repeat(3, ${CELL}px)`,
        gridTemplateRows: `repeat(3, ${CELL}px)`,
      }}
    >
      {ZONE_CELLS.map(({ zone, column, row }) => {
        const active = zone === activeZone;
        return (
          <div
            key={zone}
            className={cn(
              'flex items-center justify-center rounded-[4px] border shadow-sm transition-colors',
              active
                ? 'border-transparent text-white'
                : 'border-border/70 bg-background/90 text-foreground/45',
            )}
            style={{
              gridColumn: column,
              gridRow: row,
              backgroundColor: active ? DOCK_ACCENT : undefined,
            }}
          >
            <ZoneGlyph zone={zone} />
          </div>
        );
      })}
    </div>
  );
}

/**
 * Everything drawn on top of the dock while a panel is being dragged: the
 * region the drop would fill, the five-way compass over the group under the
 * pointer, and a label following the cursor.
 *
 * The whole layer is pointer-transparent, which is what lets the hit test
 * keep asking `elementFromPoint` what is underneath it.
 */
export function DockDropOverlay({ rootRef }: { rootRef: RefObject<HTMLElement | null> }) {
  const drag = useDockStore((state) => state.drag);
  const [origin, setOrigin] = useState({ left: 0, top: 0 });

  // Rects arrive in viewport space; the overlay is positioned inside the dock,
  // so it has to know where the dock itself starts. Measured per drag because
  // the toolbar above it can change height between drags.
  useEffect(() => {
    if (!drag || !rootRef.current) return;
    const rect = rootRef.current.getBoundingClientRect();
    setOrigin({ left: rect.left, top: rect.top });
  }, [drag !== null, rootRef]);

  if (!drag) return null;

  const definition = getPanelDefinition(drag.panelId);
  const local = (rect: DockRect) => ({
    left: rect.left - origin.left,
    top: rect.top - origin.top,
    width: rect.width,
    height: rect.height,
  });

  return (
    <div className="pointer-events-none absolute inset-0 z-50">
      {drag.preview && (
        <div
          className="absolute rounded-[3px] border-2 transition-[left,top,width,height] duration-100"
          style={{
            ...local(drag.preview),
            borderColor: DOCK_ACCENT,
            backgroundColor: `${DOCK_ACCENT}26`,
          }}
        />
      )}

      {drag.hovered && (
        <DockCompass rect={local(drag.hovered)} activeZone={drag.target?.zone ?? null} />
      )}

      <div
        className={cn(
          'absolute flex items-center gap-1.5 rounded-[4px] border border-border/70 bg-popover px-2 py-1',
          'text-[11px] font-medium text-popover-foreground shadow-md',
          !drag.target && 'opacity-50',
        )}
        style={{ left: drag.pointer.x - origin.left + 12, top: drag.pointer.y - origin.top + 12 }}
      >
        {definition?.icon && <definition.icon className="h-3.5 w-3.5" />}
        {definition?.title ?? drag.panelId}
      </div>
    </div>
  );
}
