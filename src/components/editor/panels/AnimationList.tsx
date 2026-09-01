/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { memo, useCallback, useMemo, useState } from 'react';
import type { Animation, BezierPoints, ObjectPathSpec, SceneObject } from '@/engine/Types';
import { Button } from '@/components/ui/button';
import { NumberInput } from '@/components/ui/number-input';
import { SearchInput } from '@/components/ui/search-input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/core/utils';
import { ChevronRight, Plus, Minus, Trash2, Square, Grid2X2, Sun, Settings2, Pencil } from 'lucide-react';
import { roundNum, EasingControl } from './propertyHelper';
import { NumericSliderField } from '../property/NumericSliderField';
import { AnimationContextMenu, openContextMenu } from '../shell/ContextMenu';
import { useEditContextProps } from '@/hooks/useEditContext';
import { useTimelineStore } from '@/stores/timelineStore';
import { ObjectPathFields } from '../property/ObjectPathFields';
import { RenameField } from './RenameField';
import { isCompoundPathAnimType, isPathAnimType } from '@/lib/animation/pathAnimTypes';
import { MotionBlurFields } from '../property/MotionBlurFields';
import { OrientationSelect } from '../property/OrientationSelect';
import { TextAnimationFields } from '../property/TextAnimationFields';
import { normaliseTextAnimSpec } from '@/lib/text/textAnimSpec';
import { AnimationType } from '@/engine/Types';
import { Separator } from '../../ui/separator';
import { getAnimationMetadata } from '@/lib/animation/animationMetadata';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { useEditorStore } from '@/stores/editorStore';
import { DISCRETE_EDIT } from '@/engine/commands/UpdatePropertyCommand';
import { DEFAULT_MOTION_BLUR_INTENSITY } from '@/lib/animation/motionBlur';
import type { UpdateAnimationOptions } from '@/engine/commands/DeleteAnimationCommand';
import { ColorField } from '../property/ColorField';
import { AnchorSelect } from '../property/AnchorSelect';
import { RotationAxisFields } from '../property/RotationAxisFields';
import { axisProperty } from '@/lib/spatial/perspectiveGizmo';
import { DEFAULT_PERSPECTIVE } from '@/lib/spatial/perspective3d';
import { isAnchorable } from '@/lib/spatial/anchorPoint';
import { isPointAnimation } from '@/lib/animation/animationTiming';
import { hasCornerRadius } from '@/lib/animation/animCompatibility';
import { commitNumber as commitEntry } from '@/lib/interaction/numericEntry';
import { MS_PER_SECOND } from '@/lib/core/constants';
import { hexDigits } from '@/lib/core/colorFormat';
import { resolveFillStop } from '@/lib/core/colorHelper';
import {
  fillPreviewBackground,
  resolveGradientEndOpacity,
  resolveGradientStartOpacity,
} from '@/lib/core/colorHelper';

/** Heading style the colour popovers use for their sub-controls. */
const POPOVER_LABEL_CLASS = 'text-[10px] uppercase text-muted-foreground font-semibold';

export interface AnimationListProps {
  objectAnimations: Animation[];
  primaryType: string;
  selectedObject: SceneObject | null;
  handleRemoveAnimation: (id: string) => void;
  updateAnimation: (id: string, updates: Partial<Animation>, options?: UpdateAnimationOptions) => void;
  morphEditingAnimId?: string | null;
  startMorphEditing?: (animId: string, objectId?: string) => void;
  stopMorphEditing?: () => void;
}

/**
 * Decimal places every numeric field in this panel reads and writes at.
 *
 * A resize resolves fractional dimensions, and an unrounded one reads as
 * `740.4001235279806` in a box narrow enough to hide the digits that matter.
 */
const INPUT_DECIMALS = 2;

/**
 * The card's own rounding, over the shared reader.
 *
 * A wrapper rather than a copy: this file had the right policy for a blank box
 * and the wrong one for everything else — `parseFloat` with an `isNaN` guard
 * reads '1e' as one and lets `Infinity` straight through, because only `NaN`
 * was ever tested for. Delegating gives all eighteen boxes on the card the
 * finiteness guard and the strict parse, and leaves the rounding — which is a
 * property of this card's inputs and not of numbers in general — here.
 */
function commitNumber(raw: string, apply: (value: number) => void): void {
  commitEntry(raw, value => apply(roundNum(value, INPUT_DECIMALS)));
}

/**
 * Reads a duration typed in seconds and reports it in milliseconds.
 *
 * Clearing the box used to be read as zero, so the animation collapsed to no
 * length the moment the field went empty on the way to a new number. A partial
 * entry is ignored instead, and the field keeps showing the stored value.
 */
function commitSeconds(raw: string, apply: (milliseconds: number) => void): void {
  commitEntry(raw, seconds => apply(Math.max(0, Math.round(seconds * MS_PER_SECOND))));
}

interface AnimationCardProps {
  anim: Animation;
  primaryType: string;
  selectedObject: SceneObject | null;
  handleRemoveAnimation: (id: string) => void;
  updateAnimation: (id: string, updates: Partial<Animation>, options?: UpdateAnimationOptions) => void;
  morphEditingAnimId?: string | null;
  startMorphEditing?: (animId: string, objectId?: string) => void;
  stopMorphEditing?: () => void;
  onCardContextMenu: (e: React.MouseEvent, animationId: string) => void;
  onCardFocus: (animationId: string) => void;
}

function AnimationCardImpl({
  anim,
  primaryType,
  selectedObject,
  handleRemoveAnimation,
  updateAnimation,
  morphEditingAnimId,
  startMorphEditing,
  stopMorphEditing,
  onCardContextMenu,
  onCardFocus
}: AnimationCardProps) {
  const [isExpanded, setIsExpanded] = useState(false);

  /**
   * The spec completed, rather than trusted to be whole.
   *
   * An animation already in the runtime carries whatever its project was saved
   * with, so a field added to the spec after that is simply absent — and an
   * absent field reaches a control as `undefined`, which leaves a switch
   * uncontrolled, a number box unwritable and an opacity that divides to NaN.
   * The load and clipboard funnels complete a *stored* spec; this completes one
   * already in memory, which is the only copy an open project has.
   */
  const textAnim = useMemo(() => normaliseTextAnimSpec(anim.textAnim), [anim.textAnim]);
  const setActiveGradientObjId = useRuntimeStore(s => s.setActiveGradientObjId);
  const pathEditingAnimId = useEditorStore(s => s.pathEditingAnimId);
  const setPathEditingAnimId = useEditorStore(s => s.setPathEditingAnimId);

  const SINGLE_PROP_TYPES = ['scale', 'rotate', 'move', 'opacity', 'color', 'shadow', 'visibility', 'resize', 'cornerRadius', 'stroke', 'skew', 'rotate3d', 'volume', 'morph', 'blur', 'backgroundBlur', 'backdropBlur'];
  const isSinglePropertyAnim = !!anim.type && SINGLE_PROP_TYPES.includes(anim.type);
  const isCompoundAnim = !isSinglePropertyAnim;

  // A followed path has no handles of its own to drag — its points belong to
  // the guide shape and are edited there — so it offers no on-canvas editing.
  const isPathAnim = !anim.objectPath && isPathAnimType(anim.type);
  const isEditingPath = pathEditingAnimId === anim.id;

  const { label: animLabel, typeLabel: animTypeLabel, color: typeColor, Icon: TypeIcon } = getAnimationMetadata(anim, primaryType);

  /**
   * Re-points the animation at another shape, sub-path, orientation or pace.
   *
   * Only the reference is written: where the path leaves the object is derived
   * from the live guide by the runtime as it chains this object's animations.
   */
  const repointObjectPath = (spec: ObjectPathSpec | null): void => {
    if (spec) updateAnimation(anim.id, { objectPath: spec }, DISCRETE_EDIT);
  };


  /**
   * How the object behaves along the journey, rather than where the journey is.
   *
   * Shared by the move card and the compound one because the two describe the
   * same thing: an object being carried along a path with a direction. Their
   * geometry forms differ, so only this part is common.
   */
  const renderPathBehaviour = () => (
    <>
      <OrientationSelect
        value={anim.orientation}
        onChange={next => updateAnimation(
          anim.id,
          { orientation: next === 'global' ? undefined : next },
          DISCRETE_EDIT,
        )}
        size="card"
      />
      <MotionBlurFields
        enabled={anim.motionBlur}
        // The value the slider opens on for a move that has never carried one,
        // so switching the blur on shows an effect rather than a control
        // sitting at zero.
        intensity={anim.motionBlurIntensity ?? DEFAULT_MOTION_BLUR_INTENSITY}
        onEnabledChange={enabled => updateAnimation(
          anim.id,
          {
            motionBlur: enabled || undefined,
            motionBlurIntensity: enabled
              ? anim.motionBlurIntensity ?? DEFAULT_MOTION_BLUR_INTENSITY
              : undefined,
          },
          DISCRETE_EDIT,
        )}
        onIntensityChange={intensity => updateAnimation(
          anim.id,
          { motionBlurIntensity: intensity },
        )}
        size="card"
      />
    </>
  );

  const renderWaypoints = () => {
    const waypoints = anim.waypoints ?? [];

    return (
      <div className="">
        <div className="flex items-center justify-between mb-1">
          <Label className="text-xs uppercase text-muted-foreground">
            Waypoints ({waypoints.length})
          </Label>
        </div>
        <div className="max-h-32 overflow-y-auto mt-1 styled-scrollbar">
          <div className="space-y-1.5 pr-1">
            {waypoints.map((wp, i) => (
              <div key={i} className="flex gap-1.5 items-center">
                <span className="text-xs tabular-nums text-muted-foreground w-4 text-right shrink-0">
                  {i + 1}
                </span>
                <div>
                  <div className="relative">
                    <Label
                      htmlFor="x"
                      className={cn(
                        "absolute left-1 top-1/2 -translate-y-1/2 text-[10px] bg-[#ff5252] font-bold text-white pointer-events-none w-5 h-5 flex items-center justify-center rounded-[1px]",
                      )}
                    >
                      X
                    </Label>
                    <NumberInput
                      type="number"
                      step="1"
                      value={roundNum(wp.x, 2)}
                      onChange={(e) => commitNumber(e.target.value, v => {
                        const newWp = [...waypoints];
                        newWp[i] = { ...newWp[i], x: v };
                        updateAnimation(anim.id, { waypoints: newWp });
                      })}
                      className="h-7 pl-8 text-xs tabular-nums flex-1"
                    />
                  </div>
                </div>
                <div>
                  <div className="relative">
                    <Label
                      htmlFor="y"
                      className={cn(
                        "absolute left-1 top-1/2 -translate-y-1/2 text-[10px] bg-[#4caf50] font-bold text-white pointer-events-none w-5 h-5 flex items-center justify-center rounded-[1px]",
                      )}
                    >
                      Y
                    </Label>
                    <NumberInput
                      type="number"
                      step="1"
                      value={roundNum(wp.y, 2)}
                      onChange={(e) => commitNumber(e.target.value, v => {
                        const newWp = [...waypoints];
                        newWp[i] = { ...newWp[i], y: v };
                        updateAnimation(anim.id, { waypoints: newWp });
                      })}
                      className="h-7 pl-8 text-xs tabular-nums flex-1"
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  };

  const renderBezierPoints = () => (
    <div>
      <div className="flex items-center justify-between mb-1">
        <Label className="text-xs uppercase text-muted-foreground">
          Bezier Points ({Array.isArray(anim.bezier) ? anim.bezier.length : 0})
        </Label>
      </div>
      <div className="max-h-32 overflow-y-auto mt-1 styled-scrollbar">
        <div className="space-y-1.5 pr-1">
          {Array.isArray(anim.bezier) &&
            anim.bezier.map((bp, i) => (
              <div key={i} className="flex gap-1.5 items-center">
                <span className="text-xs tabular-nums text-muted-foreground w-4 text-right shrink-0">
                  {i === 0 ? 'P0' : i === (anim.bezier?.length ?? 0) - 1 ? `P${i}` : `C${i}`}
                </span>
                <div>
                  <div className="relative">
                    <Label
                      htmlFor="x"
                      className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-white pointer-events-none w-5 h-5 flex items-center justify-center rounded-[1px] bg-[#ff5252]"
                    >
                      X
                    </Label>
                    <NumberInput
                      type="number"
                      step="1"
                      value={roundNum(bp.x, 2)}
                      onChange={(e) => commitNumber(e.target.value, v => {
                        const pts = [...(anim.bezier ?? [])];
                        pts[i] = { ...pts[i], x: v };
                        updateAnimation(anim.id, { bezier: pts as BezierPoints });
                      })}
                      className="h-7 pl-8 text-xs tabular-nums flex-1"
                    />
                  </div>
                </div>
                <div>
                  <div className="relative">
                    <Label
                      htmlFor="y"
                      className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-white pointer-events-none w-5 h-5 flex items-center justify-center rounded-[1px] bg-[#4caf50]"
                    >
                      Y
                    </Label>
                    <NumberInput
                      type="number"
                      step="1"
                      value={roundNum(bp.y, 2)}
                      onChange={(e) => commitNumber(e.target.value, v => {
                        const pts = [...(anim.bezier ?? [])];
                        pts[i] = { ...pts[i], y: v };
                        updateAnimation(anim.id, { bezier: pts as BezierPoints });
                      })}
                      className="h-7 pl-8 text-xs tabular-nums flex-1"
                    />
                  </div>
                </div>
              </div>
            ))}
        </div>
      </div>
    </div>
  );

  const renderToCoordinates = () => (
    <div className="grid grid-cols-2 gap-2">
      <div className="relative">
        <Label
          htmlFor="x"
          className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-white pointer-events-none bg-[#ff5252] w-5 h-5 flex items-center justify-center rounded-[1px]"
        >
          X
        </Label>
        <NumberInput
          type="number"
          value={roundNum(anim.to?.x ?? 0, 2)}
          onChange={(e) =>
            commitNumber(e.target.value, v => updateAnimation(anim.id, {
              to: { ...anim.to, x: v },
            }))
          }
          className="h-7 pl-8 text-xs"
        />
      </div>
      <div className="relative">
        <Label
          htmlFor="y"
          className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-white pointer-events-none bg-[#4caf50] w-5 h-5 flex items-center justify-center rounded-[1px]"
        >
          Y
        </Label>
        <NumberInput
          type="number"
          value={roundNum(anim.to?.y ?? 0, 2)}
          onChange={(e) =>
            commitNumber(e.target.value, v => updateAnimation(anim.id, {
              to: { ...anim.to, y: v },
            }))
          }
          className="h-7 pl-8 text-xs"
        />
      </div>
    </div>
  );

  return (
    <div
      className={cn("rounded-sm border bg-card/50 p-3 transition-colors", isExpanded && "space-y-3")}
      // Anywhere on the card, so the menu is reachable whether it is collapsed
      // to a header or expanded past the bottom of the panel.
      onContextMenu={(e) => onCardContextMenu(e, anim.id)}
      // Clicking anywhere in a card makes it the animation the shortcuts act on.
      // The id doubles as the timeline clip's, so the two panels agree on which
      // animation is being worked on rather than each keeping its own idea.
      onPointerDownCapture={() => onCardFocus(anim.id)}
    >
      <div
        className="flex items-center justify-between cursor-pointer select-none group"
        onClick={() => setIsExpanded(!isExpanded)}
      >
        <div className="flex items-center gap-2 min-w-0">
          <ChevronRight className={cn("w-3.5 h-3.5 text-muted-foreground shrink-0 transition-transform duration-200", isExpanded && "rotate-90")} />
          <span className="text-xs font-bold uppercase px-2 py-0.5 rounded-md flex items-center gap-1.5 min-w-0">
            {TypeIcon && <TypeIcon className={cn("w-5 h-5 p-[1px] rounded-full shrink-0", typeColor)} />}
            <RenameField
              id={anim.id}
              value={animLabel}
              // The stored name, not the label: an unnamed animation shows its
              // type, and starting the box with that would make the user clear
              // a word they never typed.
              editValue={anim.name ?? ''}
              placeholder={animTypeLabel}
              onCommit={(name) => updateAnimation(anim.id, { name }, DISCRETE_EDIT)}
              // Wide enough for a short phrase and no wider: the header also
              // carries an icon, a duration and three buttons, and a box sized
              // for a whole sentence pushed them off the end of the panel.
              // `min-w-0` lets it give way further still when space is tight.
              wrapperClassName="w-28 min-w-0 shrink"
              textClassName="truncate"
              inputClassName="text-xs font-bold uppercase px-1 py-0"
            />
          </span>
          {!isExpanded && (
            <span className="text-xs text-muted-foreground/70 truncate ml-1">
              {isPointAnimation(anim) || !anim.duration
                ? 'keyframe'
                : `${roundNum(anim.duration / 1000, 2)}s`}
              {anim.delay ? ` (+${roundNum(anim.delay / 1000, 2)}s)` : ''}
            </span>
          )}
        </div>
        {/* Kept out of the way until the card is being worked on. They hold
            their space rather than appearing, so the header does not reflow
            under the pointer on the way to them. */}
        <div
          className={cn(
            "flex items-center gap-1 shrink-0 transition-opacity",
            isExpanded ? "opacity-100" : "opacity-0 group-hover:opacity-100",
          )}
        >
          {isPathAnim && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className={cn(
                "h-6 w-6 shrink-0 transition-colors",
                isEditingPath
                  ? "bg-primary/20 text-primary hover:bg-primary/30"
                  : "text-muted-foreground hover:text-foreground hover:bg-accent"
              )}
              title={isEditingPath ? "Finish Editing Path on Canvas" : "Edit Path on Canvas"}
              onClick={(e) => {
                e.stopPropagation();
                setPathEditingAnimId(isEditingPath ? null : anim.id);
              }}
            >
              <Pencil className="w-3.5 h-3.5" />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            title="Delete Animation"
            className="h-6 w-6 text-destructive hover:text-destructive hover:bg-destructive/10 shrink-0"
            onClick={(e) => {
              e.stopPropagation();
              handleRemoveAnimation(anim.id);
            }}
          >
            <Trash2 className="w-3 h-3" />
          </Button>
        </div>
      </div>

      {isExpanded && (
        <>

          {isCompoundAnim && anim.type === AnimationType.Text && (
            <TextAnimationFields
              size="card"
              value={textAnim}
              onChange={spec => updateAnimation(anim.id, { textAnim: spec })}
              onCommit={spec => updateAnimation(anim.id, { textAnim: spec }, DISCRETE_EDIT)}
            />
          )}

          {isCompoundAnim && anim.type === AnimationType.VideoFreeze && (
            <div className="pb-2 mb-2 flex items-center justify-between">
              <Label className="text-xs">
                {anim.to?.videoFreezeTime === -1 ? 'Unfreeze Video' : 'Freeze Video'}
              </Label>
              <Switch
                checked={anim.to?.videoFreezeTime !== -1}
                onCheckedChange={(checked) => updateAnimation(anim.id, { to: { ...anim.to, videoFreezeTime: checked ? undefined : -1 } }, DISCRETE_EDIT)}
              />
            </div>
          )}

          {isCompoundAnim && anim.type === AnimationType.Direct && (
            <div className="">
              <div className="flex items-center justify-between mb-1">
                <Label className="text-xs uppercase text-muted-foreground">
                  Target
                </Label>
              </div>
              {renderToCoordinates()}
            </div>
          )}

          {isCompoundAnim && anim.type === AnimationType.Waypoints && anim.waypoints && (
            <div>
              {renderWaypoints()}
            </div>
          )}

          {isCompoundAnim && anim.type === AnimationType.Bezier && (
            <div>
              {renderBezierPoints()}
            </div>
          )}

          {/* Waypoints / Bezier /Direct — shared target properties */}
          {isCompoundAnim && isCompoundPathAnimType(anim.type) && (
            <div className="space-y-3 pt-2 border-t border-white/5">
              <Label className="text-xs uppercase text-muted-foreground">Target Properties</Label>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <div className="relative">
                    <Label htmlFor="width" className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-[#e5e2e1] pointer-events-none bg-[#353535] w-5 h-5 flex items-center justify-center rounded-[1px]">
                      W
                    </Label>
                    <NumberInput
                      type="number" step="1"
                      value={roundNum(anim.to?.width ?? (selectedObject?.props.width || 0), 2)}
                      onChange={e => commitNumber(e.target.value, v => updateAnimation(anim.id, { to: { ...(anim.to || {}), width: Math.round(v) } }))}
                      className="h-7 pl-8 text-xs tabular-nums"
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="relative">
                    <Label htmlFor="height" className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-[#e5e2e1] pointer-events-none bg-[#353535] w-5 h-5 flex items-center justify-center rounded-[1px]">
                      H
                    </Label>
                    <NumberInput
                      type="number" step="1"
                      value={roundNum(anim.to?.height ?? (selectedObject?.props.height || 0), 2)}
                      onChange={e => commitNumber(e.target.value, v => updateAnimation(anim.id, { to: { ...(anim.to || {}), height: Math.round(v) } }))}
                      className="h-7 pl-8 text-xs tabular-nums"
                    />
                  </div>
                </div>
              </div>

              <NumericSliderField
                label="Rotate"
                value={anim.to?.rotate || 0}
                onChange={(v) => updateAnimation(anim.id, { to: { ...(anim.to || {}), rotate: v } })}
                min={-360}
                max={360}
                step={1}
                unit="°"
                readoutClassName="text-xs tabular-nums text-muted-foreground"
                controlsClassName="flex items-center gap-2"
                inputClassName="h-7 w-14 text-xs px-1.5 text-right tabular-nums"
              />

              <div className="grid grid-cols-2 gap-3">
                <NumericSliderField
                  label="Scale"
                  property="scale"
                  value={anim.to?.scale || 1}
                  onChange={(v) => updateAnimation(anim.id, { to: { ...(anim.to || {}), scale: v } })}
                  unit="x"
                  readoutClassName="text-xs tabular-nums text-muted-foreground"
                  controlsClassName="flex items-center gap-1.5"
                  inputClassName="h-7 w-12 text-xs px-1.5 text-right tabular-nums"
                />
                <NumericSliderField
                  label="Opacity"
                  value={anim.to?.opacity ?? 1}
                  onChange={(v) => updateAnimation(anim.id, { to: { ...(anim.to || {}), opacity: v } })}
                  min={0}
                  max={1}
                  step={0.01}
                  displayScale={100}
                  clamp
                  unit="%"
                  readoutClassName="text-xs tabular-nums text-muted-foreground"
                  controlsClassName="flex items-center gap-1.5"
                  inputClassName="h-7 w-12 text-xs px-1.5 text-right tabular-nums"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <NumericSliderField
                  label="Skew X"
                  property="skewX"
                  value={anim.to?.skewX ?? 0}
                  onChange={(v) => updateAnimation(anim.id, { to: { ...(anim.to || {}), skewX: v } })}
                  unit="°"
                  readoutClassName="text-xs tabular-nums text-muted-foreground"
                  controlsClassName="flex items-center gap-1.5"
                  inputClassName="h-7 w-12 text-xs px-1.5 text-right tabular-nums"
                />
                <NumericSliderField
                  label="Skew Y"
                  property="skewY"
                  value={anim.to?.skewY ?? 0}
                  onChange={(v) => updateAnimation(anim.id, { to: { ...(anim.to || {}), skewY: v } })}
                  unit="°"
                  readoutClassName="text-xs tabular-nums text-muted-foreground"
                  controlsClassName="flex items-center gap-1.5"
                  inputClassName="h-7 w-12 text-xs px-1.5 text-right tabular-nums"
                />
              </div>

              {hasCornerRadius(primaryType) && (
                <NumericSliderField
                  label="Corner Radius"
                  property="cornerRadius"
                  value={anim.to?.cornerRadius || 0}
                  onChange={(v) => updateAnimation(anim.id, { to: { ...(anim.to || {}), cornerRadius: v } })}
                  unit="px"
                  readoutClassName="text-xs tabular-nums text-muted-foreground"
                  controlsClassName="flex items-center gap-2"
                  inputClassName="h-7 w-14 text-xs px-1.5 text-right tabular-nums"
                />
              )}

              {(primaryType === 'image' || primaryType === 'svg' || primaryType === 'video') && (
                <NumericSliderField
                  label="Blur"
                  value={anim.to?.blur || 0}
                  onChange={(v) => updateAnimation(anim.id, { to: { ...(anim.to || {}), blur: v } })}
                  min={0}
                  max={100}
                  step={1}
                  unit="%"
                  readoutClassName="text-xs tabular-nums text-muted-foreground"
                  controlsClassName="flex items-center gap-2"
                  inputClassName="h-7 w-14 text-xs px-1.5 text-right tabular-nums"
                />
              )}

              {renderPathBehaviour()}
            </div>
          )}

          {isSinglePropertyAnim && (
            <div className="space-y-3 pt-2">
              {anim.type === AnimationType.Scale && (
                <div className="space-y-3">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs">Initial Value</Label>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 w-6 p-0 hover:bg-accent text-muted-foreground hover:text-foreground shrink-0"
                        onClick={() => updateAnimation(anim.id, { hasCustomFrom: !anim.hasCustomFrom }, DISCRETE_EDIT)}
                      >
                        {anim.hasCustomFrom ? <Minus className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                      </Button>
                    </div>
                    <Separator className="" />
                    {anim.hasCustomFrom && (
                      <NumericSliderField
                        label="Initial Scale"
                        property="scale"
                        value={anim.from?.scale ?? 1}
                        onChange={(v) => updateAnimation(anim.id, { from: { ...anim.from, scale: v }, hasCustomFrom: true })}
                        unit="x"
                        className="space-y-1 pt-1"
                        readoutClassName="text-xs tabular-nums text-muted-foreground"
                        controlsClassName="flex items-center gap-2"
                        inputClassName="h-7 w-14 text-xs px-1.5 text-right tabular-nums"
                      />
                    )}
                  </div>
                  <NumericSliderField
                    label="Target Scale"
                    property="scale"
                    value={anim.to?.scale ?? 1}
                    onChange={(v) => updateAnimation(anim.id, { to: { ...anim.to, scale: v } })}
                    unit="x"
                    readoutClassName="text-xs tabular-nums text-muted-foreground"
                    controlsClassName="flex items-center gap-2"
                    inputClassName="h-7 w-14 text-xs px-1.5 text-right tabular-nums"
                  />
                </div>
              )}

              {anim.type === AnimationType.Rotate && (
                <div className="space-y-3">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs">Initial Value</Label>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 w-6 p-0 hover:bg-accent text-muted-foreground hover:text-foreground shrink-0"
                        onClick={() => updateAnimation(anim.id, { hasCustomFrom: !anim.hasCustomFrom }, DISCRETE_EDIT)}
                      >
                        {anim.hasCustomFrom ? <Minus className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                      </Button>
                    </div>
                    <Separator className="" />
                    {anim.hasCustomFrom && (
                      <NumericSliderField
                        label="Initial Rotation"
                        value={anim.from?.rotate ?? 0}
                        onChange={(v) => updateAnimation(anim.id, { from: { ...anim.from, rotate: v }, hasCustomFrom: true })}
                        min={-360}
                        max={360}
                        step={1}
                        unit="°"
                        className="space-y-1 pt-1"
                        readoutClassName="text-xs tabular-nums text-muted-foreground"
                        controlsClassName="flex items-center gap-2"
                        inputClassName="h-7 w-14 text-xs px-1.5 text-right tabular-nums"
                      />
                    )}
                  </div>
                  <NumericSliderField
                    label="Target Rotation"
                    value={anim.to?.rotate ?? 0}
                    onChange={(v) => updateAnimation(anim.id, { to: { ...anim.to, rotate: v } })}
                    min={-360}
                    max={360}
                    step={1}
                    unit="°"
                    readoutClassName="text-xs tabular-nums text-muted-foreground"
                    controlsClassName="flex items-center gap-2"
                    inputClassName="h-7 w-14 text-xs px-1.5 text-right tabular-nums"
                  />
                </div>
              )}

              {anim.type === AnimationType.Move && (
                <div className="space-y-3">
                  {!anim.waypoints && !anim.bezier && !anim.objectPath && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <Label className="text-xs">Initial Value</Label>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-6 w-6 p-0 hover:bg-accent text-muted-foreground hover:text-foreground shrink-0"
                          onClick={() => updateAnimation(anim.id, { hasCustomFrom: !anim.hasCustomFrom }, DISCRETE_EDIT)}
                        >
                          {anim.hasCustomFrom ? <Minus className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                        </Button>
                      </div>
                      <Separator className="" />
                      {anim.hasCustomFrom && (
                        <div className="space-y-1 pt-1">
                          <Label className="text-xs uppercase text-muted-foreground">Initial Position</Label>
                          <div className="grid grid-cols-2 gap-2">
                            <div className="relative">
                              <Label htmlFor="x" className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-white pointer-events-none bg-slate-500 w-5 h-5 flex items-center justify-center rounded-[1px]">
                                X
                              </Label>
                              <NumberInput
                                type="number" value={roundNum(anim.from?.x ?? 0, 2)}
                                onChange={e => commitNumber(e.target.value, v => updateAnimation(anim.id, { from: { ...anim.from, x: v }, hasCustomFrom: true }))}
                                className="h-7 pl-8 text-xs"
                              />
                            </div>
                            <div className="relative">
                              <Label htmlFor="y" className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-white pointer-events-none bg-slate-500 w-5 h-5 flex items-center justify-center rounded-[1px]">
                                Y
                              </Label>
                              <NumberInput
                                type="number" value={roundNum(anim.from?.y ?? 0, 2)}
                                onChange={e => commitNumber(e.target.value, v => updateAnimation(anim.id, { from: { ...anim.from, y: v }, hasCustomFrom: true }))}
                                className="h-7 pl-8 text-xs"
                              />
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  <div className="space-y-1">
                    {!anim.waypoints && !anim.bezier && !anim.objectPath && (
                      <>
                        <div className="flex items-center justify-between mb-1">
                          <Label className="text-xs uppercase text-muted-foreground">Target Position</Label>
                        </div>
                        {renderToCoordinates()}
                      </>
                    )}
                    {anim.waypoints && renderWaypoints()}
                    {anim.bezier && renderBezierPoints()}
                    {anim.objectPath && (
                      <ObjectPathFields
                        value={anim.objectPath}
                        onChange={repointObjectPath}
                        animatedObjectId={anim.objId}
                        size="card"
                      />
                    )}
                  </div>
                  {renderPathBehaviour()}
                </div>
              )}

              {anim.type === AnimationType.Opacity && (
                <div className="space-y-3">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs">Initial Value</Label>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 w-6 p-0 hover:bg-accent text-muted-foreground hover:text-foreground shrink-0"
                        onClick={() => updateAnimation(anim.id, { hasCustomFrom: !anim.hasCustomFrom }, DISCRETE_EDIT)}
                      >
                        {anim.hasCustomFrom ? <Minus className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                      </Button>
                    </div>
                    <Separator className="" />
                    {anim.hasCustomFrom && (
                      <NumericSliderField
                        label="Initial Opacity"
                        value={anim.from?.opacity ?? 1}
                        onChange={(v) => updateAnimation(anim.id, { from: { ...anim.from, opacity: v }, hasCustomFrom: true })}
                        min={0}
                        max={1}
                        step={0.01}
                        displayScale={100}
                        clamp
                        unit="%"
                        className="space-y-1 pt-1"
                        readoutClassName="text-xs tabular-nums text-muted-foreground"
                        controlsClassName="flex items-center gap-2"
                        inputClassName="h-7 w-14 text-xs px-1.5 text-right tabular-nums"
                      />
                    )}
                  </div>
                  <NumericSliderField
                    label="Target Opacity"
                    value={anim.to?.opacity ?? 1}
                    onChange={(v) => updateAnimation(anim.id, { to: { ...anim.to, opacity: v } })}
                    min={0}
                    max={1}
                    step={0.01}
                    displayScale={100}
                    clamp
                    unit="%"
                    readoutClassName="text-xs tabular-nums text-muted-foreground"
                    controlsClassName="flex items-center gap-2"
                    inputClassName="h-7 w-14 text-xs px-1.5 text-right tabular-nums"
                  />
                </div>
              )}

              {anim.type === AnimationType.Color && (
                <div className="space-y-3">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs">Initial Value</Label>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 w-6 p-0 hover:bg-accent text-muted-foreground hover:text-foreground shrink-0"
                        onClick={() => updateAnimation(anim.id, { hasCustomFrom: !anim.hasCustomFrom }, DISCRETE_EDIT)}
                      >
                        {anim.hasCustomFrom ? <Minus className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                      </Button>
                    </div>
                    <Separator className="" />
                    {anim.hasCustomFrom && (
                      <div className="space-y-1 pt-1">
                        <div className="flex items-center justify-between">
                          <Label className="text-xs">Initial Color</Label>
                          <Popover onOpenChange={(open) => setActiveGradientObjId(open ? anim.objId : null)}>
                            <PopoverTrigger asChild>
                              <button
                                type="button"
                                className="h-9 flex items-center gap-2 px-2.5 border border-border bg-accent/50 transition-colors shadow-xs group"
                              >
                                <span className="text-xs text-foreground tracking-wide uppercase">
                                  {hexDigits(resolveFillStop(anim.from ?? {}))}
                                </span>
                                <div
                                  className="h-4 w-4 rounded-[3px] transition-transform"
                                  style={{ background: fillPreviewBackground(anim.from ?? {}) }}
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
                                    (anim.from?.gradientType || 'solid') === 'solid' ? "bg-background text-foreground shadow-xs font-medium" : "text-muted-foreground hover:text-foreground"
                                  )}
                                  onClick={() => {
                                    setActiveGradientObjId(null);
                                    updateAnimation(anim.id, { from: { ...anim.from, gradientType: 'solid' }, hasCustomFrom: true }, DISCRETE_EDIT);
                                  }}
                                >
                                  <Square className="w-3.5 h-3.5" />
                                  Solid
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className={cn(
                                    "flex-1 h-7 text-xs gap-1.5 rounded-[4px]",
                                    anim.from?.gradientType === 'linear' ? "bg-background text-foreground shadow-xs font-medium" : "text-muted-foreground hover:text-foreground"
                                  )}
                                  onClick={() => {
                                    setActiveGradientObjId(anim.objId);
                                    updateAnimation(anim.id, { from: { ...anim.from, gradientType: 'linear' }, hasCustomFrom: true }, DISCRETE_EDIT);
                                  }}
                                >
                                  <Grid2X2 className="w-3.5 h-3.5" />
                                  Linear
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className={cn(
                                    "flex-1 h-7 text-xs gap-1.5 rounded-[4px]",
                                    anim.from?.gradientType === 'radial' ? "bg-background text-foreground shadow-xs font-medium" : "text-muted-foreground hover:text-foreground"
                                  )}
                                  onClick={() => {
                                    setActiveGradientObjId(anim.objId);
                                    updateAnimation(anim.id, { from: { ...anim.from, gradientType: 'radial' }, hasCustomFrom: true }, DISCRETE_EDIT);
                                  }}
                                >
                                  <Sun className="w-3.5 h-3.5" />
                                  Radial
                                </Button>
                              </div>

                              {(anim.from?.gradientType || 'solid') === 'solid' ? (
                                <div className="space-y-2">
                                  <Label className="text-[10px] uppercase text-muted-foreground font-semibold">Solid Color</Label>
                                  <ColorField
                                    className="flex gap-2"
                                    value={anim.from?.gradientColor1 ?? anim.from?.color ?? anim.from?.textColor ?? '#ffffff'}
                                    alpha={anim.from?.colorOpacity ?? 1}
                                    onAlphaChange={(a) => updateAnimation(anim.id, { from: { ...anim.from, colorOpacity: a }, hasCustomFrom: true })}
                                    onChange={(hex) => {
                                        const cKey = primaryType === 'text' ? 'textColor' : 'color';
                                        updateAnimation(anim.id, { from: { ...anim.from, [cKey]: hex, gradientColor1: hex }, hasCustomFrom: true });
                                      }}
                                    swatchClassName="h-8 w-12 p-0"
                                    textClassName="h-8 flex-1 text-xs"
                                  />
                                </div>
                              ) : (
                                <div className="space-y-3">
                                  <div>
                                    <Label className="text-[10px] uppercase text-muted-foreground font-semibold">
                                      {anim.from?.gradientType === 'radial' ? 'Center Color (Color 1)' : 'Start Color (Color 1)'}
                                    </Label>
                                    <ColorField
                                      className="flex gap-2 pt-1"
                                      value={anim.from?.gradientColor1 ?? anim.from?.color ?? anim.from?.textColor ?? '#ffffff'}
                                      alpha={resolveGradientStartOpacity(anim.from ?? {})}
                                      onAlphaChange={(a) => updateAnimation(anim.id, { from: { ...anim.from, gradientColor1Opacity: a }, hasCustomFrom: true })}
                                      onChange={(hex) => updateAnimation(anim.id, { from: { ...anim.from, gradientColor1: hex }, hasCustomFrom: true })}
                                      swatchClassName="h-8 w-12 p-0"
                                      textClassName="h-8 flex-1 text-xs"
                                    />
                                  </div>
                                  <div>
                                    <Label className="text-[10px] uppercase text-muted-foreground font-semibold">
                                      {anim.from?.gradientType === 'radial' ? 'Outer Color (Color 2)' : 'End Color (Color 2)'}
                                    </Label>
                                    <ColorField
                                      className="flex gap-2 pt-1"
                                      value={anim.from?.gradientColor2 || '#000000'}
                                      alpha={resolveGradientEndOpacity(anim.from ?? {})}
                                      onAlphaChange={(a) => updateAnimation(anim.id, { from: { ...anim.from, gradientColor2Opacity: a }, hasCustomFrom: true })}
                                      onChange={(hex) => updateAnimation(anim.id, { from: { ...anim.from, gradientColor2: hex }, hasCustomFrom: true })}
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
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs">Target Color</Label>
                      <Popover onOpenChange={(open) => setActiveGradientObjId(open ? anim.objId : null)}>
                        <PopoverTrigger asChild>
                          <button
                            type="button"
                            className="h-9 flex items-center gap-2 px-2.5 border border-border bg-accent/50 transition-colors shadow-xs group"
                          >
                            <span className="text-xs text-foreground tracking-wide uppercase">
                              {hexDigits(resolveFillStop(anim.to ?? {}))}
                            </span>
                            <div
                              className="h-4 w-4 rounded-[3px] transition-transform"
                              style={{ background: fillPreviewBackground(anim.to ?? {}) }}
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
                                (anim.to?.gradientType || 'solid') === 'solid' ? "bg-background text-foreground shadow-xs font-medium" : "text-muted-foreground hover:text-foreground"
                              )}
                              onClick={() => {
                                setActiveGradientObjId(null);
                                updateAnimation(anim.id, { to: { ...anim.to, gradientType: 'solid' } }, DISCRETE_EDIT);
                              }}
                            >
                              <Square className="w-3.5 h-3.5" />
                              Solid
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className={cn(
                                "flex-1 h-7 text-xs gap-1.5 rounded-[4px]",
                                anim.to?.gradientType === 'linear' ? "bg-background text-foreground shadow-xs font-medium" : "text-muted-foreground hover:text-foreground"
                              )}
                              onClick={() => {
                                setActiveGradientObjId(anim.objId);
                                updateAnimation(anim.id, { to: { ...anim.to, gradientType: 'linear' } }, DISCRETE_EDIT);
                              }}
                            >
                              <Grid2X2 className="w-3.5 h-3.5" />
                              Linear
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className={cn(
                                "flex-1 h-7 text-xs gap-1.5 rounded-[4px]",
                                anim.to?.gradientType === 'radial' ? "bg-background text-foreground shadow-xs font-medium" : "text-muted-foreground hover:text-foreground"
                              )}
                              onClick={() => {
                                setActiveGradientObjId(anim.objId);
                                updateAnimation(anim.id, { to: { ...anim.to, gradientType: 'radial' } }, DISCRETE_EDIT);
                              }}
                            >
                              <Sun className="w-3.5 h-3.5" />
                              Radial
                            </Button>
                          </div>

                          {(anim.to?.gradientType || 'solid') === 'solid' ? (
                            <div className="space-y-2">
                              <Label className="text-[10px] uppercase text-muted-foreground font-semibold">Solid Color</Label>
                              <ColorField
                                className="flex gap-2"
                                value={anim.to?.gradientColor1 ?? anim.to?.color ?? anim.to?.textColor ?? '#ffffff'}
                                alpha={anim.to?.colorOpacity ?? 1}
                                onAlphaChange={(a) => updateAnimation(anim.id, { to: { ...anim.to, colorOpacity: a } })}
                                onChange={(hex) => {
                                    const cKey = primaryType === 'text' ? 'textColor' : 'color';
                                    updateAnimation(anim.id, { to: { ...anim.to, [cKey]: hex, gradientColor1: hex } });
                                  }}
                                swatchClassName="h-8 w-12 p-0"
                                textClassName="h-8 flex-1 text-xs"
                              />
                            </div>
                          ) : (
                            <div className="space-y-3">
                              <div>
                                <Label className="text-[10px] uppercase text-muted-foreground font-semibold">
                                  {anim.to?.gradientType === 'radial' ? 'Center Color (Color 1)' : 'Start Color (Color 1)'}
                                </Label>
                                <ColorField
                                  className="flex gap-2 pt-1"
                                  value={anim.to?.gradientColor1 ?? anim.to?.color ?? anim.to?.textColor ?? '#ffffff'}
                                  alpha={resolveGradientStartOpacity(anim.to ?? {})}
                                  onAlphaChange={(a) => updateAnimation(anim.id, { to: { ...anim.to, gradientColor1Opacity: a } })}
                                  onChange={(hex) => updateAnimation(anim.id, { to: { ...anim.to, gradientColor1: hex } })}
                                  swatchClassName="h-8 w-12 p-0"
                                  textClassName="h-8 flex-1 text-xs"
                                />
                              </div>
                              <div>
                                <Label className="text-[10px] uppercase text-muted-foreground font-semibold">
                                  {anim.to?.gradientType === 'radial' ? 'Outer Color (Color 2)' : 'End Color (Color 2)'}
                                </Label>
                                <ColorField
                                  className="flex gap-2 pt-1"
                                  value={anim.to?.gradientColor2 || '#000000'}
                                  alpha={resolveGradientEndOpacity(anim.to ?? {})}
                                  onAlphaChange={(a) => updateAnimation(anim.id, { to: { ...anim.to, gradientColor2Opacity: a } })}
                                  onChange={(hex) => updateAnimation(anim.id, { to: { ...anim.to, gradientColor2: hex } })}
                                  swatchClassName="h-8 w-12 p-0"
                                  textClassName="h-8 flex-1 text-xs"
                                />
                              </div>
                            </div>
                          )}

                          {anim.to?.gradientType === 'linear' && (
                            <div className="pt-1 border-t border-border/50">
                              <Label className="text-[10px] uppercase text-muted-foreground font-semibold">Direction Presets</Label>
                              <div className="grid grid-cols-4 gap-1 pt-1">
                                <Button variant="outline" size="sm" className="h-7 text-xs px-1" onClick={() => updateAnimation(anim.id, { to: { ...anim.to, gradientStart: { x: 0, y: 0.5 }, gradientEnd: { x: 1, y: 0.5 } } })}>→</Button>
                                <Button variant="outline" size="sm" className="h-7 text-xs px-1" onClick={() => updateAnimation(anim.id, { to: { ...anim.to, gradientStart: { x: 0.5, y: 0 }, gradientEnd: { x: 0.5, y: 1 } } })}>↓</Button>
                                <Button variant="outline" size="sm" className="h-7 text-xs px-1" onClick={() => updateAnimation(anim.id, { to: { ...anim.to, gradientStart: { x: 0, y: 0 }, gradientEnd: { x: 1, y: 1 } } })}>↘</Button>
                                <Button variant="outline" size="sm" className="h-7 text-xs px-1" onClick={() => updateAnimation(anim.id, { to: { ...anim.to, gradientStart: { x: 0, y: 1 }, gradientEnd: { x: 1, y: 0 } } })}>↗</Button>
                              </div>
                            </div>
                          )}

                          {anim.to?.gradientType === 'radial' && (
                            <NumericSliderField
                              label="Radius"
                              value={anim.to?.radialRadius !== undefined ? anim.to.radialRadius : 0.5}
                              onChange={(v) => updateAnimation(anim.id, { to: { ...anim.to, radialRadius: v } })}
                              min={0.05}
                              max={2}
                              step={0.01}
                              displayScale={100}
                              unit="%"
                              className="pt-1 border-t border-border/50"
                              labelClassName={POPOVER_LABEL_CLASS}
                              controlsClassName="flex gap-2 items-center pt-1"
                            />
                          )}

                        </PopoverContent>
                      </Popover>
                    </div>
                  </div>
                </div>
              )}

              {anim.type === AnimationType.Shadow && (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs">Initial Value</Label>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 w-6 p-0 hover:bg-accent text-muted-foreground hover:text-foreground shrink-0"
                        onClick={() => updateAnimation(anim.id, { hasCustomFrom: !anim.hasCustomFrom }, DISCRETE_EDIT)}
                      >
                        {anim.hasCustomFrom ? <Minus className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                      </Button>
                    </div>
                    <Separator className="" />
                    {anim.hasCustomFrom && (
                      <div className="space-y-2 pt-1">
                        <Label className="text-xs uppercase text-muted-foreground">Initial Shadow</Label>
                        <div>
                          <Label className="text-xs">Color</Label>
                          <ColorField
                            className="flex gap-1"
                            value={anim.from?.shadowColor ?? '#000000'}
                            alpha={anim.from?.shadowOpacity ?? 1}
                            onAlphaChange={(a) => updateAnimation(anim.id, { from: { ...anim.from, shadow: true, shadowOpacity: a }, hasCustomFrom: true })}
                            onChange={(hex) => updateAnimation(anim.id, { from: { ...anim.from, shadow: true, shadowColor: hex }, hasCustomFrom: true })}
                            swatchClassName="h-7 w-8 p-0"
                            textClassName="h-7 flex-1 text-xs px-1"
                          />
                        </div>
                        <NumericSliderField
                          label="Blur"
                          property="shadowBlur"
                          value={anim.from?.shadowBlur ?? 5}
                          onChange={(v) => updateAnimation(anim.id, {
                                                          from: {
                                                            ...anim.from,
                                                            shadow: true,
                                                            shadowBlur: v,
                                                          },
                                                          hasCustomFrom: true,
                                                        })}
                          unit="px"
                          className="relative"
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <Label className="text-xs">X Offset</Label>
                            <NumberInput type="number" value={roundNum(anim.from?.shadowOffsetX ?? 0, 2)} onChange={e => commitNumber(e.target.value, v => updateAnimation(anim.id, { from: { ...anim.from, shadow: true, shadowOffsetX: v }, hasCustomFrom: true }))} className="h-7 text-xs" />
                          </div>
                          <div>
                            <Label className="text-xs">Y Offset</Label>
                            <NumberInput type="number" value={roundNum(anim.from?.shadowOffsetY ?? 0, 2)} onChange={e => commitNumber(e.target.value, v => updateAnimation(anim.id, { from: { ...anim.from, shadow: true, shadowOffsetY: v }, hasCustomFrom: true }))} className="h-7 text-xs" />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Label className="text-xs uppercase text-muted-foreground">Target Shadow</Label>
                    <div className="space-y-2">
                      <div>
                        <Label className="text-xs">Color</Label>
                        <ColorField
                          className="flex gap-1"
                          value={anim.to?.shadowColor ?? '#000000'}
                          alpha={anim.to?.shadowOpacity ?? 1}
                          onAlphaChange={(a) => updateAnimation(anim.id, { to: { ...anim.to, shadow: true, shadowOpacity: a } })}
                          onChange={(hex) => updateAnimation(anim.id, { to: { ...anim.to, shadow: true, shadowColor: hex } })}
                          swatchClassName="h-7 w-8 p-0"
                          textClassName="h-7 flex-1 text-xs px-1"
                        />
                      </div>
                      <NumericSliderField
                        label="Blur"
                        property="shadowBlur"
                        value={anim.to?.shadowBlur ?? 5}
                        onChange={(v) => updateAnimation(anim.id, {
                                                      to: {
                                                        ...anim.to,
                                                        shadow: true,
                                                        shadowBlur: v,
                                                      },
                                                    })}
                        unit="px"
                        className=""
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <Label className="text-xs">X Offset</Label>
                          <NumberInput type="number" value={roundNum(anim.to?.shadowOffsetX ?? 0, 2)} onChange={e => commitNumber(e.target.value, v => updateAnimation(anim.id, { to: { ...anim.to, shadow: true, shadowOffsetX: v } }))} className="h-7 text-xs" />
                        </div>
                        <div>
                          <Label className="text-xs">Y Offset</Label>
                          <NumberInput type="number" value={roundNum(anim.to?.shadowOffsetY ?? 0, 2)} onChange={e => commitNumber(e.target.value, v => updateAnimation(anim.id, { to: { ...anim.to, shadow: true, shadowOffsetY: v } }))} className="h-7 text-xs" />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {anim.type === AnimationType.Visibility && (
                <div className="space-y-2">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs">Initial Value</Label>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 w-6 p-0 hover:bg-accent text-muted-foreground hover:text-foreground shrink-0"
                        onClick={() => updateAnimation(anim.id, { hasCustomFrom: !anim.hasCustomFrom }, DISCRETE_EDIT)}
                      >
                        {anim.hasCustomFrom ? <Minus className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                      </Button>
                    </div>
                    <Separator className="" />
                    {anim.hasCustomFrom && (
                      <div className="flex items-center justify-between pt-1 mb-3">
                        <Label className="text-xs">Initial Visibility</Label>
                        <Switch
                          checked={anim.from?.display !== false}
                          onCheckedChange={checked => updateAnimation(anim.id, { from: { ...anim.from, display: checked }, hasCustomFrom: true })}
                        />
                      </div>
                    )}
                  </div>
                  <div className="flex items-center justify-between">
                    <Label className="text-xs">Target Visibility</Label>
                    <Switch
                      checked={anim.to?.display !== false}
                      onCheckedChange={checked => updateAnimation(anim.id, { to: { ...anim.to, display: checked } })}
                    />
                  </div>
                </div>
              )}

              {anim.type === AnimationType.Resize && (
                <div className="space-y-3">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs">Initial Value</Label>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 w-6 p-0 hover:bg-accent text-muted-foreground hover:text-foreground shrink-0"
                        onClick={() => updateAnimation(anim.id, { hasCustomFrom: !anim.hasCustomFrom }, DISCRETE_EDIT)}
                      >
                        {anim.hasCustomFrom ? <Minus className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                      </Button>
                    </div>
                    <Separator className="" />
                    {anim.hasCustomFrom && (
                      <div className="space-y-1 pt-1">
                        <Label className="text-xs uppercase text-muted-foreground">Initial Size</Label>
                        <div className="grid grid-cols-2 gap-2">
                          <div className="relative">
                            <Label htmlFor="width" className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-[#e5e2e1] pointer-events-none bg-[#353535] w-5 h-5 flex items-center justify-center rounded-[1px]">
                              W
                            </Label>
                            <NumberInput
                              type="number" value={roundNum(anim.from?.width ?? 100, INPUT_DECIMALS)}
                              onChange={e => commitNumber(e.target.value, v => updateAnimation(anim.id, { from: { ...anim.from, width: v }, hasCustomFrom: true }))}
                              className="h-7 pl-8 text-xs"
                            />
                          </div>
                          <div className="relative">
                            <Label htmlFor="height" className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-[#e5e2e1] pointer-events-none bg-[#353535] w-5 h-5 flex items-center justify-center rounded-[1px]">
                              H
                            </Label>
                            <NumberInput
                              type="number" value={roundNum(anim.from?.height ?? 100, INPUT_DECIMALS)}
                              onChange={e => commitNumber(e.target.value, v => updateAnimation(anim.id, { from: { ...anim.from, height: v }, hasCustomFrom: true }))}
                              className="h-7 pl-8 text-xs"
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                  <div>
                    <Label className="text-xs uppercase text-muted-foreground">Target Size</Label>
                    <div className="grid grid-cols-2 gap-2 mt-1">
                      <div className="relative">
                        <Label htmlFor="width" className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-[#e5e2e1] pointer-events-none bg-[#353535] w-5 h-5 flex items-center justify-center rounded-[1px]">
                          W
                        </Label>
                        <NumberInput
                          type="number" value={roundNum(anim.to?.width ?? 100, INPUT_DECIMALS)}
                          onChange={e => commitNumber(e.target.value, v => updateAnimation(anim.id, { to: { ...anim.to, width: v } }))}
                          className="h-7 pl-8 text-xs"
                        />
                      </div>
                      <div className="relative">
                        <Label htmlFor="height" className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] font-bold text-[#e5e2e1] pointer-events-none bg-[#353535] w-5 h-5 flex items-center justify-center rounded-[1px]">
                          H
                        </Label>
                        <NumberInput
                          type="number" value={roundNum(anim.to?.height ?? 100, INPUT_DECIMALS)}
                          onChange={e => commitNumber(e.target.value, v => updateAnimation(anim.id, { to: { ...anim.to, height: v } }))}
                          className="h-7 pl-8 text-xs"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {anim.type === AnimationType.CornerRadius && (
                <div className="space-y-3">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs">Initial Value</Label>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 w-6 p-0 hover:bg-accent text-muted-foreground hover:text-foreground shrink-0"
                        onClick={() => updateAnimation(anim.id, { hasCustomFrom: !anim.hasCustomFrom }, DISCRETE_EDIT)}
                      >
                        {anim.hasCustomFrom ? <Minus className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                      </Button>
                    </div>
                    <Separator className="" />
                    {anim.hasCustomFrom && (
                      <NumericSliderField
                        label="Initial Corner Radius"
                        property="cornerRadius"
                        value={anim.from?.cornerRadius ?? 0}
                        onChange={(v) => updateAnimation(anim.id, { from: { ...anim.from, cornerRadius: v }, hasCustomFrom: true })}
                        unit="px"
                        className="space-y-1 pt-1"
                        readoutClassName="text-xs tabular-nums text-muted-foreground"
                        controlsClassName="flex items-center gap-2"
                        inputClassName="h-7 w-14 text-xs px-1.5 text-right tabular-nums"
                      />
                    )}
                  </div>
                  <NumericSliderField
                    label="Target Corner Radius"
                    property="cornerRadius"
                    value={anim.to?.cornerRadius ?? 0}
                    onChange={(v) => updateAnimation(anim.id, { to: { ...anim.to, cornerRadius: v } })}
                    unit="px"
                    readoutClassName="text-xs tabular-nums text-muted-foreground"
                    controlsClassName="flex items-center gap-2"
                    inputClassName="h-7 w-14 text-xs px-1.5 text-right tabular-nums"
                  />
                </div>
              )}

              {anim.type === AnimationType.Stroke && (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs">Initial Value</Label>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 w-6 p-0 hover:bg-accent text-muted-foreground hover:text-foreground shrink-0"
                        onClick={() => updateAnimation(anim.id, { hasCustomFrom: !anim.hasCustomFrom }, DISCRETE_EDIT)}
                      >
                        {anim.hasCustomFrom ? <Minus className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                      </Button>
                    </div>
                    <Separator className="" />
                    {anim.hasCustomFrom && (
                      <div className="space-y-2 pt-1">
                        <Label className="text-xs uppercase text-muted-foreground">Initial Stroke</Label>
                        <div>
                          <Label className="text-xs">Color</Label>
                          <ColorField
                            className="flex gap-1"
                            value={anim.from?.strokeColor ?? '#000000'}
                            alpha={anim.from?.strokeOpacity ?? 1}
                            onAlphaChange={(a) => updateAnimation(anim.id, { from: { ...anim.from, stroke: true, strokeOpacity: a }, hasCustomFrom: true })}
                            onChange={(hex) => updateAnimation(anim.id, { from: { ...anim.from, stroke: true, strokeColor: hex }, hasCustomFrom: true })}
                            swatchClassName="h-7 w-8 p-0"
                            textClassName="h-7 flex-1 text-xs px-1"
                          />
                        </div>
                        <NumericSliderField
                          label="Width"
                          property="strokeWidth"
                          value={anim.from?.strokeWidth ?? 1}
                          onChange={(v) => updateAnimation(anim.id, { from: { ...anim.from, stroke: true, strokeWidth: v }, hasCustomFrom: true })}
                          unit="px"
                          readoutClassName="text-xs tabular-nums text-muted-foreground"
                          controlsClassName="flex items-center gap-2"
                          inputClassName="h-7 w-12 text-xs px-1 text-right tabular-nums"
                        />
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Label className="text-xs uppercase text-muted-foreground">Target Stroke</Label>
                    <div className="space-y-2">
                      <div>
                        <Label className="text-xs">Color</Label>
                        <ColorField
                          className="flex gap-1"
                          value={anim.to?.strokeColor ?? '#000000'}
                          alpha={anim.to?.strokeOpacity ?? 1}
                          onAlphaChange={(a) => updateAnimation(anim.id, { to: { ...anim.to, stroke: true, strokeOpacity: a } })}
                          onChange={(hex) => updateAnimation(anim.id, { to: { ...anim.to, stroke: true, strokeColor: hex } })}
                          swatchClassName="h-7 w-8 p-0"
                          textClassName="h-7 flex-1 text-xs px-1"
                        />
                      </div>
                      <NumericSliderField
                        label="Width"
                        property="strokeWidth"
                        value={anim.to?.strokeWidth ?? 1}
                        onChange={(v) => updateAnimation(anim.id, { to: { ...anim.to, stroke: true, strokeWidth: v } })}
                        unit="px"
                        readoutClassName="text-xs tabular-nums text-muted-foreground"
                        controlsClassName="flex items-center gap-2"
                        inputClassName="h-7 w-12 text-xs px-1 text-right tabular-nums"
                      />
                    </div>
                  </div>
                </div>
              )}

              {anim.type === AnimationType.Skew && (
                <div className="space-y-3">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs">Initial Value</Label>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 w-6 p-0 hover:bg-accent text-muted-foreground hover:text-foreground shrink-0"
                        onClick={() => updateAnimation(anim.id, { hasCustomFrom: !anim.hasCustomFrom }, DISCRETE_EDIT)}
                      >
                        {anim.hasCustomFrom ? <Minus className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                      </Button>
                    </div>
                    <Separator className="" />
                    {anim.hasCustomFrom && (
                      <div className="space-y-2 pt-1">
                        <NumericSliderField
                          label="Initial Skew X"
                          property="skewX"
                          value={anim.from?.skewX ?? 0}
                          onChange={(v) => updateAnimation(anim.id, { from: { ...anim.from, skewX: v }, hasCustomFrom: true })}
                          unit="°"
                          readoutClassName="text-xs tabular-nums text-muted-foreground"
                          controlsClassName="flex items-center gap-2"
                          inputClassName="h-7 w-14 text-xs px-1.5 text-right tabular-nums"
                        />
                        <NumericSliderField
                          label="Initial Skew Y"
                          property="skewY"
                          value={anim.from?.skewY ?? 0}
                          onChange={(v) => updateAnimation(anim.id, { from: { ...anim.from, skewY: v }, hasCustomFrom: true })}
                          unit="°"
                          readoutClassName="text-xs tabular-nums text-muted-foreground"
                          controlsClassName="flex items-center gap-2"
                          inputClassName="h-7 w-14 text-xs px-1.5 text-right tabular-nums"
                        />
                      </div>
                    )}
                  </div>
                  <NumericSliderField
                    label="Target Skew X"
                    property="skewX"
                    value={anim.to?.skewX ?? 0}
                    onChange={(v) => updateAnimation(anim.id, { to: { ...anim.to, skewX: v } })}
                    unit="°"
                    readoutClassName="text-xs tabular-nums text-muted-foreground"
                    controlsClassName="flex items-center gap-2"
                    inputClassName="h-7 w-14 text-xs px-1.5 text-right tabular-nums"
                  />
                  <NumericSliderField
                    label="Target Skew Y"
                    property="skewY"
                    value={anim.to?.skewY ?? 0}
                    onChange={(v) => updateAnimation(anim.id, { to: { ...anim.to, skewY: v } })}
                    unit="°"
                    readoutClassName="text-xs tabular-nums text-muted-foreground"
                    controlsClassName="flex items-center gap-2"
                    inputClassName="h-7 w-14 text-xs px-1.5 text-right tabular-nums"
                  />
                </div>
              )}

              {/* 3D Rotate — the Transform panel's own control, so the angles
                  read the same whether they are being set or animated. */}
              {anim.type === AnimationType.Rotate3D && (
                <div className="space-y-3">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs">Initial Value</Label>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 w-6 p-0 hover:bg-accent text-muted-foreground hover:text-foreground shrink-0"
                        onClick={() => updateAnimation(anim.id, { hasCustomFrom: !anim.hasCustomFrom }, DISCRETE_EDIT)}
                      >
                        {anim.hasCustomFrom ? <Minus className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                      </Button>
                    </div>
                    <Separator className="" />
                    {anim.hasCustomFrom && (
                      <div className="pt-1">
                        <RotationAxisFields
                          label="Initial Rotation"
                          idPrefix={`anim-${anim.id}-from`}
                          fallback={0}
                          value={(axis) => anim.from?.[axisProperty(axis)]}
                          onChange={(axis, next) => updateAnimation(anim.id, {
                            from: { ...anim.from, [axisProperty(axis)]: next },
                            hasCustomFrom: true,
                          })}
                        />
                        <NumericSliderField
                          label="Initial Perspective"
                          property="perspective"
                          unit="px"
                          decimals={0}
                          value={anim.from?.perspective ?? DEFAULT_PERSPECTIVE}
                          onChange={(v) => updateAnimation(anim.id, { from: { ...anim.from, perspective: v }, hasCustomFrom: true })}
                          readoutClassName="text-xs tabular-nums text-muted-foreground"
                          controlsClassName="flex items-center gap-2"
                          inputClassName="h-7 w-14 text-xs px-1.5 text-right tabular-nums"
                        />
                      </div>
                    )}
                  </div>
                  <RotationAxisFields
                    label="Target Rotation"
                    idPrefix={`anim-${anim.id}-to`}
                    fallback={0}
                    value={(axis) => anim.to?.[axisProperty(axis)]}
                    onChange={(axis, next) => updateAnimation(anim.id, {
                      to: { ...anim.to, [axisProperty(axis)]: next },
                    })}
                  />
                  <NumericSliderField
                    label="Target Perspective"
                    property="perspective"
                    unit="px"
                    decimals={0}
                    value={anim.to?.perspective ?? DEFAULT_PERSPECTIVE}
                    onChange={(v) => updateAnimation(anim.id, { to: { ...anim.to, perspective: v } })}
                    readoutClassName="text-xs tabular-nums text-muted-foreground"
                    controlsClassName="flex items-center gap-2"
                    inputClassName="h-7 w-14 text-xs px-1.5 text-right tabular-nums"
                  />
                </div>
              )}

              {anim.type === AnimationType.Volume && (
                <div className="space-y-3">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs">Initial Value</Label>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 w-6 p-0 hover:bg-accent text-muted-foreground hover:text-foreground shrink-0"
                        onClick={() => updateAnimation(anim.id, { hasCustomFrom: !anim.hasCustomFrom }, DISCRETE_EDIT)}
                      >
                        {anim.hasCustomFrom ? <Minus className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                      </Button>
                    </div>
                    <Separator className="" />
                    {anim.hasCustomFrom && (
                      <NumericSliderField
                        label="Initial Volume"
                        value={anim.from?.volume ?? 1}
                        onChange={(v) => updateAnimation(anim.id, { from: { ...anim.from, volume: v }, hasCustomFrom: true })}
                        min={0}
                        max={1}
                        step={0.01}
                        displayScale={100}
                        unit="%"
                        className="space-y-1 pt-1"
                        readoutClassName="text-xs tabular-nums text-muted-foreground"
                        controlsClassName="flex items-center gap-2"
                        inputClassName="h-7 w-14 text-xs px-1.5 text-right tabular-nums"
                      />
                    )}
                  </div>
                  <NumericSliderField
                    label="Target Volume"
                    value={anim.to?.volume ?? 1}
                    onChange={(v) => updateAnimation(anim.id, { to: { ...anim.to, volume: v } })}
                    min={0}
                    max={1}
                    step={0.01}
                    displayScale={100}
                    unit="%"
                    readoutClassName="text-xs tabular-nums text-muted-foreground"
                    controlsClassName="flex items-center gap-2"
                    inputClassName="h-7 w-14 text-xs px-1.5 text-right tabular-nums"
                  />
                </div>
              )}

              {anim.type === AnimationType.Morph && (
                <div className="space-y-2 pt-1">
                  <div className="p-3 border rounded-md space-y-2">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs">Morph Shape</Label>
                      <Button
                        variant={morphEditingAnimId === anim.id ? 'default' : 'secondary'}
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => {
                          if (morphEditingAnimId === anim.id) {
                            stopMorphEditing?.();
                          } else {
                            startMorphEditing?.(anim.id, selectedObject?.id);
                          }
                        }}
                      >
                        <Settings2 className="w-3.5 h-3.5 mr-1" />
                        {morphEditingAnimId === anim.id ? 'Finish' : 'Edit'}
                      </Button>
                    </div>
                  </div>
                </div>
              )}

              {anim.type === AnimationType.Blur && (
                <div className="space-y-3">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs">Initial Value</Label>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 w-6 p-0 hover:bg-accent text-muted-foreground hover:text-foreground shrink-0"
                        onClick={() => updateAnimation(anim.id, { hasCustomFrom: !anim.hasCustomFrom }, DISCRETE_EDIT)}
                      >
                        {anim.hasCustomFrom ? <Minus className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                      </Button>
                    </div>
                    <Separator className="" />
                    {anim.hasCustomFrom && (
                      <NumericSliderField
                        label="Initial Blur"
                        value={anim.from?.blur ?? 0}
                        onChange={(v) => updateAnimation(anim.id, { from: { ...anim.from, blur: v, blurEnabled: v > 0 }, hasCustomFrom: true })}
                        min={0}
                        max={100}
                        step={1}
                        unit="%"
                        className="space-y-1 pt-1"
                        readoutClassName="text-xs tabular-nums text-muted-foreground"
                        controlsClassName="flex items-center gap-2"
                        inputClassName="h-7 w-14 text-xs px-1.5 text-right tabular-nums"
                      />
                    )}
                  </div>
                  <NumericSliderField
                    label="Target Blur"
                    value={anim.to?.blur ?? 0}
                    onChange={(v) => updateAnimation(anim.id, { to: { ...anim.to, blur: v, blurEnabled: v > 0 } })}
                    min={0}
                    max={100}
                    step={1}
                    unit="%"
                    readoutClassName="text-xs tabular-nums text-muted-foreground"
                    controlsClassName="flex items-center gap-2"
                    inputClassName="h-7 w-14 text-xs px-1.5 text-right tabular-nums"
                  />
                </div>
              )}

              {(anim.type === AnimationType.BackgroundBlur || anim.type === AnimationType.BackdropBlur) && (
                <div className="space-y-3">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs">Initial Value</Label>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 w-6 p-0 hover:bg-accent text-muted-foreground hover:text-foreground shrink-0"
                        onClick={() => updateAnimation(anim.id, { hasCustomFrom: !anim.hasCustomFrom }, DISCRETE_EDIT)}
                      >
                        {anim.hasCustomFrom ? <Minus className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                      </Button>
                    </div>
                    <Separator className="" />
                    {anim.hasCustomFrom && (
                      <NumericSliderField
                        label="Initial Background Blur"
                        value={anim.from?.backdropBlur ?? anim.from?.bgBlur ?? anim.from?.backgroundBlur ?? 0}
                        onChange={(v) => updateAnimation(anim.id, {
                                                    from: {
                                                      ...anim.from,
                                                      backdropBlur: v, bgBlur: v, backgroundBlur: v,
                                                      backdropBlurEnabled: v > 0, bgBlurEnabled: v > 0, backgroundBlurEnabled: v > 0
                                                    },
                                                    hasCustomFrom: true
                                                  })}
                        min={0}
                        max={100}
                        step={1}
                        unit="%"
                        className="space-y-1 pt-1"
                        readoutClassName="text-xs tabular-nums text-muted-foreground"
                        controlsClassName="flex items-center gap-2"
                        inputClassName="h-7 w-14 text-xs px-1.5 text-right tabular-nums"
                      />
                    )}
                  </div>
                  <NumericSliderField
                    label="Target Background Blur"
                    value={anim.to?.backdropBlur ?? anim.to?.bgBlur ?? anim.to?.backgroundBlur ?? 0}
                    onChange={(v) => updateAnimation(anim.id, {
                                            to: {
                                              ...anim.to,
                                              backdropBlur: v, bgBlur: v, backgroundBlur: v,
                                              backdropBlurEnabled: v > 0, bgBlurEnabled: v > 0, backgroundBlurEnabled: v > 0
                                            }
                                          })}
                    min={0}
                    max={100}
                    step={1}
                    unit="%"
                    readoutClassName="text-xs tabular-nums text-muted-foreground"
                    controlsClassName="flex items-center gap-2"
                    inputClassName="h-7 w-14 text-xs px-1.5 text-right tabular-nums"
                  />
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 pt-2 border-t border-white/5">
            <div className="space-y-1">
              <Label className="text-xs">Duration (s)</Label>
              <NumberInput
                type="number"
                step="0.1"
                value={roundNum(anim.duration / 1000, 2)}
                onChange={e => commitSeconds(e.target.value, ms => updateAnimation(anim.id, { duration: ms }))}
                className="h-7 text-xs tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Delay (s)</Label>
              <NumberInput
                type="number"
                step="0.1"
                value={roundNum(anim.delay / 1000, 2)}
                onChange={e => commitSeconds(e.target.value, ms => updateAnimation(anim.id, { delay: ms }))}
                className="h-7 text-xs tabular-nums"
              />
            </div>
          </div>

          {/* Anchor — beside the other fields that apply across types, and
              only for the types a pivot can affect. */}
          {isAnchorable(anim.type) && (
            <AnchorSelect
              size="card"
              value={anim.anchor}
              onChange={(anchor) => updateAnimation(anim.id, { anchor }, DISCRETE_EDIT)}
            />
          )}

          <EasingControl
            easingName={anim.easingName}
            customEasing={anim.customEasing}
            onChange={({ easingName, customEasing }) => updateAnimation(anim.id, { easingName, customEasing })}
          />
        </>
      )}
    </div>
  );
}

/**
 * Memoised because a card is a large tree and the list re-renders on every
 * animation refresh — including the stream of them a slider drag produces.
 *
 * This relies on the runtime replacing an `Animation` object rather than
 * mutating one: `Runtime.updateAnimation` and `recalculateDerivedAnimations`
 * both write a fresh object into the list, so a changed card arrives with a new
 * reference. Anything that edits an animation in place will freeze this card on
 * stale values, which is exactly the bug this pairing exists to prevent.
 */
const AnimationCard = memo(AnimationCardImpl);

export const AnimationList = memo(function AnimationList({
  objectAnimations,
  primaryType,
  selectedObject,
  handleRemoveAnimation,
  updateAnimation,
  morphEditingAnimId,
  startMorphEditing,
  stopMorphEditing
}: AnimationListProps) {
  const animationsFocus = useEditContextProps('animations');

  // Which card was right-clicked. Held here rather than in each card so there is
  // one menu for the list instead of one per card, and stable so the memoised
  // cards do not all re-render when it changes.
  const [menuAnimId, setMenuAnimId] = useState<string | null>(null);
  const handleCardContextMenu = useCallback((e: React.MouseEvent, animationId: string) => {
    setMenuAnimId(animationId);
    useTimelineStore.getState().setSelectedItem(animationId);
    openContextMenu(e, 'animation-card');
  }, []);

  const handleCardFocus = useCallback((animationId: string) => {
    useTimelineStore.getState().setSelectedItem(animationId);
  }, []);

  // Both names a card can go by: the one the user gave it and the one its type
  // earns. A renamed animation stays findable by what it does, and an unnamed
  // one is matched on the label its header actually reads — "video freeze" and
  // "move · path" exist nowhere else.
  const [query, setQuery] = useState('');
  const search = query.trim().toLowerCase();
  const visibleAnimations = search
    ? objectAnimations.filter(anim => {
        const { label, typeLabel } = getAnimationMetadata(anim, primaryType);
        return `${label} ${typeLabel}`.toLowerCase().includes(search);
      })
    : objectAnimations;

  return (
    <div className="space-y-2" {...animationsFocus}>
      <SearchInput
        value={query}
        onChange={setQuery}
        placeholder="Search animations..."
        aria-label="Filter animations"
        inputClassName="h-7"
      />

      {visibleAnimations.length === 0 && (
        <p className="px-1 py-3 text-xs text-muted-foreground">No matching animations.</p>
      )}

      {visibleAnimations.map((anim) => (
        <AnimationCard
          key={anim.id}
          anim={anim}
          primaryType={primaryType}
          selectedObject={selectedObject}
          handleRemoveAnimation={handleRemoveAnimation}
          updateAnimation={updateAnimation}
          morphEditingAnimId={morphEditingAnimId}
          startMorphEditing={startMorphEditing}
          stopMorphEditing={stopMorphEditing}
          onCardContextMenu={handleCardContextMenu}
          onCardFocus={handleCardFocus}
        />
      ))}

      <AnimationContextMenu
        owner="animation-card"
        animationId={menuAnimId}
        targetObjectId={selectedObject?.id}
      />
    </div>
  );
});
