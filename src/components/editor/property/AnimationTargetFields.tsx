/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { ObjectPathSpec, ObjectProps, PathOrientation, SceneObject, TAnimationType } from '@/engine/Types';
import type { MoveSubType } from '@/stores/editorStore';
import { NumericSliderField } from './NumericSliderField';
import { RotationAxisFields } from './RotationAxisFields';
import type { ObjectPropValue, StagedPoint } from './types';
import type { PropertyAnimProps } from './animationDefaults';
import { Button } from '@/components/ui/button';
import { Grid2X2, MoveRight, Plus, Route, Shapes, Spline, Square, Sun, Trash2 } from 'lucide-react';
import { NumberInput } from '@/components/ui/number-input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/core/utils';
import { roundNum } from '../panels/propertyHelper';
import { ColorField } from './ColorField';
import { ObjectPathFields } from './ObjectPathFields';
import { MotionBlurFields } from './MotionBlurFields';
import { OrientationSelect } from './OrientationSelect';
import { BEZIER_CONTROL_POINTS } from '@/lib/core/constants';
import { commitNumber } from '@/lib/interaction/numericEntry';
import { hexDigits } from '@/lib/core/colorFormat';
import { fillPreviewBackground } from '@/lib/core/colorHelper';

export interface AnimationTargetFieldsProps {
    stagedAnimType: TAnimationType;
    props: Partial<ObjectProps>;
    selectedObject: SceneObject | null;
    hasCustomStartOverride: boolean;
    propertyAnimProps: PropertyAnimProps;
    updatePropertyAnimProp: <K extends keyof PropertyAnimProps>(key: K, value: PropertyAnimProps[K]) => void;
    moveSubType: MoveSubType;
    setMoveSubType: (subType: MoveSubType) => void;
    stagedObjectPath: ObjectPathSpec | null;
    setStagedObjectPath: (spec: ObjectPathSpec | null) => void;
    stagedOrientation: PathOrientation;
    setStagedOrientation: (orientation: PathOrientation) => void;
    stagedMotionBlur: boolean;
    setStagedMotionBlur: (enabled: boolean) => void;
    stagedMotionBlurIntensity: number;
    setStagedMotionBlurIntensity: (intensity: number) => void;
    stagedPoints: StagedPoint[];
    setStagedPoints: (points: StagedPoint[]) => void;
    updateStagedPoint: (index: number, x: number, y: number) => void;
    removeStagedPoint: (index: number) => void;
    stagedProps: Partial<ObjectProps>;
    updateStagedProp: (key: keyof ObjectProps, value: ObjectPropValue) => void;
    setActiveGradientObjId: (id: string | null) => void;
}

/** The from/to form for whichever property animation is staged. */
export function AnimationTargetFields({
    stagedAnimType,
    props,
    selectedObject,
    hasCustomStartOverride,
    propertyAnimProps,
    updatePropertyAnimProp,
    moveSubType,
    setMoveSubType,
    stagedObjectPath,
    setStagedObjectPath,
    stagedOrientation,
    setStagedOrientation,
    stagedMotionBlur,
    setStagedMotionBlur,
    stagedMotionBlurIntensity,
    setStagedMotionBlurIntensity,
    stagedPoints,
    setStagedPoints,
    updateStagedPoint,
    removeStagedPoint,
    stagedProps,
    updateStagedProp,
    setActiveGradientObjId,
}: AnimationTargetFieldsProps) {
    return (
        <>
            {stagedAnimType === 'videoFreeze' && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label className="text-xs"> {stagedProps.videoFreezeTime === -1 ? 'Unfreeze Video' : 'Freeze Video'}</Label>
                  <div className="flex items-center gap-2">
                    <Switch
                      checked={stagedProps.videoFreezeTime !== -1}
                      onCheckedChange={(checked) => updateStagedProp('videoFreezeTime', checked ? undefined : -1)}
                    />
                  </div>
                </div>
              </div>
            )}

            {stagedAnimType === 'scale' && (
              <div className="space-y-4">
                {hasCustomStartOverride && (
                  <NumericSliderField
                      label="Initial Scale"
                      property="scale"
                      value={propertyAnimProps.fromScale}
                      onChange={(v) => updatePropertyAnimProp('fromScale', v)}
                      unit="x"
                  />
                )}
                <NumericSliderField
                    label="Target Scale"
                    property="scale"
                    value={propertyAnimProps.toScale}
                    onChange={(v) => updatePropertyAnimProp('toScale', v)}
                    unit="x"
                />
              </div>
            )}

            {stagedAnimType === 'rotate' && (
              <div className="space-y-4">
                {hasCustomStartOverride && (
                  <NumericSliderField
                      label="Initial Rotation"
                      value={propertyAnimProps.fromRotate}
                      onChange={(v) => updatePropertyAnimProp('fromRotate', v)}
                      min={-360}
                      max={360}
                      step={1}
                      unit="°"
                  />
                )}
                <NumericSliderField
                    label="Target Rotation"
                    value={propertyAnimProps.toRotate}
                    onChange={(v) => updatePropertyAnimProp('toRotate', v)}
                    min={-360}
                    max={360}
                    step={1}
                    unit="°"
                />
              </div>
            )}

            {stagedAnimType === 'move' && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label className="text-xs uppercase text-muted-foreground">Movement Type</Label>
                  <Select
                    value={moveSubType}
                    onValueChange={(value: string) => {
                      const v = value as MoveSubType;
                      setMoveSubType(v);
                      const startX = props.x || 0;
                      const startY = props.y || 0;
                      if (v === 'direct') {
                        if (stagedPoints.length > 1) {
                          setStagedPoints([stagedPoints[stagedPoints.length - 1]]);
                        } else if (stagedPoints.length === 0) {
                          setStagedPoints([{ x: startX + 200, y: startY + 200 }]);
                        }
                      } else if (v === 'waypoints') {
                        if (stagedPoints.length === 0) {
                          setStagedPoints([
                            { x: startX, y: startY },
                            { x: startX + 150, y: startY + 150 },
                            { x: startX + 300, y: startY + 300 },
                          ]);
                        } else if (stagedPoints.length === 1) {
                          setStagedPoints([
                            { x: startX, y: startY },
                            { x: startX + 150, y: startY + 150 },
                            { x: startX + 300, y: startY + 300 },
                          ]);
                        }
                      } else if (v === 'bezier') {
                        // A curve needs four control points, so anything with
                        // fewer is seeded from scratch — the two cases were
                        // written out separately and identically, which is how
                        // one of them could have been wrong without the other.
                        //
                        // From `startY`, not `startX`. Seeding the vertical
                        // component from the horizontal one put the curve at
                        // y = 400..700 for an object sitting at (400, 50), so a
                        // bezier switched on from here started somewhere the
                        // object had never been. The panel-open path always
                        // used `startY` and the two disagreed.
                        if (stagedPoints.length < BEZIER_CONTROL_POINTS) {
                          setStagedPoints([
                            { x: startX, y: startY },
                            { x: startX + 100, y: startY + 100 },
                            { x: startX + 200, y: startY + 200 },
                            { x: startX + 300, y: startY + 300 }
                          ]);
                        }
                      }
                    }}
                  >
                    <SelectTrigger className="h-9 w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="max-h-80 overflow-y-auto" position="popper" sideOffset={4}>
                      <SelectItem value="direct">
                        <div className="flex items-center gap-2">
                          <MoveRight className="w-4 h-4 text-blue-500" />
                          <span>Direct (Line)</span>
                        </div>
                      </SelectItem>
                      <SelectItem value="waypoints">
                        <div className="flex items-center gap-2">
                          <Route className="w-4 h-4 text-emerald-500" />
                          <span>Waypoints (Path)</span>
                        </div>
                      </SelectItem>
                      <SelectItem value="bezier">
                        <div className="flex items-center gap-2">
                          <Spline className="w-4 h-4 text-amber-500" />
                          <span>Bezier (Curve)</span>
                        </div>
                      </SelectItem>
                      <SelectItem value="objectPath">
                        <div className="flex items-center gap-2">
                          <Shapes className="w-4 h-4 text-violet-500" />
                          <span>Object Path</span>
                        </div>
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {moveSubType === 'direct' && (
                  <div className="space-y-4">
                    {hasCustomStartOverride && (
                      <div className="space-y-2">
                        <Label className="text-xs uppercase text-muted-foreground">Initial Position</Label>
                        <div className="grid grid-cols-2 gap-2">
                          <div className="relative">
                            <Label className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-white bg-slate-500 w-5 h-5 flex items-center justify-center rounded-[1px]">X</Label>
                            <NumberInput
                              type="number" value={roundNum(propertyAnimProps.fromX, 2)}
                              onChange={e => commitNumber(e.target.value, v => updatePropertyAnimProp('fromX', v))}
                              className="h-8 pl-7 text-xs"
                            />
                          </div>
                          <div className="relative">
                            <Label className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-white bg-slate-500 w-5 h-5 flex items-center justify-center rounded-[1px]">Y</Label>
                            <NumberInput
                              type="number" value={roundNum(propertyAnimProps.fromY, 2)}
                              onChange={e => commitNumber(e.target.value, v => updatePropertyAnimProp('fromY', v))}
                              className="h-8 pl-7 text-xs"
                            />
                          </div>
                        </div>
                      </div>
                    )}
                    <div className="space-y-2">
                      <Label className="text-xs uppercase text-muted-foreground">Target Position</Label>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="relative">
                          <Label className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-white bg-[#ff5252] w-5 h-5 flex items-center justify-center rounded-[1px]">X</Label>
                          <NumberInput
                            type="number" value={roundNum(stagedPoints[0]?.x || 0, 2)}
                            onChange={e => commitNumber(e.target.value, x => updateStagedPoint(0, x, stagedPoints[0]?.y || 0))}
                            className="h-8 pl-7 text-xs"
                          />
                        </div>
                        <div className="relative">
                          <Label className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-white bg-[#4caf50] w-5 h-5 flex items-center justify-center rounded-[1px]">Y</Label>
                          <NumberInput
                            type="number" value={roundNum(stagedPoints[0]?.y || 0, 2)}
                            onChange={e => commitNumber(e.target.value, y => updateStagedPoint(0, stagedPoints[0]?.x || 0, y))}
                            className="h-8 pl-7 text-xs"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {(moveSubType === 'waypoints' || moveSubType === 'bezier') && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs uppercase text-muted-foreground">Path Points</h4>
                      {(moveSubType === 'waypoints' || stagedPoints.length < 4) && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-5 w-5"
                          onClick={() => {
                            const startX = props.x || 0;
                            const startY = props.y || 0;
                            if (stagedPoints.length === 0) {
                              setStagedPoints([{ x: startX, y: startY }])
                            } else if (stagedPoints.length >= 1) {
                              setStagedPoints([
                                ...stagedPoints,
                                { x: (stagedPoints[stagedPoints.length - 1]?.x) + 150, y: (stagedPoints[stagedPoints.length - 1]?.y) + 150 }
                              ]);
                            }
                          }
                          }
                        >
                          <Plus className="w-3 h-3" />
                        </Button>
                      )}
                    </div>
                    <div className="max-h-48 overflow-y-auto styled-scrollbar">
                      <div className="space-y-2 pr-1">
                        {stagedPoints.map((pw, i) => (
                          <div key={i} className="flex gap-1 items-center">
                            <span className="text-[10px] tabular-nums opacity-50 w-3">{i + 1}</span>
                            <div className="relative">
                              <Label className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-white bg-[#ff5252] w-5 h-5 flex items-center justify-center rounded-[1px]">X</Label>
                              <NumberInput
                                type="number"
                                step="1"
                                value={roundNum(pw.x, 2)}
                                onChange={e => commitNumber(e.target.value, x => updateStagedPoint(i, Math.round(x), Math.round(pw.y)))}
                                className="h-8 pl-7 text-xs"
                              />
                            </div>
                            <div className="relative">
                              <Label className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-white bg-[#4caf50] w-5 h-5 flex items-center justify-center rounded-[1px]">Y</Label>
                              <NumberInput
                                type="number"
                                step="1"
                                value={roundNum(pw.y, 2)}
                                onChange={e => commitNumber(e.target.value, y => updateStagedPoint(i, Math.round(pw.x), Math.round(y)))}
                                className="h-8 pl-7 text-xs"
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

                {moveSubType === 'objectPath' && (
                  <ObjectPathFields
                    value={stagedObjectPath}
                    onChange={setStagedObjectPath}
                    animatedObjectId={selectedObject?.id}
                  />
                )}

                <OrientationSelect value={stagedOrientation} onChange={setStagedOrientation} />

                <MotionBlurFields
                    enabled={stagedMotionBlur}
                    intensity={stagedMotionBlurIntensity}
                    onEnabledChange={setStagedMotionBlur}
                    onIntensityChange={setStagedMotionBlurIntensity}
                />
              </div>
            )}

            {stagedAnimType === 'opacity' && (
              <div className="space-y-4">
                {hasCustomStartOverride && (
                  <NumericSliderField
                      label="Initial Opacity"
                      value={propertyAnimProps.fromOpacity}
                      onChange={(v) => updatePropertyAnimProp('fromOpacity', v)}
                      min={0}
                      max={1}
                      step={0.01}
                      displayScale={100}
                      clamp
                      unit="%"
                  />
                )}
                <NumericSliderField
                    label="Target Opacity"
                    value={propertyAnimProps.toOpacity}
                    onChange={(v) => updatePropertyAnimProp('toOpacity', v)}
                    min={0}
                    max={1}
                    step={0.01}
                    displayScale={100}
                    clamp
                    unit="%"
                />
              </div>
            )}

            {stagedAnimType === 'visibility' && (
              <div className="space-y-4">
                {hasCustomStartOverride && (
                  <div className="flex items-center justify-between">
                    <Label className="text-xs">Initial Visibility</Label>
                    <Switch
                      checked={propertyAnimProps.fromVisible}
                      onCheckedChange={v => updatePropertyAnimProp('fromVisible', v)}
                    />
                  </div>
                )}
                <div className="flex items-center justify-between">
                  <Label className="text-xs">Target Visibility</Label>
                  <Switch
                    checked={propertyAnimProps.toVisible}
                    onCheckedChange={v => updatePropertyAnimProp('toVisible', v)}
                  />
                </div>
              </div>
            )}

            {stagedAnimType === 'color' && (
              <div className="space-y-4">
                {hasCustomStartOverride && (
                  <div className="flex items-center justify-between pt-1">
                    <Label className="text-xs">Initial Color</Label>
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
                            {hexDigits(propertyAnimProps.fromColor || '#ffffff')}
                          </span>
                          <div
                            className="h-4 w-4 rounded-[3px] transition-transform"
                            style={{
                              // Through the canonical preview, which folds the
                              // opacity in. Composed by hand it named the colours
                              // and nothing else, so a one-tenth-opacity fill showed
                              // opaque in this trigger and faded in the colour field
                              // four lines below it: the same value disagreeing with
                              // itself inside one popover.
                              background: fillPreviewBackground({
                                gradientType: propertyAnimProps.fromGradientType,
                                color: propertyAnimProps.fromColor,
                                colorOpacity: propertyAnimProps.fromColorOpacity,
                                gradientColor1: propertyAnimProps.fromColor,
                                gradientColor1Opacity: propertyAnimProps.fromGradientColor1Opacity,
                                gradientColor2: propertyAnimProps.fromGradientColor2,
                                gradientColor2Opacity: propertyAnimProps.fromGradientColor2Opacity,
                              })
                            }}
                          />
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
                              (propertyAnimProps.fromGradientType || 'solid') === 'solid' ? "bg-background text-foreground shadow-xs font-medium" : "text-muted-foreground hover:text-foreground"
                            )}
                            onClick={() => updatePropertyAnimProp('fromGradientType', 'solid')}
                          >
                            <Square className="w-3.5 h-3.5" />
                            Solid
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className={cn(
                              "flex-1 h-7 text-xs gap-1.5 rounded-[4px]",
                              propertyAnimProps.fromGradientType === 'linear' ? "bg-background text-foreground shadow-xs font-medium" : "text-muted-foreground hover:text-foreground"
                            )}
                            onClick={() => updatePropertyAnimProp('fromGradientType', 'linear')}
                          >
                            <Grid2X2 className="w-3.5 h-3.5" />
                            Linear
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className={cn(
                              "flex-1 h-7 text-xs gap-1.5 rounded-[4px]",
                              propertyAnimProps.fromGradientType === 'radial' ? "bg-background text-foreground shadow-xs font-medium" : "text-muted-foreground hover:text-foreground"
                            )}
                            onClick={() => updatePropertyAnimProp('fromGradientType', 'radial')}
                          >
                            <Sun className="w-3.5 h-3.5" />
                            Radial
                          </Button>
                        </div>

                        {(propertyAnimProps.fromGradientType || 'solid') === 'solid' ? (
                          <div className="space-y-2">
                            <Label className="text-[10px] uppercase text-muted-foreground font-semibold">Solid Color</Label>
                            <ColorField
                              className="flex gap-2"
                              value={propertyAnimProps.fromColor || '#ffffff'}
                              alpha={propertyAnimProps.fromColorOpacity ?? 1}
                              onAlphaChange={(a) => updatePropertyAnimProp('fromColorOpacity', a)}
                              onChange={(hex) => updatePropertyAnimProp('fromColor', hex)}
                              swatchClassName="h-8 w-12 p-0"
                              textClassName="h-8 flex-1 text-xs"
                            />
                          </div>
                        ) : (
                          <div className="space-y-3">
                            <div>
                              <Label className="text-[10px] uppercase text-muted-foreground font-semibold">
                                {propertyAnimProps.fromGradientType === 'radial' ? 'Center Color (Color 1)' : 'Start Color (Color 1)'}
                              </Label>
                              <ColorField
                                className="flex gap-2 pt-1"
                                value={propertyAnimProps.fromColor || '#ffffff'}
                                alpha={propertyAnimProps.fromGradientColor1Opacity ?? 1}
                                onAlphaChange={(a) => updatePropertyAnimProp('fromGradientColor1Opacity', a)}
                                onChange={(hex) => updatePropertyAnimProp('fromColor', hex)}
                                swatchClassName="h-8 w-12 p-0"
                                textClassName="h-8 flex-1 text-xs"
                              />
                            </div>
                            <div>
                              <Label className="text-[10px] uppercase text-muted-foreground font-semibold">
                                {propertyAnimProps.fromGradientType === 'radial' ? 'Outer Color (Color 2)' : 'End Color (Color 2)'}
                              </Label>
                              <ColorField
                                className="flex gap-2 pt-1"
                                value={propertyAnimProps.fromGradientColor2 || '#000000'}
                                alpha={propertyAnimProps.fromGradientColor2Opacity ?? 1}
                                onAlphaChange={(a) => updatePropertyAnimProp('fromGradientColor2Opacity', a)}
                                onChange={(hex) => updatePropertyAnimProp('fromGradientColor2', hex)}
                                swatchClassName="h-8 w-12 p-0"
                                textClassName="h-8 flex-1 text-xs"
                              />
                            </div>
                          </div>
                        )}

                      </PopoverContent>
                    </Popover>
                  </div>
                )}

                <div className="flex items-center justify-between pt-1">
                  <Label className="text-xs">Target Color</Label>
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
                          {hexDigits(propertyAnimProps.toColor || '#ffffff')}
                        </span>
                        <div
                          className="h-4 w-4 rounded-[3px] transition-transform"
                          style={{
                              background: fillPreviewBackground({
                                gradientType: propertyAnimProps.toGradientType,
                                color: propertyAnimProps.toColor,
                                colorOpacity: propertyAnimProps.toColorOpacity,
                                gradientColor1: propertyAnimProps.toColor,
                                gradientColor1Opacity: propertyAnimProps.toGradientColor1Opacity,
                                gradientColor2: propertyAnimProps.toGradientColor2,
                                gradientColor2Opacity: propertyAnimProps.toGradientColor2Opacity,
                              })
                          }}
                        />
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
                            (propertyAnimProps.toGradientType || 'solid') === 'solid' ? "bg-background text-foreground shadow-xs font-medium" : "text-muted-foreground hover:text-foreground"
                          )}
                          onClick={() => updatePropertyAnimProp('toGradientType', 'solid')}
                        >
                          <Square className="w-3.5 h-3.5" />
                          Solid
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className={cn(
                            "flex-1 h-7 text-xs gap-1.5 rounded-[4px]",
                            propertyAnimProps.toGradientType === 'linear' ? "bg-background text-foreground shadow-xs font-medium" : "text-muted-foreground hover:text-foreground"
                          )}
                          onClick={() => updatePropertyAnimProp('toGradientType', 'linear')}
                        >
                          <Grid2X2 className="w-3.5 h-3.5" />
                          Linear
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className={cn(
                            "flex-1 h-7 text-xs gap-1.5 rounded-[4px]",
                            propertyAnimProps.toGradientType === 'radial' ? "bg-background text-foreground shadow-xs font-medium" : "text-muted-foreground hover:text-foreground"
                          )}
                          onClick={() => updatePropertyAnimProp('toGradientType', 'radial')}
                        >
                          <Sun className="w-3.5 h-3.5" />
                          Radial
                        </Button>
                      </div>

                      {(propertyAnimProps.toGradientType || 'solid') === 'solid' ? (
                        <div className="space-y-2">
                          <Label className="text-[10px] uppercase text-muted-foreground font-semibold">Solid Color</Label>
                          <ColorField
                            className="flex gap-2"
                            value={propertyAnimProps.toColor || '#ffffff'}
                            alpha={propertyAnimProps.toColorOpacity ?? 1}
                            onAlphaChange={(a) => updatePropertyAnimProp('toColorOpacity', a)}
                            onChange={(hex) => updatePropertyAnimProp('toColor', hex)}
                            swatchClassName="h-8 w-12 p-0"
                            textClassName="h-8 flex-1 text-xs"
                          />
                        </div>
                      ) : (
                        <div className="space-y-3">
                          <div>
                            <Label className="text-[10px] uppercase text-muted-foreground font-semibold">
                              {propertyAnimProps.toGradientType === 'radial' ? 'Center Color (Color 1)' : 'Start Color (Color 1)'}
                            </Label>
                            <ColorField
                              className="flex gap-2 pt-1"
                              value={propertyAnimProps.toColor || '#ffffff'}
                              alpha={propertyAnimProps.toGradientColor1Opacity ?? 1}
                              onAlphaChange={(a) => updatePropertyAnimProp('toGradientColor1Opacity', a)}
                              onChange={(hex) => updatePropertyAnimProp('toColor', hex)}
                              swatchClassName="h-8 w-12 p-0"
                              textClassName="h-8 flex-1 text-xs"
                            />
                          </div>
                          <div>
                            <Label className="text-[10px] uppercase text-muted-foreground font-semibold">
                              {propertyAnimProps.toGradientType === 'radial' ? 'Outer Color (Color 2)' : 'End Color (Color 2)'}
                            </Label>
                            <ColorField
                              className="flex gap-2 pt-1"
                              value={propertyAnimProps.toGradientColor2 || '#000000'}
                              alpha={propertyAnimProps.toGradientColor2Opacity ?? 1}
                              onAlphaChange={(a) => updatePropertyAnimProp('toGradientColor2Opacity', a)}
                              onChange={(hex) => updatePropertyAnimProp('toGradientColor2', hex)}
                              swatchClassName="h-8 w-12 p-0"
                              textClassName="h-8 flex-1 text-xs"
                            />
                          </div>
                        </div>
                      )}

                    </PopoverContent>
                  </Popover>
                </div>
              </div>
            )}

            {stagedAnimType === 'shadow' && (
              <div className="space-y-6">
                {hasCustomStartOverride && (
                  <div className="space-y-4">
                    <Label className="text-xs uppercase font-semibold text-muted-foreground">Initial Shadow</Label>
                    <div className="space-y-4">
                      <div className="space-y-2">
                        <Label className="text-xs">Color</Label>
                        <ColorField
                          className="flex gap-2"
                          value={propertyAnimProps.fromShadowColor}
                          alpha={propertyAnimProps.fromShadowOpacity ?? 1}
                          onAlphaChange={(a) => updatePropertyAnimProp('fromShadowOpacity', a)}
                          onChange={(hex) => updatePropertyAnimProp('fromShadowColor', hex)}
                          swatchClassName="h-8 w-12"
                          textClassName="h-8 flex-1 text-xs"
                        />
                      </div>
                      <NumericSliderField
                        label="Blur"
                        property="shadowBlur"
                        value={propertyAnimProps.fromShadowBlur}
                        onChange={(v) => updatePropertyAnimProp('fromShadowBlur', v)}
                        unit="px"
                        className="space-y-2"
                        readoutClassName="text-xs"
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <Label className="text-xs">Offset X</Label>
                          <NumberInput type="number" value={roundNum(propertyAnimProps.fromShadowOffsetX, 2)} onChange={e => commitNumber(e.target.value, v => updatePropertyAnimProp('fromShadowOffsetX', v))} className="h-8 text-xs" />
                        </div>
                        <div>
                          <Label className="text-xs">Offset Y</Label>
                          <NumberInput type="number" value={roundNum(propertyAnimProps.fromShadowOffsetY, 2)} onChange={e => commitNumber(e.target.value, v => updatePropertyAnimProp('fromShadowOffsetY', v))} className="h-8 text-xs" />
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                <div className="space-y-4">
                  <Label className="text-xs uppercase font-semibold text-muted-foreground">Target Shadow</Label>
                  <div className="space-y-4">
                    <div>
                      <Label className="text-xs">Color</Label>
                      <ColorField
                        className="flex gap-2"
                        value={propertyAnimProps.toShadowColor}
                        alpha={propertyAnimProps.toShadowOpacity ?? 1}
                        onAlphaChange={(a) => updatePropertyAnimProp('toShadowOpacity', a)}
                        onChange={(hex) => updatePropertyAnimProp('toShadowColor', hex)}
                        swatchClassName="h-8 w-12"
                        textClassName="h-8 flex-1 text-xs"
                      />
                    </div>
                    <NumericSliderField
                      label="Blur"
                      property="shadowBlur"
                      value={propertyAnimProps.toShadowBlur}
                      onChange={(v) => updatePropertyAnimProp('toShadowBlur', v)}
                      unit="px"
                      className="space-y-2"
                      readoutClassName="text-xs"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <Label className="text-xs">Offset X</Label>
                        <NumberInput type="number" value={roundNum(propertyAnimProps.toShadowOffsetX, 2)} onChange={e => commitNumber(e.target.value, v => updatePropertyAnimProp('toShadowOffsetX', v))} className="h-8 text-xs" />
                      </div>
                      <div>
                        <Label className="text-xs">Offset Y</Label>
                        <NumberInput type="number" value={roundNum(propertyAnimProps.toShadowOffsetY, 2)} onChange={e => commitNumber(e.target.value, v => updatePropertyAnimProp('toShadowOffsetY', v))} className="h-8 text-xs" />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {stagedAnimType === 'stroke' && (
              <div className="space-y-6">
                {hasCustomStartOverride && (
                  <div className="space-y-4">
                    <Label className="text-xs uppercase font-semibold text-muted-foreground">Initial Stroke</Label>
                    <div className="space-y-4">
                      <div className="space-y-2">
                        <Label className="text-xs">Color</Label>
                        <ColorField
                          className="flex gap-2"
                          value={propertyAnimProps.fromStrokeColor}
                          alpha={propertyAnimProps.fromStrokeOpacity ?? 1}
                          onAlphaChange={(a) => updatePropertyAnimProp('fromStrokeOpacity', a)}
                          onChange={(hex) => updatePropertyAnimProp('fromStrokeColor', hex)}
                          swatchClassName="h-7 w-12"
                          textClassName="h-7 flex-1 text-xs"
                        />
                      </div>
                      <NumericSliderField
                        label="Width"
                        property="strokeWidth"
                        value={propertyAnimProps.fromStrokeWidth}
                        onChange={(v) => updatePropertyAnimProp('fromStrokeWidth', v)}
                        unit="px"
                        className="space-y-2"
                        readoutClassName="text-xs"
                      />
                    </div>
                  </div>
                )}

                <div className="space-y-4">
                  <Label className="text-xs uppercase font-semibold text-muted-foreground">Target Stroke</Label>
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <Label className="text-xs">Color</Label>
                      <ColorField
                        className="flex gap-2"
                        value={propertyAnimProps.toStrokeColor}
                        alpha={propertyAnimProps.toStrokeOpacity ?? 1}
                        onAlphaChange={(a) => updatePropertyAnimProp('toStrokeOpacity', a)}
                        onChange={(hex) => updatePropertyAnimProp('toStrokeColor', hex)}
                        swatchClassName="h-7 w-12"
                        textClassName="h-7 flex-1 text-xs"
                      />
                    </div>
                    <NumericSliderField
                      label="Width"
                      property="strokeWidth"
                      value={propertyAnimProps.toStrokeWidth}
                      onChange={(v) => updatePropertyAnimProp('toStrokeWidth', v)}
                      unit="px"
                      className="space-y-2"
                      readoutClassName="text-xs"
                    />
                  </div>
                </div>
              </div>
            )}

            {stagedAnimType === 'resize' && (
              <div className="space-y-4">
                {hasCustomStartOverride && (
                  <div className="space-y-2">
                    <Label className="text-xs uppercase text-muted-foreground">Initial Size</Label>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <div className="relative">
                          <Label htmlFor="width" className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-[#e5e2e1] pointer-events-none bg-[#353535] w-5 h-5 flex items-center justify-center rounded-[1px]">
                            W
                          </Label>
                          <NumberInput
                            type="number" value={roundNum(propertyAnimProps.fromWidth, 2)}
                            onChange={e => commitNumber(e.target.value, v => updatePropertyAnimProp('fromWidth', v))}
                            className="h-8 pl-8 text-xs"
                          />
                        </div>
                      </div>
                      <div>
                        <div className="relative">
                          <Label htmlFor="height" className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-[#e5e2e1] pointer-events-none bg-[#353535] w-5 h-5 flex items-center justify-center rounded-[1px]">
                            H
                          </Label>
                          <NumberInput
                            type="number" value={roundNum(propertyAnimProps.fromHeight, 2)}
                            onChange={e => commitNumber(e.target.value, v => updatePropertyAnimProp('fromHeight', v))}
                            className="h-8 pl-8 text-xs"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                )}
                <div className="space-y-2">
                  <Label className="text-xs uppercase text-muted-foreground">Target Size</Label>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <div className="relative">
                        <Label htmlFor="width" className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-[#e5e2e1] pointer-events-none bg-[#353535] w-5 h-5 flex items-center justify-center rounded-[1px]">
                          W
                        </Label>
                        <NumberInput
                          type="number" value={roundNum(propertyAnimProps.toWidth, 2)}
                          onChange={e => commitNumber(e.target.value, v => updatePropertyAnimProp('toWidth', v))}
                          className="h-8 pl-8 text-xs"
                        />
                      </div>
                    </div>
                    <div>
                      <div className="relative">
                        <Label htmlFor="height" className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-[#e5e2e1] pointer-events-none bg-[#353535] w-5 h-5 flex items-center justify-center rounded-[1px]">
                          H
                        </Label>
                        <NumberInput
                          type="number" value={roundNum(propertyAnimProps.toHeight, 2)}
                          onChange={e => commitNumber(e.target.value, v => updatePropertyAnimProp('toHeight', v))}
                          className="h-8 pl-8 text-xs"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {stagedAnimType === 'cornerRadius' && (
              <div className="space-y-4">
                {hasCustomStartOverride && (
                  <NumericSliderField
                      label="Initial Corner Radius"
                      property="cornerRadius"
                      value={propertyAnimProps.fromCornerRadius}
                      onChange={(v) => updatePropertyAnimProp('fromCornerRadius', v)}
                      unit="px"
                  />
                )}
                <NumericSliderField
                    label="Target Corner Radius"
                    property="cornerRadius"
                    value={propertyAnimProps.toCornerRadius}
                    onChange={(v) => updatePropertyAnimProp('toCornerRadius', v)}
                    unit="px"
                />
              </div>
            )}

            {stagedAnimType === 'rotate3d' && (
              <div className="space-y-4">
                {/* The same control the Transform panel offers, so setting an
                    angle and animating it are the same gesture twice. */}
                {hasCustomStartOverride && (
                  <RotationAxisFields
                    label="Initial Rotation"
                    idPrefix="anim-from-rotate3d"
                    fallback={0}
                    value={(axis) => ({
                      x: propertyAnimProps.fromRotateX,
                      y: propertyAnimProps.fromRotateY,
                      z: propertyAnimProps.fromRotate,
                    })[axis]}
                    onChange={(axis, next) => updatePropertyAnimProp(
                      ({ x: 'fromRotateX', y: 'fromRotateY', z: 'fromRotate' } as const)[axis],
                      next,
                    )}
                  />
                )}
                {hasCustomStartOverride && (
                  <NumericSliderField
                      label="Initial Perspective"
                      property="perspective"
                      unit="px"
                      decimals={0}
                      value={propertyAnimProps.fromPerspective}
                      onChange={(v) => updatePropertyAnimProp('fromPerspective', v)}
                  />
                )}
                <RotationAxisFields
                  label="Target Rotation"
                  idPrefix="anim-to-rotate3d"
                  fallback={0}
                  value={(axis) => ({
                    x: propertyAnimProps.toRotateX,
                    y: propertyAnimProps.toRotateY,
                    z: propertyAnimProps.toRotate,
                  })[axis]}
                  onChange={(axis, next) => updatePropertyAnimProp(
                    ({ x: 'toRotateX', y: 'toRotateY', z: 'toRotate' } as const)[axis],
                    next,
                  )}
                />
                {/* The lens, animated alongside the angles: shortening it while
                    turning reads as the camera moving in. Same control and same
                    range the Transform panel offers, from the descriptor table. */}
                <NumericSliderField
                    label="Target Perspective"
                    property="perspective"
                    unit="px"
                    decimals={0}
                    value={propertyAnimProps.toPerspective}
                    onChange={(v) => updatePropertyAnimProp('toPerspective', v)}
                />
              </div>
            )}

            {stagedAnimType === 'skew' && (
              <div className="space-y-4">
                {hasCustomStartOverride && (
                  <>
                    <NumericSliderField
                        label="Initial Skew X"
                        property="skewX"
                        value={propertyAnimProps.fromSkewX}
                        onChange={(v) => updatePropertyAnimProp('fromSkewX', v)}
                        unit="°"
                    />
                    <NumericSliderField
                        label="Start Skew Y"
                        property="skewY"
                        value={propertyAnimProps.fromSkewY}
                        onChange={(v) => updatePropertyAnimProp('fromSkewY', v)}
                        unit="°"
                    />
                  </>
                )}
                <NumericSliderField
                    label="Target Skew X"
                    property="skewX"
                    value={propertyAnimProps.toSkewX}
                    onChange={(v) => updatePropertyAnimProp('toSkewX', v)}
                    unit="°"
                />
                <NumericSliderField
                    label="Target Skew Y"
                    property="skewY"
                    value={propertyAnimProps.toSkewY}
                    onChange={(v) => updatePropertyAnimProp('toSkewY', v)}
                    unit="°"
                />
              </div>
            )}

            {stagedAnimType === 'volume' && (
              <div className="space-y-4">
                {hasCustomStartOverride && (
                  <NumericSliderField
                      label="Initial Volume"
                      value={propertyAnimProps.fromVolume}
                      onChange={(v) => updatePropertyAnimProp('fromVolume', v)}
                      min={0}
                      max={1}
                      step={0.01}
                      displayScale={100}
                      unit="%"
                      clamp
                  />
                )}
                <NumericSliderField
                    label="Target Volume"
                    value={propertyAnimProps.toVolume}
                    onChange={(v) => updatePropertyAnimProp('toVolume', v)}
                    min={0}
                    max={1}
                    step={0.01}
                    displayScale={100}
                    unit="%"
                    clamp
                />
              </div>
            )}

            {stagedAnimType === 'blur' && (
              <div className="space-y-4">
                {hasCustomStartOverride && (
                  <NumericSliderField
                      label="Initial Blur"
                      value={propertyAnimProps.fromBlur}
                      onChange={(v) => updatePropertyAnimProp('fromBlur', v)}
                      min={0}
                      max={100}
                      step={1}
                      unit="%"
                      clamp
                  />
                )}
                <NumericSliderField
                    label="Target Blur"
                    value={propertyAnimProps.toBlur}
                    onChange={(v) => updatePropertyAnimProp('toBlur', v)}
                    min={0}
                    max={100}
                    step={1}
                    unit="%"
                    clamp
                />
              </div>
            )}

            {(stagedAnimType === 'backgroundBlur' || stagedAnimType === 'backdropBlur') && (
              <div className="space-y-4">
                {hasCustomStartOverride && (
                  <NumericSliderField
                      label="Initial Background Blur"
                      value={propertyAnimProps.fromBackdropBlur}
                      onChange={(v) => updatePropertyAnimProp('fromBackdropBlur', v)}
                      min={0}
                      max={100}
                      step={1}
                      unit="%"
                      clamp
                  />
                )}
                <NumericSliderField
                    label="Target Background Blur"
                    value={propertyAnimProps.toBackdropBlur}
                    onChange={(v) => updatePropertyAnimProp('toBackdropBlur', v)}
                    min={0}
                    max={100}
                    step={1}
                    unit="%"
                    clamp
                />
              </div>
            )}
        </>
    );
}
