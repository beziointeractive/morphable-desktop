/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { ObjectProps, SceneObject, ShapePath } from '@/engine/Types';
import { DISCRETE_EDIT, type PropertyBatchChangeHandler } from './types';

/** Half-width of the square a freshly added sub-path starts as. */
const NEW_PATH_HALF_SIZE = 30;

/** Size a preset shape is generated at. */
const PRESET_SHAPE_SIZE = 80;
import type { ShapePresetType } from '@/lib/shape/shape';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Plus, Route, Spline, Trash2 } from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/core/utils';
import { commandClickLabel } from '@/lib/interaction/shortcuts';
import { createDefaultShape, detectShapePreset, getShapePaths } from '@/lib/shape/shape';
import { getMorphTargetPaths } from '@/lib/shape/morphHelper';
import { useEditorStore } from '@/stores/editorStore';
import { useRuntimeStore } from '@/stores/runtimeStore';

export interface ShapePathsSectionProps {
    props: Partial<ObjectProps>;
    primaryType: string;
    selectedObjects: SceneObject[];
    morphEditingAnimId: string | null;
    activePathIndex: number;
    setActivePathIndex: (index: number) => void;
    handleBatchChange: PropertyBatchChangeHandler;
}

/** Sub-path list, preset picker and close toggle for a shape object. */
export function ShapePathsSection({
    props,
    primaryType,
    selectedObjects,
    morphEditingAnimId,
    activePathIndex,
    setActivePathIndex,
    handleBatchChange,
}: ShapePathsSectionProps) {
    return (
        <>
            {primaryType === 'shape' && (
              <>
                <Separator className="my-4" />
                <div className="space-y-3">
                  {(() => {
                    const stagedPaths = useEditorStore.getState().stagedProps.paths;
                    const animations = useRuntimeStore.getState().animations;
                    const paths = morphEditingAnimId
                      ? getMorphTargetPaths(selectedObjects[0], morphEditingAnimId, stagedPaths, animations)
                      : getShapePaths(props);
                    const safeActivePathIdx = Math.max(0, Math.min(activePathIndex, paths.length - 1));
                    const activePath = paths[safeActivePathIdx] || paths[0];

                    const handleAddPath = () => {
                      if (morphEditingAnimId) return;
                      // Point ids have to be unique across the object: the path
                      // editors address a point by id, and two sub-paths sharing
                      // `pt_0` made a drag move whichever one was found first.
                      const pathId = `path_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
                      const newPath: ShapePath = {
                        id: pathId,
                        name: `Path ${paths.length + 1}`,
                        pathPoints: [
                          { id: `${pathId}_pt_0`, x: -NEW_PATH_HALF_SIZE, y: -NEW_PATH_HALF_SIZE },
                          { id: `${pathId}_pt_1`, x: NEW_PATH_HALF_SIZE, y: -NEW_PATH_HALF_SIZE },
                          { id: `${pathId}_pt_2`, x: NEW_PATH_HALF_SIZE, y: NEW_PATH_HALF_SIZE },
                          { id: `${pathId}_pt_3`, x: -NEW_PATH_HALF_SIZE, y: NEW_PATH_HALF_SIZE },
                        ],
                        closed: true,
                      };
                      const updatedPaths = [...paths, newPath];
                      // One command, so undo removes the sub-path in a single step
                      // rather than leaving `pathPoints` pointing at a path that
                      // the previous undo already took away.
                      handleBatchChange({
                        paths: updatedPaths,
                        pathPoints: updatedPaths[0].pathPoints,
                      }, DISCRETE_EDIT);
                      setActivePathIndex(updatedPaths.length - 1);
                    };

                    const handleDeletePath = (pIdx: number) => {
                      if (morphEditingAnimId || paths.length <= 1) return;
                      const updatedPaths = paths.filter((_: ShapePath, i: number) => i !== pIdx);
                      handleBatchChange({
                        paths: updatedPaths,
                        pathPoints: updatedPaths[0].pathPoints,
                      }, DISCRETE_EDIT);
                      setActivePathIndex(Math.max(0, pIdx - 1));
                    };

                    return (
                      <>
                        {paths.length >= 1 && (<div>
                          <div className="flex items-center justify-between">
                            <h4 className="text-xs font-semibold text-muted-foreground uppercase flex items-center gap-1.5">
                              <Route className="w-3.5 h-3.5" /> Sub-Paths ({paths.length})
                            </h4>
                            {!morphEditingAnimId && (
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 text-xs"
                                onClick={handleAddPath}
                                title={`Add new sub-path (or ${commandClickLabel()} canvas)`}
                              >
                                <Plus className="w-3 h-3" />
                              </Button>
                            )}
                          </div>

                          <div className="flex flex-col gap-1.5 pt-1">
                            {paths.map((p: ShapePath, idx: number) => {
                              const isActive = idx === safeActivePathIdx;
                              return (
                                <div
                                  key={p.id || idx}
                                  className={cn(
                                    "flex items-center justify-between px-2.5 py-1.5 h-8 rounded-md text-xs border transition-colors cursor-pointer",
                                    isActive
                                      ? "bg-primary/10 border-primary text-primary font-medium"
                                      : "bg-muted/40 border-transparent hover:bg-muted/70 text-muted-foreground"
                                  )}
                                  onClick={() => setActivePathIndex(idx)}
                                >
                                  <div className="flex items-center gap-2">
                                    <Spline className="w-3.5 h-3.5" />
                                    <span>{p.name || `Path ${idx + 1}`}</span>
                                    <span className="text-xs text-muted-foreground">({p.pathPoints?.length || 0} pts)</span>
                                  </div>
                                  {!morphEditingAnimId && paths.length > 1 && (
                                    <Button
                                      variant="ghost"
                                      size="icon"
                                      className="h-5 w-5 opacity-60 hover:opacity-100 hover:text-destructive"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleDeletePath(idx);
                                      }}
                                      title="Delete sub-path"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </Button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>)}
                        <div className="space-y-1 pt-1">
                          <Label className="text-xs">Active Path Preset</Label>
                          <Select
                            value={(props.shapePreset || detectShapePreset(activePath?.pathPoints)) as string}
                            onValueChange={(value: string) => {
                              const preset = value as ShapePresetType | 'custom';
                              if (preset !== 'custom') {
                                const newPts = createDefaultShape(preset, 0, 0, PRESET_SHAPE_SIZE);
                                const updatedPaths = [...paths];
                                updatedPaths[safeActivePathIdx] = { ...activePath, pathPoints: newPts };
                                handleBatchChange({
                                  paths: updatedPaths,
                                  pathPoints: updatedPaths[0].pathPoints,
                                  shapePreset: preset,
                                }, DISCRETE_EDIT);
                              }
                            }}
                          >
                            <SelectTrigger className="h-8 text-xs w-full">
                              <SelectValue placeholder="Select Shape Preset..." />
                            </SelectTrigger>
                            <SelectContent sideOffset={4}>
                              <SelectItem value="hexagon">Hexagon</SelectItem>
                              <SelectItem value="square">Square</SelectItem>
                              <SelectItem value="circle">Circle</SelectItem>
                              <SelectItem value="star">Star</SelectItem>
                              <SelectItem value="triangle">Triangle</SelectItem>
                              <SelectItem value="curve">Curve</SelectItem>
                              {(props.shapePreset === 'custom' || detectShapePreset(activePath?.pathPoints) === 'custom') && (
                                <SelectItem value="custom" disabled>Custom Path</SelectItem>
                              )}
                            </SelectContent>
                          </Select>
                        </div>

                        <div className="flex items-center justify-between pt-1">
                          <Label className="text-xs">Close Active Path</Label>
                          <Switch
                            checked={activePath?.closed !== false}
                            onCheckedChange={(v) => {
                              const updatedPaths = [...paths];
                              updatedPaths[safeActivePathIdx] = { ...activePath, closed: v };
                              handleBatchChange({
                                paths: updatedPaths,
                                closed: updatedPaths[0].closed,
                              }, DISCRETE_EDIT);
                            }}
                          />
                        </div>
                      </>
                    );
                  })()}
                </div>
              </>
            )}
        </>
    );
}
