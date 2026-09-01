/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { NumberInput } from '@/components/ui/number-input';
import { Label } from '@/components/ui/label';
import { roundNum } from '@/lib/core/utils';
import { commitNumber } from '@/lib/interaction/numericEntry';
import { GIZMO_AXES, type GizmoAxis } from '@/lib/spatial/perspectiveGizmo';
import { AXIS_COLOUR, AXIS_LABEL, RotationAxisIcon } from './RotationAxisIcon';

/**
 * The three rotation angles, as one row of boxes with their axis glyphs.
 *
 * One component rather than three copies, because it appears in three places
 * that have to agree: the Transform panel, the staging form for a 3D Rotate
 * animation, and that animation's card in the timeline. A user setting an angle
 * and then animating it is looking at the same control twice, and the moment
 * those drift apart — a different order, a different reach, a colour that does
 * not match the ring it names on the canvas — the second one reads as a
 * different property.
 */

/** What the boxes offer, matching the Rotation slider they stand in for. */
const ANGLE_LIMIT = 360;

export interface RotationAxisFieldsProps {
    /** Names the row: "Rotation", "Initial Rotation", "Target Rotation". */
    label: string;
    /** Distinguishes this row's inputs from another row's on the same screen. */
    idPrefix: string;
    /** The angle per axis. Undefined shows as "Mixed", which is what absent means. */
    value: (axis: GizmoAxis) => number | undefined;
    onChange: (axis: GizmoAxis, next: number) => void;
    /** Fills a blank box, for a form whose fields always hold a number. */
    fallback?: number;
}

export function RotationAxisFields({
    label,
    idPrefix,
    value,
    onChange,
    fallback,
}: RotationAxisFieldsProps) {
    return (
        <div className="space-y-1">
            <Label className="text-xs">{label}</Label>
            <div className="grid grid-cols-3 gap-1.5">
                {GIZMO_AXES.map(axis => {
                    const current = value(axis) ?? fallback;
                    const id = `${idPrefix}-${axis}`;
                    return (
                        <div key={axis} className="flex items-center gap-1 min-w-0">
                            <Label
                                htmlFor={id}
                                className="shrink-0"
                                style={{ color: AXIS_COLOUR[axis] }}
                                title={AXIS_LABEL[axis]}
                            >
                                <RotationAxisIcon axis={axis} className="w-4 h-4" />
                            </Label>
                            <NumberInput
                                id={id}
                                type="number"
                                step="1"
                                // The same reach the Rotation slider offers, so the
                                // box and the drag inside it agree with it.
                                min={-ANGLE_LIMIT}
                                max={ANGLE_LIMIT}
                                aria-label={AXIS_LABEL[axis]}
                                value={current !== undefined ? roundNum(current, 2) : ''}
                                placeholder={current === undefined ? 'Mixed' : ''}
                                onChange={(e) => commitNumber(e.target.value, v => onChange(axis, v))}
                                className="h-7 px-1.5 text-xs min-w-0"
                                wrapperClassName="min-w-0 flex-1"
                            />
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
