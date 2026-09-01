/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { ObjectProps } from '@/engine/Types';
import { DISCRETE_EDIT, type PropertyBatchChangeHandler, type PropertyChangeHandler } from './types';
import { AssetManagment } from '../assets/AssetManagment';
import { NumberInput } from '@/components/ui/number-input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { roundNum } from '../panels/propertyHelper';
import { NumericSliderField } from './NumericSliderField';
import { commitNumber, readNumericEntry } from '@/lib/interaction/numericEntry';

export interface AudioSectionProps {
    props: Partial<ObjectProps>;
    allSameType: boolean;
    handleChange: PropertyChangeHandler;
    handleBatchChange: PropertyBatchChangeHandler;
    handleMediaStartOffsetChange: (rawValue: number) => void;
}

/** Playback controls for a standalone audio clip. */
export function AudioSection({
    props,
    allSameType,
    handleChange,
    handleBatchChange,
    handleMediaStartOffsetChange,
}: AudioSectionProps) {
    return (
        <>
            <div className="space-y-4">
              {allSameType && (
                <div className="space-y-2">
                  <h4 className="text-xs font-medium text-muted-foreground uppercase">
                    Audio File
                  </h4>
                  <AssetManagment assetUrl={props.src as string} assetType="audio" />
                </div>
              )}

              <NumericSliderField
                id="volume"
                label="Volume"
                value={props.volume ?? 1}
                onChange={(v) => handleChange('volume', v)}
                property="volume"
                unit="%"
                className="space-y-1 pt-2"
              />
              <div className="flex items-center justify-between pt-2">
                <Label htmlFor="mute" className="text-xs">Mute</Label>
                <Switch
                  id="mute"
                  checked={props.muted || false}
                  onCheckedChange={(value) => handleChange('muted', value, DISCRETE_EDIT)}
                />
              </div>
              <div className="space-y-1 pt-2">
                <Label htmlFor="audioDelay" className="text-xs">Start Delay (s)</Label>
                <NumberInput
                  id="audioDelay"
                  type="number"
                  step="0.1"
                  min="0"
                  value={props.mediaDelay !== undefined ? roundNum(props.mediaDelay, 2) : (props.audioDelay !== undefined ? roundNum(props.audioDelay, 2) : 0)}
                  onChange={(e) => {
                    commitNumber(e.target.value, seconds =>
                      handleBatchChange({ mediaDelay: seconds, audioDelay: seconds }), { property: 'mediaDelay' });
                  }}
                  className="h-8 text-xs"
                />
              </div>

              <div className="space-y-1 pt-2">
                <Label htmlFor="audioStopAt" className="text-xs">Stop Timestamp (s)</Label>
                <NumberInput
                  id="audioStopAt"
                  type="number"
                  step="0.1"
                  min="0"
                  value={(props.mediaStopAt !== undefined && props.mediaStopAt !== null) ? roundNum(props.mediaStopAt, 2) : ((props.audioStopAt !== undefined && props.audioStopAt !== null) ? roundNum(props.audioStopAt, 2) : '')}
                  placeholder="Full duration"
                  onChange={(e) => {
                    // One of the two boxes where a cleared field means
                    // something: no stop timestamp is "play to the end", which
                    // the placeholder says. Everywhere else a blank is a
                    // half-typed number and commits nothing.
                    const entry = readNumericEntry(e.target.value, { onBlank: 'unset' });
                    if (entry.kind === 'value') {
                      handleBatchChange({ mediaStopAt: entry.value, audioStopAt: entry.value });
                    } else if (entry.kind === 'unset') {
                      handleBatchChange({ mediaStopAt: undefined, audioStopAt: undefined });
                    }
                  }}
                  className="h-8 text-xs"
                />
              </div>

              <div className="space-y-1 pt-2">
                <Label htmlFor="mediaStartOffset" className="text-xs">Start Offset (s)</Label>
                <NumberInput
                  id="mediaStartOffset"
                  type="number"
                  step="0.1"
                  min="0"
                  value={props.mediaStartOffset !== undefined ? roundNum(props.mediaStartOffset, 2) : 0}
                  onChange={(e) => {
                    commitNumber(e.target.value, handleMediaStartOffsetChange, { property: 'mediaStartOffset' });
                  }}
                  className="h-8 text-xs"
                />
              </div>
            </div>
        </>
    );
}
