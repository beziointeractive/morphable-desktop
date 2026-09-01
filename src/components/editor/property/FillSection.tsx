/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { ObjectProps, SceneObject } from '@/engine/Types';
import { DISCRETE_EDIT, type PropertyBatchChangeHandler, type PropertyChangeHandler } from './types';
import { Button } from '@/components/ui/button';
import { Grid2X2, Square, Sun } from 'lucide-react';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/core/utils';
import { NumericSliderField } from './NumericSliderField';
import { ColorField } from './ColorField';
import {
    fillPreviewBackground,
    resolveGradientEndOpacity,
    resolveGradientStartOpacity,
} from '@/lib/core/colorHelper';
import { alphaCheckerboard } from '@/lib/core/colorFormat';
import { isPaintableType } from '@/lib/animation/animCompatibility';
import { hexDigits } from '@/lib/core/colorFormat';
import { resolveFillStop } from '@/lib/core/colorHelper';

/** Normalised (0-1) anchor of a gradient inside the object bounds. */
interface GradientAnchor {
    x: number;
    y: number;
}

/** Heading style the fill popover uses for its sub-controls. */
const POPOVER_LABEL_CLASS = 'text-[10px] uppercase text-muted-foreground font-semibold';

/** The colour the trigger names, which is whichever stop the fill leads with. */
export interface FillSectionProps {
    props: Partial<ObjectProps>;
    primaryType: string;
    allSameType: boolean;
    selectedTypes: string[];
    isTextSelected: boolean;
    selectedObject: SceneObject | null;
    setActiveGradientObjId: (id: string | null) => void;
    handleChange: PropertyChangeHandler;
    handleBatchChange: PropertyBatchChangeHandler;
}

/** Solid or gradient fill, with the colour popover and its opacity. */
export function FillSection({
    props,
    primaryType,
    allSameType,
    selectedTypes,
    isTextSelected,
    selectedObject,
    setActiveGradientObjId,
    handleChange,
    handleBatchChange,
}: FillSectionProps) {
    // A text object carries both `color` and `textColor`; writing them as two
    // commands let undo revert one and leave the other, so the swatch and the
    // rendered glyphs disagreed.
    const applyFillColor = (hex: string) => {
        handleBatchChange(isTextSelected ? { color: hex, textColor: hex } : { color: hex });
    };

    /** One undo step per preset click, rather than one per endpoint. */
    const applyGradientDirection = (start: GradientAnchor, end: GradientAnchor) => {
        handleBatchChange({ gradientStart: start, gradientEnd: end }, DISCRETE_EDIT);
    };

    return (
        <>
            {((allSameType || props.color !== undefined) && primaryType !== 'svg' && primaryType !== 'video') && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold text-muted-foreground uppercase">FILL</h4>
                  <Switch
                    checked={props.colorEnabled !== false}
                    onCheckedChange={(v) => handleChange('colorEnabled', v, DISCRETE_EDIT)}
                  />
                </div>

                {props.colorEnabled !== false && (selectedTypes.every(isPaintableType)) && (
                  <div className="flex items-center justify-between pt-1">
                    <Label className="text-xs">Color</Label>

                    <Popover
                      onOpenChange={(open) => {
                        setActiveGradientObjId(open && selectedObject ? selectedObject.id : null);
                      }}
                    >
                      <PopoverTrigger asChild>
                        <button
                          type="button"
                          className="h-9 flex items-center gap-2 px-2.5 border border-border bg-accent/50 transition-colors shadow-xs group"
                        >
                          <span className="text-xs text-foreground tracking-wide uppercase">
                            {hexDigits(resolveFillStop(props))}
                          </span>
                          {/* Over a checkerboard, so a stop faded to nothing
                              reads as transparent rather than as the panel. */}
                          <div className="h-4 w-4 rounded-[3px] overflow-hidden" style={alphaCheckerboard(6)}>
                            <div
                              className="h-full w-full"
                              style={{ background: fillPreviewBackground(props) }}
                            />
                          </div>
                        </button>
                      </PopoverTrigger>
                      <PopoverContent
                        onPointerDownOutside={(e) => {
                          const target = e.target as HTMLElement;
                          if (target && (target.tagName === 'CANVAS' || target.closest('.konvajs-content') || target.closest('canvas'))) {
                            e.preventDefault();
                          }
                        }}
                        className="w-72 p-3 space-y-3 bg-popover border border-border shadow-xl rounded-lg"
                      >
                        <div className="flex bg-muted/50 p-0.5 rounded-md border border-border/50">
                          <Button
                            variant="ghost"
                            size="sm"
                            className={cn(
                              "flex-1 h-7 text-xs gap-1.5 rounded-[4px]",
                              (props.gradientType || 'solid') === 'solid' ? "bg-background text-foreground shadow-xs font-medium" : "text-muted-foreground hover:text-foreground"
                            )}
                            onClick={() => handleChange('gradientType', 'solid', DISCRETE_EDIT)}
                          >
                            <Square className="w-3.5 h-3.5" />
                            Solid
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className={cn(
                              "flex-1 h-7 text-xs gap-1.5 rounded-[4px]",
                              props.gradientType === 'linear' ? "bg-background text-foreground shadow-xs font-medium" : "text-muted-foreground hover:text-foreground"
                            )}
                            onClick={() => handleChange('gradientType', 'linear', DISCRETE_EDIT)}
                          >
                            <Grid2X2 className="w-3.5 h-3.5" />
                            Linear
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className={cn(
                              "flex-1 h-7 text-xs gap-1.5 rounded-[4px]",
                              props.gradientType === 'radial' ? "bg-background text-foreground shadow-xs font-medium" : "text-muted-foreground hover:text-foreground"
                            )}
                            onClick={() => handleChange('gradientType', 'radial', DISCRETE_EDIT)}
                          >
                            <Sun className="w-3.5 h-3.5" />
                            Radial
                          </Button>
                        </div>

                        {(props.gradientType || 'solid') === 'solid' ? (
                          <ColorField
                            label="Solid Color"
                            className="space-y-2"
                            labelClassName={POPOVER_LABEL_CLASS}
                            value={props.color || props.textColor || '#ffffff'}
                            text={props.color || props.textColor || ''}
                            placeholder={props.color === undefined && props.textColor === undefined ? 'Mixed' : ''}
                            alpha={props.colorOpacity ?? 1}
                            onAlphaChange={(a) => handleChange('colorOpacity', a)}
                            onChange={applyFillColor}
                            swatchClassName="h-8 w-12 p-0"
                            textClassName="h-8 flex-1 text-xs"
                          />
                        ) : (
                          <div className="space-y-3">
                            <div>
                              <Label className="text-[10px] uppercase text-muted-foreground font-semibold">
                                {props.gradientType === 'radial' ? 'Center Color (Color 1)' : 'Start Color (Color 1)'}
                              </Label>
                              <ColorField
                                className="pt-1"
                                value={props.gradientColor1 || props.color || props.textColor || '#ffffff'}
                                alpha={resolveGradientStartOpacity(props)}
                                onAlphaChange={(a) => handleChange('gradientColor1Opacity', a)}
                                onChange={(hex) => handleChange('gradientColor1', hex)}
                                swatchClassName="h-8 w-12 p-0"
                                textClassName="h-8 flex-1 text-xs"
                              />
                            </div>
                            <div>
                              <Label className="text-[10px] uppercase text-muted-foreground font-semibold">
                                {props.gradientType === 'radial' ? 'Outer Color (Color 2)' : 'End Color (Color 2)'}
                              </Label>
                              <ColorField
                                className="pt-1"
                                value={props.gradientColor2 || '#000000'}
                                alpha={resolveGradientEndOpacity(props)}
                                onAlphaChange={(a) => handleChange('gradientColor2Opacity', a)}
                                onChange={(hex) => handleChange('gradientColor2', hex)}
                                swatchClassName="h-8 w-12 p-0"
                                textClassName="h-8 flex-1 text-xs"
                              />
                            </div>

                            {props.gradientType === 'linear' && (
                              <div>
                                <Label className="text-[10px] uppercase text-muted-foreground font-semibold">Direction Presets</Label>
                                <div className="grid grid-cols-4 gap-1 pt-1">
                                  <Button variant="outline" size="sm" className="h-7 text-xs px-1" onClick={() => applyGradientDirection({ x: 0, y: 0.5 }, { x: 1, y: 0.5 })}>→</Button>
                                  <Button variant="outline" size="sm" className="h-7 text-xs px-1" onClick={() => applyGradientDirection({ x: 0.5, y: 0 }, { x: 0.5, y: 1 })}>↓</Button>
                                  <Button variant="outline" size="sm" className="h-7 text-xs px-1" onClick={() => applyGradientDirection({ x: 0, y: 0 }, { x: 1, y: 1 })}>↘</Button>
                                  <Button variant="outline" size="sm" className="h-7 text-xs px-1" onClick={() => applyGradientDirection({ x: 0, y: 1 }, { x: 1, y: 0 })}>↗</Button>
                                </div>
                              </div>
                            )}

                            {props.gradientType === 'radial' && (
                              <NumericSliderField
                                label="Radius"
                                value={props.radialRadius ?? 0.5}
                                onChange={(v) => handleChange('radialRadius', v)}
                                property="radialRadius"
                                displayScale={100}
                                unit="%"
                                className=""
                                labelClassName={POPOVER_LABEL_CLASS}
                                controlsClassName="flex gap-2 items-center pt-1"
                              />
                            )}
                          </div>
                        )}

                      </PopoverContent>
                    </Popover>
                  </div>
                )}
              </div>
            )}
        </>
    );
}
