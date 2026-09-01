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
import { ANCHOR_POINTS, type AnchorPoint } from '@/engine/Types';
import { ANCHOR_LABELS } from '@/lib/spatial/anchorPoint';

interface AnchorSelectProps {
    value: AnchorPoint | undefined;
    onChange: (anchor: AnchorPoint) => void;
    /** `h-9` for the staging form, `h-7` on an animation card. */
    size?: 'staging' | 'card';
}

/**
 * Picks the point a transform animation pivots about.
 *
 * Shown only for the animation types where it changes anything — a rotation,
 * scale, skew or resize, and the compound types that can carry one of those.
 * On everything else it would be an inert control the user has to learn to
 * ignore.
 */
export function AnchorSelect({ value, onChange, size = 'staging' }: AnchorSelectProps) {
    return (
        <div className="space-y-1">
            <Label className="text-xs">Anchor Point</Label>
            <Select
                // An unset anchor means the object's own origin, which is its
                // centre for every type this is offered on — so the control can
                // show 'Center' without the stored value having to say so.
                value={value ?? 'center'}
                onValueChange={(next) => onChange(next as AnchorPoint)}
            >
                <SelectTrigger className={size === 'card' ? 'h-7 text-xs w-full' : 'h-9 w-full'}>
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    {ANCHOR_POINTS.map((anchor) => (
                        <SelectItem key={anchor} value={anchor}>
                            {ANCHOR_LABELS[anchor]}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
        </div>
    );
}
