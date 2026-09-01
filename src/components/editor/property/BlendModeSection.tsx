/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { BLEND_MODES, type BlendMode, type ObjectProps, type ObjectType } from '@/engine/Types';
import { DISCRETE_EDIT, type PropertyChangeHandler } from './types';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

/**
 * Everything that draws.
 *
 * Every visible type composites the same way — the blend mode rides on the
 * Konva node as its `globalCompositeOperation`, which a shape, a group and a
 * text node all honour. Only audio is left out, and not because it is
 * unsupported: it renders an editor-only icon that the exporter hides, so
 * blending it would change nothing in the file.
 */
const BLENDABLE_TYPES: ReadonlySet<string> = new Set<ObjectType>([
    'box', 'circle', 'text', 'image', 'svg', 'video', 'shape', 'group',
]);

/** Total, so adding a mode to `BLEND_MODES` fails to compile until it is named. */
const BLEND_MODE_LABELS: Record<BlendMode, string> = {
    'normal': 'Normal',
    'multiply': 'Multiply',
    'screen': 'Screen',
    'overlay': 'Overlay',
    'darken': 'Darken',
    'lighten': 'Lighten',
    'color-dodge': 'Color Dodge',
    'color-burn': 'Color Burn',
    'hard-light': 'Hard Light',
    'soft-light': 'Soft Light',
    'difference': 'Difference',
    'exclusion': 'Exclusion',
};

export interface BlendModeSectionProps {
    props: Partial<ObjectProps>;
    primaryType: string;
    handleChange: PropertyChangeHandler;
}

/** Canvas composite operation for the selected object. */
export function BlendModeSection({
    props,
    primaryType,
    handleChange,
}: BlendModeSectionProps) {
    if (!BLENDABLE_TYPES.has(primaryType)) return null;

    const isGroup = primaryType === 'group';

    return (
        <div className="">
            <Label className="text-xs">Blend Mode</Label>
            <Select
                value={props.blendMode || 'normal'}
                onValueChange={(v) => handleChange('blendMode', v, DISCRETE_EDIT)}
            >
                <SelectTrigger className="h-8 w-full">
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    {BLEND_MODES.map(mode => (
                        <SelectItem key={mode} value={mode}>{BLEND_MODE_LABELS[mode]}</SelectItem>
                    ))}
                </SelectContent>
            </Select>
            {isGroup && (
                // Said plainly, because the other answer is what a designer
                // expects: Konva applies a container's mode around the loop that
                // draws its children, so each member blends against what is
                // already beneath it — its siblings included — rather than the
                // group being flattened and blended once as an image.
                <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
                    Applied to each member in turn, not to the group flattened.
                </p>
            )}
        </div>
    );
}
