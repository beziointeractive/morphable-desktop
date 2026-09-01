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
import { DISCRETE_EDIT, type PropertyBatchChangeHandler } from './types';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { isBackdropBlurEnabled, getActiveBackdropBlur, isBlurEnabled, getActiveBlur } from '@/lib/core/blurHelper';

import { NumericSliderField } from './NumericSliderField';

/**
 * Value a blur falls back to whenever it is switched on.
 *
 * Re-enabling resets rather than restoring: the switch reads as "start again
 * with a fresh blur", which is how Figma and Lunacy
 * treat the same control. Carrying a hidden previous value forward would make
 * the same click produce a different result depending on history the user can
 * no longer see.
 */
const DEFAULT_BLUR_AMOUNT = 20;

export interface BlurSectionProps {
    props: Partial<ObjectProps>;
    primaryType: string;
    handleBatchChange: PropertyBatchChangeHandler;
}

/** Object blur and background (backdrop) blur toggles and amounts. */
export function BlurSection({
    props,
    primaryType,
    handleBatchChange,
}: BlurSectionProps) {
    return (
        <>
            {(primaryType as string) !== 'audio' && (
              <>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-medium text-muted-foreground uppercase">Object Blur</h4>
                    <Switch
                      checked={isBlurEnabled(props)}
                      onCheckedChange={(v) => {
                        handleBatchChange({
                          blurEnabled: v,
                          ...(v ? { blur: DEFAULT_BLUR_AMOUNT } : {})
                        }, DISCRETE_EDIT);
                      }}
                    />
                  </div>
                  {isBlurEnabled(props) && (
                    <NumericSliderField
                      id="blur"
                      label="Blur Amount (%)"
                      value={getActiveBlur(props)}
                      onChange={(v) => handleBatchChange({ blur: v, blurEnabled: true })}
                      property="blur"
                      unit="%"
                    />
                  )}
                </div>

                <Separator className="my-4" />

                {(primaryType as string) !== 'video' && (
                  <>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <h4 className="text-xs font-medium text-muted-foreground uppercase">Background Blur</h4>
                        <Switch
                          checked={isBackdropBlurEnabled(props)}
                          onCheckedChange={(v) => {
                            handleBatchChange({
                              backdropBlurEnabled: v,
                              bgBlurEnabled: v,
                              backgroundBlurEnabled: v,
                              ...(v ? {
                                backdropBlur: DEFAULT_BLUR_AMOUNT,
                                bgBlur: DEFAULT_BLUR_AMOUNT,
                                backgroundBlur: DEFAULT_BLUR_AMOUNT
                              } : {})
                            }, DISCRETE_EDIT);
                          }}
                        />
                      </div>
                      {isBackdropBlurEnabled(props) && (
                        <NumericSliderField
                          id="backdropBlur"
                          label="Blur Amount (%)"
                          value={getActiveBackdropBlur(props)}
                          onChange={(v) => handleBatchChange({
                            backdropBlur: v,
                            bgBlur: v,
                            backgroundBlur: v,
                            backdropBlurEnabled: true,
                            bgBlurEnabled: true,
                            backgroundBlurEnabled: true,
                          })}
                          property="backdropBlur"
                          unit="%"
                        />
                      )}
                    </div>
                  </>
                )}
              </>
            )}
        </>
    );
}
