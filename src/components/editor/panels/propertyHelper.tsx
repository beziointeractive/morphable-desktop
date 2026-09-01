/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { EasingPicker } from './EasingPicker';
import { cn } from '@/lib/core/utils';
import { Spline } from 'lucide-react';
import { DEFAULT_CUSTOM_EASING, type EasingName, type EasingPoints } from '@/lib/core/constants';
import { easingPointsEqual } from '@/lib/easing/easingPresets';
import { useEasingPresetStore } from '@/stores/easingPresetStore';

/**
 * Re-exported for the property panel's own sections, which all reach for it
 * here. It lives in `@/lib/utils` because it is a plain number helper with no
 * connection to properties, and importing this module for it drags the easing
 * graph and its popover into any bundle that only wanted to round a number.
 */
export { roundNum } from '@/lib/core/utils';

/**
 * The staged points as authored coordinates.
 *
 * Nothing is prepended: the start point *is* the first staged point, seeded
 * when the panel builds the path, so it is visible and draggable like the rest.
 * A commented-out prepend and the test that guarded it sat here for a long
 * time, and the test could not affect the result — both of its branches
 * returned the same points, differing only in array identity, which neither
 * caller looks at. Anyone tuning that one-unit threshold would have been
 * editing code with no output.
 *
 * `startPt` survives for the empty pick alone: an empty array is truthy where
 * the evaluator tests it, and `waypointPoint` answers an empty path with the
 * origin — a real place on the stage for the object to jump to.
 */
export const buildWaypoints = (
  pts: { x: number; y: number }[],
  startPt: { x: number; y: number },
  dx: number,
  dy: number,
) => {
  if (pts.length === 0) return [{ x: startPt.x, y: startPt.y }];
  return pts.map(p => ({ x: p.x + dx, y: p.y + dy }));
};

export interface EasingControlProps {
  easingName?: EasingName;
  customEasing?: EasingPoints;
  onChange: (updates: { easingName: EasingName; customEasing?: EasingPoints }) => void;
}

export function EasingControl({
  easingName = 'easeOutCubic',
  customEasing = DEFAULT_CUSTOM_EASING,
  onChange,
}: EasingControlProps) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [graphOpen, setGraphOpen] = useState(false);
  const presets = useEasingPresetStore((state) => state.presets);

  const points = customEasing || DEFAULT_CUSTOM_EASING;
  const isCustom = easingName === 'custom';

  // A curve chosen from a saved preset is stored as plain control points, so
  // the preset it came from is recovered by matching them. Naming it beats
  // showing every saved curve as an anonymous "Custom".
  const savedPreset = isCustom
    ? presets.find((preset) => easingPointsEqual(preset.points, points))
    : undefined;

  return (
    <div className="space-y-1">
      <Label className="text-xs">Easing</Label>
      <Popover
        open={popoverOpen}
        onOpenChange={(open) => {
          setPopoverOpen(open);
          if (!open) setGraphOpen(false);
        }}
      >
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            className="w-full h-9 justify-between px-3 text-left border-border hover:bg-accent/50"
          >
            <span className="text-xs font-semibold truncate">
              {isCustom ? savedPreset?.name ?? 'Custom' : easingName}
            </span>
            <Spline className="w-3.5 h-3.5 opacity-60 shrink-0 text-muted-foreground" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          side="left"
          align="start"
          sideOffset={8}
          className={cn(
            "w-72 p-2 focus:outline-none z-100",
            graphOpen && "!p-0 !border-0 !bg-transparent !shadow-none !w-auto"
          )}
        >
          <EasingPicker
            easingName={easingName}
            customEasing={points}
            onChange={onChange}
            onPicked={() => setPopoverOpen(false)}
            onGraphOpenChange={setGraphOpen}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}
