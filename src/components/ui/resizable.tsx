/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import * as ResizablePrimitive from 'react-resizable-panels';
import { cn } from '@/lib/core/utils';

// Re-export with shadcn naming convention
const ResizablePanelGroup = ({
  className,
  ...props
}: React.ComponentProps<typeof ResizablePrimitive.Group>) => (
  <ResizablePrimitive.Group
    className={cn(
      'flex h-full w-full data-[panel-group-direction=vertical]:flex-col',
      className
    )}
    {...props}
  />
);

const ResizablePanel = ResizablePrimitive.Panel;

/**
 * The draggable divider between two panels.
 *
 * The library hit-tests a separator by its own bounding box, not by any
 * pseudo-element on it, so this has to be a few pixels thick to be grabbable;
 * the hairline the user sees is drawn inside it.
 *
 * Those extra pixels are taken back with a negative margin, so the separator
 * occupies one pixel of layout and overhangs its neighbours by two on each
 * side. Letting it keep the full five would open a gutter between two panels
 * that rarely share a background — the viewport is near-black, a panel is
 * not — and the gap reads as a second and third line either side of the
 * hairline rather than as one divider.
 *
 * Orientation comes from `aria-orientation`, which the library sets to the
 * axis *perpendicular* to its group: a "horizontal" separator is the divider
 * in a vertically stacked group. Earlier versions exposed this as
 * `data-panel-group-direction`, which v4 no longer emits — a separator styled
 * for that attribute stayed 1px wide with no height in a vertical group,
 * leaving nothing to grab.
 */
const ResizableHandle = ({
  withHandle,
  className,
  ...props
}: React.ComponentProps<typeof ResizablePrimitive.Separator> & {
  withHandle?: boolean;
}) => (
  <ResizablePrimitive.Separator
    className={cn(
      'relative z-10 flex items-center justify-center bg-transparent',
      // z-10 because the following panel would otherwise paint over the half
      // of the separator that overhangs it, taking that half of the grab area
      // with it.
      'h-full w-[5px] -mx-[2px]',
      // Centred by auto margins in both axes, so the orientation variants only
      // have to swap the line's own width and height.
      'after:absolute after:inset-0 after:m-auto after:h-full after:w-px after:bg-border after:transition-colors',
      'aria-[orientation=horizontal]:h-[5px] aria-[orientation=horizontal]:w-full',
      'aria-[orientation=horizontal]:mx-0 aria-[orientation=horizontal]:-my-[2px]',
      'aria-[orientation=horizontal]:after:h-px aria-[orientation=horizontal]:after:w-full',
      // The accent belongs to the drag itself, so it is `:active` rather than
      // `:hover`: a pointer resting on a divider should not light it up, and a
      // divider left focused after a drag should not keep it.
      'active:after:bg-primary focus-visible:after:bg-primary',
      // A ring would trace the whole 5px box, drawing a line either side of the
      // hairline and turning one divider into three. Keyboard focus recolours
      // the hairline instead, which stays a single line.
      'outline-none',
      'aria-[orientation=horizontal]:[&>div]:rotate-90',
      className
    )}
    {...props}
  >
    {withHandle && (
      <div className="z-10 flex h-4 w-3 items-center justify-center rounded-sm border bg-border">
        <svg
          width="15"
          height="15"
          viewBox="0 0 15 15"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="h-2.5 w-2.5"
        >
          <path
            d="M5.5 4.625C6.12132 4.625 6.625 4.12132 6.625 3.5C6.625 2.87868 6.12132 2.375 5.5 2.375C4.87868 2.375 4.375 2.87868 4.375 3.5C4.375 4.12132 4.87868 4.625 5.5 4.625ZM9.5 4.625C10.1213 4.625 10.625 4.12132 10.625 3.5C10.625 2.87868 10.1213 2.375 9.5 2.375C8.87868 2.375 8.375 2.87868 8.375 3.5C8.375 4.12132 8.87868 4.625 9.5 4.625ZM10.625 7.5C10.625 8.12132 10.1213 8.625 9.5 8.625C8.87868 8.625 8.375 8.12132 8.375 7.5C8.375 6.87868 8.87868 6.375 9.5 6.375C10.1213 6.375 10.625 6.87868 10.625 7.5ZM5.5 8.625C6.12132 8.625 6.625 8.12132 6.625 7.5C6.625 6.87868 6.12132 6.375 5.5 6.375C4.87868 6.375 4.375 6.87868 4.375 7.5C4.375 8.12132 4.87868 8.625 5.5 8.625ZM10.625 11.5C10.625 12.1213 10.1213 12.625 9.5 12.625C8.87868 12.625 8.375 12.1213 8.375 11.5C8.375 10.8787 8.87868 10.375 9.5 10.375C10.1213 10.375 10.625 10.8787 10.625 11.5ZM5.5 12.625C6.12132 12.625 6.625 12.1213 6.625 11.5C6.625 10.8787 6.12132 10.375 5.5 10.375C4.87868 10.375 4.375 10.8787 4.375 11.5C4.375 12.1213 4.87868 12.625 5.5 12.625Z"
            fill="currentColor"
            fillRule="evenodd"
            clipRule="evenodd"
          />
        </svg>
      </div>
    )}
  </ResizablePrimitive.Separator>
);

export { ResizablePanelGroup, ResizablePanel, ResizableHandle };