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
import { Switch } from '@/components/ui/switch';
import { NumericSliderField } from './NumericSliderField';
import { ColorField } from './ColorField';

/** Width the stroke slider rests at while the artwork's own width is in force. */
const DEFAULT_SVG_STROKE_WIDTH = 1.5;

export interface SvgAttributesSectionProps {
    props: Partial<ObjectProps>;
    primaryType: string;
    allSameType: boolean;
    handleBatchChange: PropertyBatchChangeHandler;
}

/** Overrides painted inside SVG artwork, distinct from the object stroke. */
export function SvgAttributesSection({
    props,
    primaryType,
    allSameType,
    handleBatchChange,
}: SvgAttributesSectionProps) {
    return (
        <>
            {/* SVG Attributes — paint inside the artwork itself. Distinct from the
                Stroke section below, which borders the object's bounding box. */}
            {allSameType && primaryType === 'svg' && (
              <>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-medium text-muted-foreground uppercase">SVG Attributes</h4>
                    <Switch
                      checked={props.svgOverride || false}
                      onCheckedChange={(v) => {
                        if (v) {
                          handleBatchChange({ svgOverride: true }, DISCRETE_EDIT);
                        } else {
                          // Clear every override so the artwork returns to how it was authored
                          handleBatchChange({
                            svgOverride: false,
                            svgFill: undefined,
                            svgFillOpacity: undefined,
                            svgStroke: undefined,
                            svgStrokeOpacity: undefined,
                            svgStrokeWidth: undefined,
                          }, DISCRETE_EDIT);
                        }
                      }}
                    />
                  </div>
                  {props.svgOverride && (
                    <div className="space-y-2">
                      <ColorField
                        label="Fill"
                        className="space-y-1"
                        value={props.svgFill || '#000000'}
                        text={props.svgFill || ''}
                        placeholder="Original"
                        alpha={props.svgFillOpacity ?? 1}
                        onAlphaChange={(a) => handleBatchChange({ svgFillOpacity: a })}
                        onChange={(hex) => handleBatchChange({ svgFill: hex })}
                        onClear={() => handleBatchChange({ svgFill: undefined })}
                      />

                      <ColorField
                        label="Stroke"
                        className="space-y-1"
                        value={props.svgStroke || '#000000'}
                        text={props.svgStroke || ''}
                        placeholder="Original"
                        alpha={props.svgStrokeOpacity ?? 1}
                        onAlphaChange={(a) => handleBatchChange({ svgStrokeOpacity: a })}
                        onChange={(hex) => handleBatchChange({ svgStroke: hex })}
                        onClear={() => handleBatchChange({ svgStroke: undefined })}
                      />

                      <NumericSliderField
                        label="Stroke Width"
                        value={props.svgStrokeWidth ?? DEFAULT_SVG_STROKE_WIDTH}
                        isMixed={props.svgStrokeWidth === undefined}
                        mixedLabel="Original"
                        onChange={(v) => handleBatchChange({ svgStrokeWidth: v })}
                        min={0}
                        max={50}
                        step={0.5}
                        unit="px"
                        inputMax={100}
                      />
                    </div>
                  )}
                </div>
              </>
            )}
        </>
    );
}
