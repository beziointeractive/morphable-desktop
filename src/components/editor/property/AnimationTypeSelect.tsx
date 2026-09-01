/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { TAnimationType } from '@/engine/Types';
import { ArrowLeftRight, Box, Compass, Eye, Grid2X2, Layers, Maximize2, Move, MoveRight, Palette, RotateCcw, Route, Shapes, Snowflake, Spline, Square, SquareDashed, Sun, Type, Volume2 } from 'lucide-react';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, SelectGroup, SelectLabel } from '@/components/ui/select';
import { ALL_ANIM_TYPES, animTypesOfferedTo, isAnimTypeOfferedTo } from '@/lib/animation/animCompatibility';

export interface AnimationTypeSelectProps {
    /** Every distinct object type in the selection, not just the first. */
    selectedTypes: readonly string[];
    stagedAnimType: TAnimationType;
    setStagedAnimType: (type: TAnimationType) => void;
    /**
     * Whether every selected object has its perspective switched on.
     *
     * A state question rather than a type one, so it arrives as a prop rather
     * than being asked of `isAnimTypeOfferedTo`, which is given only types on
     * purpose. Offering a 3D turn to an object that is not in 3D would stage an
     * animation the renderer clamps to nothing.
     */
    in3D: boolean;
}

/** Picks which animation the staging form builds, filtered to the object type. */
export function AnimationTypeSelect({
    selectedTypes,
    stagedAnimType,
    setStagedAnimType,
    in3D,
}: AnimationTypeSelectProps) {
    /** Offered where the type allows it *and* the objects are set up for it. */
    const offers = (animType: string) =>
        isAnimTypeOfferedTo(animType, selectedTypes) && (animType !== 'rotate3d' || in3D);
    const offersAnything = animTypesOfferedTo(ALL_ANIM_TYPES, selectedTypes).length > 0;

    return (
        <>
            <div className="space-y-1">
              <Label className="text-xs">Animation Type</Label>
              <Select value={stagedAnimType} onValueChange={(value: string) => setStagedAnimType(value as TAnimationType)} disabled={!offersAnything}>
                <SelectTrigger className="h-9 w-full">
                  {/* Said plainly rather than left as an empty list with a
                      stale value in the trigger: an audio track and a box have
                      no animation in common, and that is a fact about the
                      selection rather than a state to recover from. */}
                  {offersAnything
                    ? <SelectValue />
                    : <span className="text-muted-foreground">No animation applies to this selection</span>}
                </SelectTrigger>
                <SelectContent className="max-h-100 overflow-y-auto" position="popper" sideOffset={4}>
                  {['direct', 'waypoints', 'bezier', 'text', 'videoFreeze'].some(t => isAnimTypeOfferedTo(t, selectedTypes)) && (
                    <SelectGroup>
                      <SelectLabel className="font-bold text-[10px] uppercase text-muted-foreground tracking-wider px-2 py-1">Compound</SelectLabel>
                      {isAnimTypeOfferedTo('direct', selectedTypes) && (
                        <SelectItem value="direct">
                          <div className="flex items-center gap-2">
                            <MoveRight className="w-4 h-4 text-blue-500" />
                            <span>Direct (Line)</span>
                          </div>
                        </SelectItem>
                      )}
                      {isAnimTypeOfferedTo('waypoints', selectedTypes) && (
                        <SelectItem value="waypoints">
                          <div className="flex items-center gap-2">
                            <Route className="w-4 h-4 text-emerald-500" />
                            <span>Waypoints (Path)</span>
                          </div>
                        </SelectItem>
                      )}
                      {isAnimTypeOfferedTo('bezier', selectedTypes) && (
                        <SelectItem value="bezier">
                          <div className="flex items-center gap-2">
                            <Spline className="w-4 h-4 text-amber-500" />
                            <span>Bezier (Curve)</span>
                          </div>
                        </SelectItem>
                      )}
                      {isAnimTypeOfferedTo('text', selectedTypes) && (
                        <SelectItem value="text">
                          <div className="flex items-center gap-2">
                            <Type className="w-4 h-4 text-purple-500" />
                            <span>Text Animation</span>
                          </div>
                        </SelectItem>
                      )}
                      {isAnimTypeOfferedTo('videoFreeze', selectedTypes) && (
                        <SelectItem value="videoFreeze">
                          <div className="flex items-center gap-2">
                            <Snowflake className="w-4 h-4 text-blue-400" />
                            <span>Video Freeze</span>
                          </div>
                        </SelectItem>
                      )}
                    </SelectGroup>
                  )}

                  {['scale', 'rotate', 'move', 'skew', 'rotate3d', 'morph'].some(offers) && (
                    <SelectGroup>
                      <SelectLabel className="font-bold text-[10px] uppercase text-muted-foreground tracking-wider px-2 py-1">Transform</SelectLabel>
                      {isAnimTypeOfferedTo('move', selectedTypes) && (
                        <SelectItem value="move">
                          <div className="flex items-center gap-2">
                            <Move className="w-4 h-4 text-indigo-400" />
                            <span>Move</span>
                          </div>
                        </SelectItem>
                      )}
                      {isAnimTypeOfferedTo('scale', selectedTypes) && (
                        <SelectItem value="scale">
                          <div className="flex items-center gap-2">
                            <Maximize2 className="w-4 h-4 text-indigo-400" />
                            <span>Scale</span>
                          </div>
                        </SelectItem>
                      )}
                      {isAnimTypeOfferedTo('rotate', selectedTypes) && (
                        <SelectItem value="rotate">
                          <div className="flex items-center gap-2">
                            <RotateCcw className="w-4 h-4 text-indigo-400" />
                            <span>Rotate</span>
                          </div>
                        </SelectItem>
                      )}
                      {isAnimTypeOfferedTo('skew', selectedTypes) && (
                        <SelectItem value="skew">
                          <div className="flex items-center gap-2">
                            <Compass className="w-4 h-4 text-indigo-400" />
                            <span>Skew</span>
                          </div>
                        </SelectItem>
                      )}
                      {offers('rotate3d') && (
                        <SelectItem value="rotate3d">
                          <div className="flex items-center gap-2">
                            <Box className="w-4 h-4 text-indigo-400" />
                            <span>3D Rotate</span>
                          </div>
                        </SelectItem>
                      )}
                      {isAnimTypeOfferedTo('morph', selectedTypes) && (
                        <SelectItem value="morph">
                          <div className="flex items-center gap-2">
                            <Shapes className="w-4 h-4 text-indigo-400" />
                            <span>Morph</span>
                          </div>
                        </SelectItem>
                      )}
                    </SelectGroup>
                  )}

                  {['opacity', 'color', 'shadow', 'blur', 'backgroundBlur', 'backdropBlur'].some(t => isAnimTypeOfferedTo(t, selectedTypes)) && (
                    <SelectGroup>
                      <SelectLabel className="font-bold text-[10px] uppercase text-muted-foreground tracking-wider px-2 py-1">Style</SelectLabel>
                      {isAnimTypeOfferedTo('opacity', selectedTypes) && (
                        <SelectItem value="opacity">
                          <div className="flex items-center gap-2">
                            <Layers className="w-4 h-4 text-pink-400" />
                            <span>Opacity</span>
                          </div>
                        </SelectItem>
                      )}
                      {isAnimTypeOfferedTo('color', selectedTypes) && (
                        <SelectItem value="color">
                          <div className="flex items-center gap-2">
                            <Palette className="w-4 h-4 text-pink-400" />
                            <span>Color</span>
                          </div>
                        </SelectItem>
                      )}
                      {isAnimTypeOfferedTo('shadow', selectedTypes) && (
                        <SelectItem value="shadow">
                          <div className="flex items-center gap-2">
                            <Box className="w-4 h-4 text-pink-400" />
                            <span>Shadow</span>
                          </div>
                        </SelectItem>
                      )}
                      {isAnimTypeOfferedTo('blur', selectedTypes) && (
                        <SelectItem value="blur">
                          <div className="flex items-center gap-2">
                            <Sun className="w-4 h-4 text-pink-400" />
                            <span>Blur</span>
                          </div>
                        </SelectItem>
                      )}
                      {(isAnimTypeOfferedTo('backgroundBlur', selectedTypes) || isAnimTypeOfferedTo('backdropBlur', selectedTypes)) && (
                        <SelectItem value="backgroundBlur">
                          <div className="flex items-center gap-2">
                            <Grid2X2 className="w-4 h-4 text-pink-400" />
                            <span>Background Blur</span>
                          </div>
                        </SelectItem>
                      )}
                    </SelectGroup>
                  )}

                  {['visibility', 'resize', 'cornerRadius', 'stroke', 'volume'].some(t => isAnimTypeOfferedTo(t, selectedTypes)) && (
                    <SelectGroup>
                      <SelectLabel className="font-bold text-[10px] uppercase text-muted-foreground tracking-wider px-2 py-1">Other</SelectLabel>
                      {isAnimTypeOfferedTo('visibility', selectedTypes) && (
                        <SelectItem value="visibility">
                          <div className="flex items-center gap-2">
                            <Eye className="w-4 h-4 text-cyan-400" />
                            <span>Hide / Show</span>
                          </div>
                        </SelectItem>
                      )}
                      {isAnimTypeOfferedTo('resize', selectedTypes) && (
                        <SelectItem value="resize">
                          <div className="flex items-center gap-2">
                            <ArrowLeftRight className="w-4 h-4 text-cyan-400" />
                            <span>Resize</span>
                          </div>
                        </SelectItem>
                      )}
                      {isAnimTypeOfferedTo('cornerRadius', selectedTypes) && (
                        <SelectItem value="cornerRadius">
                          <div className="flex items-center gap-2">
                            <Square className="w-4 h-4 text-cyan-400" />
                            <span>Corner Radius</span>
                          </div>
                        </SelectItem>
                      )}
                      {isAnimTypeOfferedTo('stroke', selectedTypes) && (
                        <SelectItem value="stroke">
                          <div className="flex items-center gap-2">
                            <SquareDashed className="w-4 h-4 text-cyan-400" />
                            <span>Stroke</span>
                          </div>
                        </SelectItem>
                      )}
                      {isAnimTypeOfferedTo('volume', selectedTypes) && (
                        <SelectItem value="volume">
                          <div className="flex items-center gap-2">
                            <Volume2 className="w-4 h-4 text-cyan-400" />
                            <span>Volume</span>
                          </div>
                        </SelectItem>
                      )}
                    </SelectGroup>
                  )}
                </SelectContent>
              </Select>
            </div>
        </>
    );
}
