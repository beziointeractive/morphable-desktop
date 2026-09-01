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
import { NumberInput } from '@/components/ui/number-input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { roundNum } from '../panels/propertyHelper';
import { NumericSliderField } from './NumericSliderField';
import { ColorField } from './ColorField';
import { commitNumber } from '@/lib/interaction/numericEntry';

/**
 * Value a shadow falls back to whenever it is switched on.
 *
 * Re-enabling resets rather than restoring: the switch reads as "start again
 * with a soft default shadow", which is how Figma and Lunacy
 * treat the same control. Carrying a hidden previous value forward would make
 * the same click produce a different result depending on history the user can
 * no longer see.
 */
const DEFAULT_SHADOW_BLUR = 5;

export interface ShadowSectionProps {
    props: Partial<ObjectProps>;
    handleChange: PropertyChangeHandler;
    handleBatchChange: PropertyBatchChangeHandler;
}

/** Drop shadow colour, blur and offset. */
export function ShadowSection({
    props,
    handleChange,
    handleBatchChange,
}: ShadowSectionProps) {
    return (
        <>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-medium text-muted-foreground uppercase">Shadow</h4>
                <Switch
                  checked={props.shadow || false}
                  onCheckedChange={(v) => {
                    if (v) {
                      handleBatchChange({
                        shadow: true,
                        shadowBlur: DEFAULT_SHADOW_BLUR,
                        shadowColor: props.shadowColor || '#000000',
                        shadowOffsetX: props.shadowOffsetX !== undefined ? props.shadowOffsetX : 0,
                        shadowOffsetY: props.shadowOffsetY !== undefined ? props.shadowOffsetY : 0,
                      }, DISCRETE_EDIT);
                    } else {
                      handleChange('shadow', false, DISCRETE_EDIT);
                    }
                  }}
                />
              </div>
              {props.shadow && (
                <div className="space-y-2">
                  <ColorField
                    label="Color"
                    value={props.shadowColor || '#000000'}
                    alpha={props.shadowOpacity ?? 1}
                    onAlphaChange={(a) => handleChange('shadowOpacity', a)}
                    onChange={(hex) => handleChange('shadowColor', hex)}
                  />
                  <NumericSliderField
                    label="Blur"
                    property="shadowBlur"
                    value={props.shadowBlur ?? DEFAULT_SHADOW_BLUR}
                    onChange={(v) => handleChange('shadowBlur', v)}
                    unit="px"
                    className=""
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <div className="">
                      <Label className="text-xs">Offset X</Label>
                      <NumberInput
                        type="number"
                        step="1"
                        value={props.shadowOffsetX !== undefined ? roundNum(props.shadowOffsetX, 2) : 0}
                        onChange={(e) => {
                          // A blank commits nothing, so the box keeps showing
                          // what the object holds. It used to write the panel's
                          // own mirror instead of the document — the field went
                          // empty, the object kept its offset, and the next
                          // refresh from the store put the number back.
                          commitNumber(e.target.value, v => handleChange('shadowOffsetX', v));
                        }}
                        className="h-8"
                      />
                    </div>
                    <div className="">
                      <Label className="text-xs">Offset Y</Label>
                      <NumberInput
                        type="number"
                        step="1"
                        value={props.shadowOffsetY !== undefined ? roundNum(props.shadowOffsetY, 2) : 0}
                        onChange={(e) => {
                          commitNumber(e.target.value, v => handleChange('shadowOffsetY', v));
                        }}
                        className="h-8"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
        </>
    );
}
