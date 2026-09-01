/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { PATH_ORIENTATIONS, type PathOrientation } from '@/engine/Types';
import { DEFAULT_PATH_ORIENTATION, PATH_ORIENTATION_LABELS } from '@/lib/animation/objectPathSpec';

interface OrientationSelectProps {
    value: PathOrientation | undefined;
    onChange: (orientation: PathOrientation) => void;
    /** `h-9` for the staging form, `h-7` on an animation card. */
    size?: 'staging' | 'card';
}

/**
 * Picks whether a move turns the object to face the way it is travelling.
 *
 * Offered on every movement type, because every one of them describes a path
 * with a direction: a straight line has one heading throughout, a polyline one
 * per leg, and a curve or a followed outline a new one at every instant.
 */
export function OrientationSelect({ value, onChange, size = 'staging' }: OrientationSelectProps) {
    return (
        <div className="space-y-1">
            <Label className="text-xs">Orientation</Label>
            <Select
                // Unset means the object keeps the angle it was drawn with,
                // which is what `global` says, so the control can show it
                // without the stored value having to.
                value={value ?? DEFAULT_PATH_ORIENTATION}
                onValueChange={(next) => onChange(next as PathOrientation)}
            >
                <SelectTrigger className={size === 'card' ? 'h-7 text-xs w-full' : 'h-9 w-full'}>
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    {PATH_ORIENTATIONS.map((orientation) => (
                        <SelectItem key={orientation} value={orientation}>
                            {PATH_ORIENTATION_LABELS[orientation]}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
        </div>
    );
}
