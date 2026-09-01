/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { Box } from 'lucide-react';
import type { ObjectProps } from '@/engine/Types';
import { DISCRETE_EDIT, type PropertyBatchChangeHandler, type PropertyChangeHandler } from './types';
import { NumberInput } from '@/components/ui/number-input';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { roundNum } from '../panels/propertyHelper';
import { NumericSliderField } from './NumericSliderField';
import { hasCornerRadius } from '@/lib/animation/animCompatibility';
import { commitNumber } from '@/lib/interaction/numericEntry';
import { cn } from '@/lib/core/utils';
import { axisProperty } from '@/lib/spatial/perspectiveGizmo';
import { DEFAULT_PERSPECTIVE } from '@/lib/spatial/perspective3d';
import { AnchorSelect } from './AnchorSelect';
import { objectAnchor } from '@/lib/spatial/anchorPoint';
import { RotationAxisFields } from './RotationAxisFields';

export interface TransformSectionProps {
    props: Partial<ObjectProps>;
    primaryType: string;
    isTextSelected: boolean;
    handleChange: PropertyChangeHandler;
    handleBatchChange: PropertyBatchChangeHandler;
}

/** What the rotation boxes offer, matching the Rotation slider they stand in for. */
const ANGLE_LIMIT = 360;

/** Position, size, rotation, scale, opacity, skew, 3D tilt and corner radius. */
export function TransformSection({
    props,
    primaryType,
    isTextSelected,
    handleChange,
    handleBatchChange,
}: TransformSectionProps) {
    // Absent means mixed across the selection, which is not "on" — switching 3D
    // on from here then turns it on for everything selected, which is what the
    // one press asked for.
    const is3D = props.perspectiveEnabled === true;

    /**
     * Switching 3D on writes the three numbers as well as the switch.
     *
     * This panel's rule is that an absent value means the selection disagrees
     * about it, and the boxes say "Mixed" for one. Left unwritten, all three
     * would be absent on a single object that had simply never been turned, and
     * every box would open reading Mixed. `spawn` materialises `rotate`, `scale`
     * and the skews for exactly this reason; there is no spawn to do it here,
     * because an object is not born in 3D, so the switch does it instead.
     *
     * Switching off writes only the switch, so the angles are still there when
     * it is switched back on.
     */
    const toggle3D = () => {
        if (is3D) {
            handleChange('perspectiveEnabled', false, DISCRETE_EDIT);
            return;
        }
        handleBatchChange({
            perspectiveEnabled: true,
            rotateX: props.rotateX ?? 0,
            rotateY: props.rotateY ?? 0,
            perspective: props.perspective ?? DEFAULT_PERSPECTIVE,
        }, DISCRETE_EDIT);
    };

    return (
        <>
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-medium text-muted-foreground uppercase">
                Transform
              </h4>
              <Button
                variant="ghost"
                size="icon"
                className={cn(
                  'h-6 w-6',
                  is3D ? 'bg-primary/20 text-primary' : 'text-muted-foreground',
                )}
                aria-pressed={is3D}
                aria-label="3D perspective"
                title="3D perspective"
                onClick={toggle3D}
              >
                <Box className="w-3.5 h-3.5" />
              </Button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="">
                <div className="relative">
                  <Label htmlFor="x" className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-white pointer-events-none bg-[#ff5252] w-5 h-5 flex items-center justify-center rounded-[1px]">
                    X
                  </Label>
                  <NumberInput
                    id="x"
                    type="number"
                    step="1"
                    value={props.x !== undefined ? roundNum(props.x, 2) : ''}
                    placeholder={props.x === undefined ? "Mixed" : ""}
                    onChange={(e) => commitNumber(e.target.value, v => handleChange('x', Math.round(v)))}
                    className="h-7 pl-8 text-xs"
                  />
                </div>
              </div>
              <div className="">
                <div className="relative">
                  <Label htmlFor="y" className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-white pointer-events-none bg-[#4caf50] w-5 h-5 flex items-center justify-center rounded-[1px]">
                    Y
                  </Label>
                  <NumberInput
                    id="y"
                    type="number"
                    step="1"
                    value={props.y !== undefined ? roundNum(props.y, 2) : ''}
                    placeholder={props.y === undefined ? "Mixed" : ""}
                    onChange={(e) => commitNumber(e.target.value, v => handleChange('y', Math.round(v)))}
                    className="h-7 pl-8 text-xs"
                  />
                </div>
              </div>
            </div>

            {!isTextSelected && (
              <div className="grid grid-cols-2 gap-2">
                <div className="">
                  <div className="relative">
                    <Label htmlFor="width" className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-[#e5e2e1] pointer-events-none bg-[#353535] w-5 h-5 flex items-center justify-center rounded-[1px]">
                      W
                    </Label>
                    <NumberInput
                      id="width"
                      type="number"
                      step="1"
                      value={props.width !== undefined ? roundNum(props.width, 2) : (props.size !== undefined ? roundNum(props.size, 2) : '')}
                      placeholder={props.width === undefined && props.size === undefined ? "Mixed" : ""}
                      onChange={(e) => commitNumber(e.target.value, v => handleChange('width', Math.round(v)), { property: 'width' })}
                      className="h-7 pl-8 text-xs"
                    />
                  </div>
                </div>
                <div className="">
                  <div className="relative">
                    <Label htmlFor="height" className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-[#e5e2e1] pointer-events-none bg-[#353535] w-5 h-5 flex items-center justify-center rounded-[1px]">
                      H
                    </Label>
                    <NumberInput
                      id="height"
                      type="number"
                      step="1"
                      value={props.height !== undefined ? roundNum(props.height, 2) : (props.size !== undefined ? roundNum(props.size, 2) : '')}
                      placeholder={props.height === undefined && props.size === undefined ? "Mixed" : ""}
                      onChange={(e) => commitNumber(e.target.value, v => handleChange('height', Math.round(v)), { property: 'height' })}
                      className="h-7 pl-8 text-xs"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* The three angles, once 3D is on. The Z box below is the object's
                own `rotate` — the same property the slider offers and the same
                one the transformer's rotate handle writes — so the slider stands
                down here rather than showing the number twice. */}
            {is3D ? (
              <RotationAxisFields
                label="Rotation"
                idPrefix="rotate"
                value={(axis) => props[axisProperty(axis)]}
                onChange={(axis, next) => handleChange(axisProperty(axis), next)}
              />
            ) : (
              <NumericSliderField
                id="rotation"
                label="Rotation"
                value={props.rotate ?? 0}
                isMixed={props.rotate === undefined}
                onChange={(v) => handleChange('rotate', v)}
                min={-ANGLE_LIMIT}
                max={ANGLE_LIMIT}
                step={1}
                unit="°"
                className=""
              />
            )}

            {is3D && (
              <NumericSliderField
                id="perspective"
                label="Perspective"
                value={props.perspective ?? DEFAULT_PERSPECTIVE}
                isMixed={props.perspective === undefined}
                onChange={(v) => handleChange('perspective', v)}
                property="perspective"
                unit="px"
                decimals={0}
                className=""
              />
            )}

            {/* The point this object turns and grows about. Offered whether or
                not it is in 3D: with a tilt it is where that tilt hinges, and
                without one it is what a new animation's own anchor starts from,
                so a pivot can be placed and looked at before there is anything
                to attach it to. */}
            <AnchorSelect
              size="card"
              value={objectAnchor(props)}
              onChange={(anchor) => handleChange('anchor', anchor, DISCRETE_EDIT)}
            />

            <NumericSliderField
              id="scale"
              label="Scale"
              value={props.scale || 1}
              isMixed={props.scale === undefined}
              onChange={(v) => handleChange('scale', v)}
              property="scale"
              readoutFractionDigits={2}
              className=""
            />

            <NumericSliderField
              id="opacity"
              label="Opacity"
              value={props.opacity ?? 1}
              isMixed={props.opacity === undefined}
              onChange={(v) => handleChange('opacity', v)}
              min={0}
              max={1}
              step={0.01}
              displayScale={100}
              clamp
              unit="%"
              className=""
            />

            <div className="grid grid-cols-2 gap-2">
              <NumericSliderField
                id="skewX"
                label="Skew X"
                value={props.skewX ?? 0}
                isMixed={props.skewX === undefined}
                onChange={(v) => handleChange('skewX', v)}
                property="skewX"
                unit="°"
                className=""
              />
              <NumericSliderField
                id="skewY"
                label="Skew Y"
                value={props.skewY ?? 0}
                isMixed={props.skewY === undefined}
                onChange={(v) => handleChange('skewY', v)}
                property="skewY"
                unit="°"
                className=""
              />
            </div>

            {hasCornerRadius(primaryType) && (
              <NumericSliderField
                id="cornerRadius"
                label="Corner Radius"
                value={props.cornerRadius ?? 0}
                isMixed={props.cornerRadius === undefined}
                onChange={(v) => handleChange('cornerRadius', v)}
                property="cornerRadius"
                unit="px"
                className=""
              />
            )}
        </>
    );
}
