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
import { DISCRETE_EDIT, type PropertyChangeHandler } from './types';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';

export interface MaskSectionProps {
    props: Partial<ObjectProps>;
    selectedTypes: string[];
    handleChange: PropertyChangeHandler;
    /**
     * Whether the switch would do anything.
     *
     * A mask is only read for a maskable child of a group, and only for the
     * first such child that has it set — so the control was offered in three
     * states where toggling it wrote an undo entry and changed nothing.
     */
    canMask: boolean;
}

/** Clips grouped children to the bounds of this object. */
export function MaskSection({
    props,
    selectedTypes,
    handleChange,
    canMask,
}: MaskSectionProps) {
    return (
        <>
            {canMask && selectedTypes.every(t => t !== 'audio') && (
              <>
                <Separator className="my-4" />
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-xs font-medium text-muted-foreground uppercase">Mask</h4>
                      <p className="text-[10px] text-muted-foreground">Clip grouped objects to bounds</p>
                    </div>
                    <Switch
                      checked={props.mask || false}
                      onCheckedChange={(v) => handleChange('mask', v, DISCRETE_EDIT)}
                    />
                  </div>
                </div>
              </>
            )}
        </>
    );
}
