/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { ObjectPropValue, StagedPoint } from './types';
import type { ObjectProps, PathOrientation, TAnimationType } from '@/engine/Types';
import { Button } from '@/components/ui/button';
import { NumberInput } from '@/components/ui/number-input';
import { Label } from '@/components/ui/label';
import { Plus, Trash2 } from 'lucide-react';
import { Separator } from '@/components/ui/separator';
import { isCompoundPathAnimType } from '@/lib/animation/pathAnimTypes';
import { roundNum } from '../panels/propertyHelper';
import { MotionBlurFields } from './MotionBlurFields';
import { NumericSliderField } from './NumericSliderField';
import { OrientationSelect } from './OrientationSelect';
import { hasCornerRadius } from '@/lib/animation/animCompatibility';
import { commitNumber } from '@/lib/interaction/numericEntry';

/** The staging form reads back in tabular figures so the digits do not jump. */
const STAGED_READOUT_CLASS = 'text-xs tabular-nums';

export interface AnimationPathFieldsProps {
    stagedAnimType: TAnimationType;
    primaryType: string;
    stagedPoints: StagedPoint[];
    setStagedPoints: (points: StagedPoint[]) => void;
    updateStagedPoint: (index: number, x: number, y: number) => void;
    removeStagedPoint: (index: number) => void;
    stagedProps: Partial<ObjectProps>;
    updateStagedProp: (key: keyof ObjectProps, value: ObjectPropValue) => void;
    stagedOrientation: PathOrientation;
    setStagedOrientation: (orientation: PathOrientation) => void;
    stagedMotionBlur: boolean;
    setStagedMotionBlur: (enabled: boolean) => void;
    stagedMotionBlurIntensity: number;
    setStagedMotionBlurIntensity: (intensity: number) => void;
}

/** Waypoint, bezier and direct-target coordinates for a motion animation. */
export function AnimationPathFields({
    stagedAnimType,
    primaryType,
    stagedPoints,
    setStagedPoints,
    updateStagedPoint,
    removeStagedPoint,
    stagedProps,
    updateStagedProp,
    stagedOrientation,
    setStagedOrientation,
    stagedMotionBlur,
    setStagedMotionBlur,
    stagedMotionBlurIntensity,
    setStagedMotionBlurIntensity,
}: AnimationPathFieldsProps) {
    return (
        <>
            {(stagedAnimType === 'waypoints' || stagedAnimType === 'bezier' || stagedAnimType === 'direct') && (
              <div className="space-y-2">
                <h4 className="text-xs uppercase text-muted-foreground flex items-center gap-1">
                  Target Transform
                </h4>
                {stagedAnimType === 'direct' && (
                  <div className="grid grid-cols-2 gap-2">
                    <div className="relative">
                      <Label htmlFor="x" className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-white pointer-events-none bg-[#ff5252] w-5 h-5 flex items-center justify-center rounded-[1px]">
                        X
                      </Label>
                      <NumberInput
                        type="number"
                        step="1"
                        value={roundNum(stagedPoints[0]?.x || 0, 2)}
                        onChange={e => commitNumber(e.target.value, x => updateStagedPoint(0, Math.round(x), Math.round(stagedPoints[0]?.y || 0)))}
                        className="h-8 pl-7"
                      />
                    </div>
                    <div className="relative">
                      <Label htmlFor="y" className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-white pointer-events-none bg-[#4caf50] w-5 h-5 flex items-center justify-center rounded-[1px]">
                        Y
                      </Label>
                      <NumberInput
                        type="number"
                        step="1"
                        value={roundNum(stagedPoints[0]?.y || 0, 2)}
                        onChange={e => commitNumber(e.target.value, y => updateStagedPoint(0, Math.round(stagedPoints[0]?.x || 0), Math.round(y)))}
                        className="h-8 pl-7"
                      />
                    </div>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <div className="relative">
                      <Label htmlFor="width" className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-[#e5e2e1] pointer-events-none bg-[#353535] w-5 h-5 flex items-center justify-center rounded-[1px]">
                        W
                      </Label>
                      <NumberInput
                        type="number"
                        step="1"
                        value={roundNum(stagedProps.width || 0, 2)}
                        onChange={e => commitNumber(e.target.value, v => updateStagedProp('width', Math.round(v)))}
                        className="h-8 pl-7"
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="relative">
                      <Label htmlFor="height" className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-[#e5e2e1] pointer-events-none bg-[#353535] w-5 h-5 flex items-center justify-center rounded-[1px]">
                        H
                      </Label>
                      <NumberInput
                        type="number"
                        step="1"
                        value={roundNum(stagedProps.height || 0, 2)}
                        onChange={e => commitNumber(e.target.value, v => updateStagedProp('height', Math.round(v)))}
                        className="h-8 pl-7"
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-3 pt-1">
                  <NumericSliderField
                    label="Rotate"
                    value={stagedProps.rotate ?? 0}
                    onChange={(v) => updateStagedProp('rotate', v)}
                    min={-360}
                    max={360}
                    step={1}
                    unit="°"
                    readoutClassName={STAGED_READOUT_CLASS}
                  />

                  <NumericSliderField
                    label="Scale"
                    property="scale"
                    value={stagedProps.scale || 1}
                    onChange={(v) => updateStagedProp('scale', v)}
                    unit="x"
                    readoutClassName={STAGED_READOUT_CLASS}
                  />
                  <NumericSliderField
                    label="Opacity"
                    value={stagedProps.opacity ?? 1}
                    onChange={(v) => updateStagedProp('opacity', v)}
                    min={0}
                    max={1}
                    step={0.01}
                    displayScale={100}
                    clamp
                    unit="%"
                    readoutClassName={STAGED_READOUT_CLASS}
                  />

                  <div className="grid grid-cols-2 gap-3">
                    <NumericSliderField
                      label="Skew X"
                      property="skewX"
                      value={stagedProps.skewX ?? 0}
                      onChange={(v) => updateStagedProp('skewX', v)}
                      unit="°"
                      readoutClassName={STAGED_READOUT_CLASS}
                    />
                    <NumericSliderField
                      label="Skew Y"
                      property="skewY"
                      value={stagedProps.skewY ?? 0}
                      onChange={(v) => updateStagedProp('skewY', v)}
                      unit="°"
                      readoutClassName={STAGED_READOUT_CLASS}
                    />
                  </div>

                  {hasCornerRadius(primaryType) && (
                    <NumericSliderField
                      label="Corner Radius"
                      property="cornerRadius"
                      value={stagedProps.cornerRadius ?? 0}
                      onChange={(v) => updateStagedProp('cornerRadius', v)}
                      unit="px"
                      readoutClassName={STAGED_READOUT_CLASS}
                    />
                  )}

                  <Separator className="my-4" />
                </div>
              </div>
            )}

            {(stagedAnimType === 'waypoints' || stagedAnimType === 'bezier') && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs uppercase text-muted-foreground">Path Points</h4>
                  {(stagedAnimType === 'waypoints' || stagedPoints.length < 4) && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-5 w-5"
                      onClick={() => setStagedPoints([...stagedPoints, { x: (stagedPoints[stagedPoints.length - 1]?.x || 0) + 100, y: (stagedPoints[stagedPoints.length - 1]?.y || 0) + 100 }])}
                    >
                      <Plus className="w-3 h-3" />
                    </Button>
                  )}
                </div>
                <div className="max-h-48 overflow-y-auto styled-scrollbar">
                  <div className="space-y-2 pr-1">
                    {stagedPoints.map((pw, i) => (
                      <div key={i} className="flex gap-1 items-center">
                        <span className="text-xs tabular-nums opacity-50 w-3">{i + 1}</span>
                        <div className="relative">
                          <Label className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-white bg-[#ff5252] w-5 h-5 flex items-center justify-center rounded-[1px]">X</Label>
                          <NumberInput
                            type="number"
                            step="1"
                            value={roundNum(pw.x, 2)}
                            onChange={e => commitNumber(e.target.value, x => updateStagedPoint(i, Math.round(x), Math.round(pw.y)))}
                            className="h-8 pl-8 text-xs"
                          />
                        </div>
                        <div className="relative">
                          <Label className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-white bg-[#4caf50] w-5 h-5 flex items-center justify-center rounded-[1px]">Y</Label>
                          <NumberInput
                            type="number"
                            step="1"
                            value={roundNum(pw.y, 2)}
                            onChange={e => commitNumber(e.target.value, y => updateStagedPoint(i, Math.round(pw.x), Math.round(y)))}
                            className="h-8 pl-8 text-xs"
                          />
                        </div>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-destructive hover:text-destructive hover:bg-destructive/10"
                          onClick={() => removeStagedPoint(i)}
                        >
                          <Trash2 className="w-3 h-3" />
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Below the geometry, because these describe how the object behaves
                along a journey the fields above have already laid out. A `move`
                is edited by its own form and places these itself. */}
            {isCompoundPathAnimType(stagedAnimType) && (
              <div className="space-y-3 pt-1">
                <OrientationSelect value={stagedOrientation} onChange={setStagedOrientation} />
                <MotionBlurFields
                    enabled={stagedMotionBlur}
                    intensity={stagedMotionBlurIntensity}
                    onEnabledChange={setStagedMotionBlur}
                    onIntensityChange={setStagedMotionBlurIntensity}
                />
              </div>
            )}
        </>
    );
}
