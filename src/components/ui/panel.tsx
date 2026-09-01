/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import * as React from "react"

import { cn } from "@/lib/core/utils"

/**
 * A docked editor panel: a fixed-height header bar over a content area that
 * takes the remaining height. These live flush inside resizable splitters, so
 * they carry no radius or shadow of their own and never pad themselves away
 * from their container.
 */
function Panel({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="panel"
      className={cn(
        "bg-panel text-panel-foreground flex h-full min-h-0 flex-col",
        className
      )}
      {...props}
    />
  )
}

/**
 * The header bar. Its height matches the timeline transport bar so the three
 * panels line up across the editor; keep them in step if either changes.
 */
function PanelHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="panel-header"
      className={cn(
        "bg-panel-header flex h-9 shrink-0 select-none items-center gap-2 border-b border-border/60 px-2",
        className
      )}
      {...props}
    />
  )
}

/** Trailing control cluster in a header, pushed to the right edge. */
function PanelAction({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="panel-action"
      className={cn("ml-auto flex shrink-0 items-center gap-0.5", className)}
      {...props}
    />
  )
}

/** Section label, styled as app chrome rather than a document heading. */
function PanelTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="panel-title"
      className={cn(
        "truncate text-[12px] font-medium uppercase",
        className
      )}
      {...props}
    />
  )
}

function PanelDescription({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="panel-description"
      className={cn("text-muted-foreground text-xs", className)}
      {...props}
    />
  )
}

/** Small count or status pill for a header, e.g. the number of scene objects. */
function PanelBadge({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="panel-badge"
      className={cn(
        "rounded-[3px] bg-muted px-1.5 py-px text-[12px] leading-4 tabular-nums text-muted-foreground",
        className
      )}
      {...props}
    />
  )
}

function PanelContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="panel-content"
      className={cn("min-h-0 flex-1 overflow-hidden", className)}
      {...props}
    />
  )
}

export {
  Panel,
  PanelHeader,
  PanelTitle,
  PanelDescription,
  PanelContent,
  PanelAction,
  PanelBadge,
}
