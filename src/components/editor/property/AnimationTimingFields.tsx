/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { Button } from '@/components/ui/button';
import { Clock } from 'lucide-react';
import { NumberInput } from '@/components/ui/number-input';
import { Label } from '@/components/ui/label';
import { roundNum } from '../panels/propertyHelper';

import { useTimelineStore } from '@/stores/timelineStore';
import { commitNumber } from '@/lib/interaction/numericEntry';
import { MS_PER_SECOND } from '@/lib/core/constants';

export interface AnimationTimingFieldsProps {
    animDuration: number;
    setAnimDuration: (ms: number) => void;
    animDelay: number;
    setAnimDelay: (ms: number) => void;
}

/** Duration and delay for the animation being staged. */
export function AnimationTimingFields({
    animDuration,
    setAnimDuration,
    animDelay,
    setAnimDelay,
}: AnimationTimingFieldsProps) {
    return (
        <>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Duration (s)</Label>
                <NumberInput
                  type="number"
                  step="0.1"
                  value={roundNum(animDuration / 1000, 2)}
                  // Through the shared reader, which is what the card's own
                  // duration box already effectively did. Clearing this one set
                  // the staged duration to NaN — the form redisplayed NaN and
                  // the sanitiser silently substituted a second at commit, so
                  // the number on screen and the number stored were never the
                  // same. A negative did the mirror image, floored to zero.
                  onChange={e => commitNumber(e.target.value, seconds =>
                    setAnimDuration(Math.max(0, Math.round(seconds * MS_PER_SECOND))))}
                  className="h-8"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Delay (s)</Label>
                <div className="flex gap-1">
                  <NumberInput
                    type="number"
                    step="0.1"
                    value={roundNum(animDelay / 1000, 2)}
                    onChange={e => commitNumber(e.target.value, seconds =>
                      setAnimDelay(Math.max(0, Math.round(seconds * MS_PER_SECOND))))}
                    className="h-8 flex-1"
                  />
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 text-primary bg-primary/10 hover:bg-primary/20"
                    title="Set to playhead"
                    onClick={() => setAnimDelay(Math.round(useTimelineStore.getState().currentTime))}
                  >
                    <Clock className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
            </div>
        </>
    );
}
