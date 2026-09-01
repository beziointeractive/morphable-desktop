/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { ObjectPathSpec, ShapePath } from '@/engine/Types';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
    DEFAULT_PATH_MOMENTUM,
    DEFAULT_PATH_SPEED,
    PATH_MOMENTUM_MAX,
    PATH_SPEED_MAX,
    PATH_SPEED_MIN,
    PATH_SPEED_SLIDER_MAX,
} from '@/lib/animation/objectPathSpec';
import { NumericSliderField } from './NumericSliderField';
import { ShapeObjectPicker } from './ShapeObjectPicker';
import { getShapePaths } from '@/lib/shape/shape';
import { useRuntimeStore } from '@/stores/runtimeStore';

/**
 * The three controls of the `Object Path` movement type.
 *
 * Shared by the staging form and the animation card, the way
 * `TextAnimationFields` is: a second copy drifts in wording and in what it
 * greys out, and this one has non-obvious rules about when a control is live.
 */

export interface ObjectPathFieldsProps {
    value: ObjectPathSpec | null;
    onChange: (spec: ObjectPathSpec | null) => void;
    /** The object being animated: never offered as its own motion guide. */
    animatedObjectId?: string;
    size?: 'staging' | 'card';
}

/** Matches how `ShapePathsSection` names sub-paths, so the two lists read alike. */
function pathLabel(path: ShapePath, index: number): string {
    return `${path.name || `Path ${index + 1}`} (${path.pathPoints?.length || 0} pts)`;
}

export function ObjectPathFields({
    value,
    onChange,
    animatedObjectId,
    size = 'staging',
}: ObjectPathFieldsProps) {
    const objects = useRuntimeStore(state => state.objects);
    const triggerClass = size === 'card' ? 'h-9 text-xs' : 'h-9';
    const readoutClass = 'text-xs tabular-nums text-muted-foreground';

    const guide = value ? objects.find(obj => obj.id === value.shapeId) : undefined;
    // The authored geometry, matching what the animation actually follows.
    const paths = guide?.type === 'shape' ? getShapePaths(guide.baseProps ?? guide.props) : [];
    const resolved = value ? paths.some(path => path.id === value.pathId) : false;

    const pickShape = (shapeId: string): void => {
        const target = objects.find(obj => obj.id === shapeId);
        const first = target ? getShapePaths(target.baseProps ?? target.props)[0] : undefined;
        // A shape and one of its sub-paths land together, so the reference is
        // never half-set and the Add button never has to explain a partial one.
        onChange({
            shapeId,
            pathId: first?.id ?? '',
            speed: value?.speed ?? DEFAULT_PATH_SPEED,
            momentum: value?.momentum ?? DEFAULT_PATH_MOMENTUM,
        });
    };

    return (
        <div className="space-y-3">
            <div className="space-y-1">
                <Label className="text-xs">Object</Label>
                <ShapeObjectPicker
                    value={value?.shapeId ?? null}
                    onChange={pickShape}
                    excludeId={animatedObjectId}
                    triggerClassName={triggerClass}
                />
            </div>

            <div className="space-y-1">
                <Label className="text-xs">Path</Label>
                <Select
                    value={value?.pathId ?? ''}
                    disabled={!value || paths.length === 0}
                    onValueChange={pathId => value && onChange({ ...value, pathId })}
                >
                    <SelectTrigger className={`${triggerClass} w-full`}>
                        <SelectValue placeholder="Choose a sub-path..." />
                    </SelectTrigger>
                    <SelectContent sideOffset={4}>
                        {paths.map((path, index) => (
                            <SelectItem key={path.id} value={path.id}>{pathLabel(path, index)}</SelectItem>
                        ))}
                        {/* Named rather than left blank: a sub-path deleted out from
                            under the animation has to be visible to be re-picked. */}
                        {value && !resolved && (
                            <SelectItem value={value.pathId} disabled>Missing path</SelectItem>
                        )}
                    </SelectContent>
                </Select>
            </div>

            <NumericSliderField
                label="Speed"
                value={value?.speed ?? DEFAULT_PATH_SPEED}
                onChange={next => value && onChange({ ...value, speed: next })}
                min={PATH_SPEED_MIN}
                max={PATH_SPEED_SLIDER_MAX}
                step={0.1}
                unit="x"
                readoutFractionDigits={1}
                inputMin={PATH_SPEED_MIN}
                inputMax={PATH_SPEED_MAX}
                clamp
                disabled={!value}
                readoutClassName={readoutClass}
            />

            <NumericSliderField
                label="Momentum"
                value={value?.momentum ?? DEFAULT_PATH_MOMENTUM}
                onChange={next => value && onChange({ ...value, momentum: next })}
                min={0}
                max={PATH_MOMENTUM_MAX}
                step={1}
                unit="%"
                clamp
                disabled={!value}
                readoutClassName={readoutClass}
            />
        </div>
    );
}
