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
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { NumericSliderField } from './NumericSliderField';
import { ColorField } from './ColorField';

/**
 * Value a stroke falls back to whenever it is switched on.
 *
 * Re-enabling resets rather than restoring: the switch reads as "start again
 * with a hairline", which is how Figma and Lunacy
 * treat the same control. Carrying a hidden previous value forward would make
 * the same click produce a different result depending on history the user can
 * no longer see.
 */
const DEFAULT_STROKE_WIDTH = 1;

export interface StrokeSectionProps {
    props: Partial<ObjectProps>;
    primaryType: string;
    allSameType: boolean;
    handleChange: PropertyChangeHandler;
    handleBatchChange: PropertyBatchChangeHandler;
}

/** Outline drawn around the object bounds. */
export function StrokeSection({
    props,
    primaryType,
    allSameType,
    handleChange,
    handleBatchChange,
}: StrokeSectionProps) {
    return (
        <>
            {allSameType && primaryType !== 'svg' && (
              <>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-medium text-muted-foreground uppercase">Stroke</h4>
                    <Switch
                      checked={props.stroke || false}
                      onCheckedChange={(v) => {
                        if (v) {
                          handleBatchChange({
                            stroke: true,
                            strokeWidth: DEFAULT_STROKE_WIDTH,
                            strokeColor: props.strokeColor || '#000000',
                            strokeOpacity: props.strokeOpacity !== undefined ? props.strokeOpacity : 1,
                          }, DISCRETE_EDIT);
                        } else {
                          handleChange('stroke', false, DISCRETE_EDIT);
                        }
                      }}
                    />
                  </div>
                  {props.stroke && (
                    <div className="space-y-2">
                      <ColorField
                        label="Color"
                        value={props.strokeColor || '#000000'}
                        alpha={props.strokeOpacity ?? 1}
                        onAlphaChange={(a) => handleChange('strokeOpacity', a)}
                        onChange={(hex) => handleChange('strokeColor', hex)}
                      />
                      <NumericSliderField
                        label="Width"
                        property="strokeWidth"
                        value={props.strokeWidth ?? DEFAULT_STROKE_WIDTH}
                        onChange={(v) => handleChange('strokeWidth', v)}
                        unit="px"
                        className=""
                      />
                    </div>
                  )}
                </div>

                <Separator className="my-4" />
              </>
            )}
        </>
    );
}
