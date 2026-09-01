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
import { Slider } from '@/components/ui/slider';
import { roundNum } from '@/lib/core/utils';
import { describeProperty } from '@/lib/core/propertyDescriptors';
import { commitNumber, readNumericEntry } from '@/lib/interaction/numericEntry';

interface CommonProps {
    id?: string;
    label: string;
    /** Value in stored units — the unit the runtime keeps, not what the box shows. */
    value: number;
    onChange: (value: number) => void;
    /**
     * Factor between the stored value and the number box. Opacity is stored as
     * 0–1 but edited as 0–100, so it passes 100. Taken from the descriptor when
     * `property` names one.
     */
    displayScale?: number;
    /** Decimals the slider and the number box round to. */
    decimals?: number;
    /** Pads the readout to a fixed width, so 1 reads as "1.00" and not "1". */
    readoutFractionDigits?: number;
    /** Suffix appended to the readout only. */
    unit?: string;
    /** Readout text when the selection has no single value. */
    mixedLabel?: string;
    /** True when `value` stands in for a mixed or absent selection. */
    isMixed?: boolean;
    inputMin?: number;
    inputMax?: number;
    inputStep?: number;
    /**
     * Clamps a typed value before committing it, into `[inputMin, inputMax]`
     * where those are given and `[min, max]` otherwise.
     *
     * Only for a field with no `property`. A described one is held to its hard
     * domain and to nothing else, which is the project's rule: the slider is
     * the comfortable range, not the legal one.
     */
    clamp?: boolean;
    /** Greys out both controls, for a field that has nothing to act on yet. */
    disabled?: boolean;
    className?: string;
    labelClassName?: string;
    readoutClassName?: string;
    controlsClassName?: string;
    inputClassName?: string;
}

/**
 * Either the property this row edits, or the numbers to draw it with.
 *
 * A union rather than optional numbers beside an optional name, so a row cannot
 * be written that names a property *and* restates its range — which is the
 * disagreement this whole table exists to end.
 */
export type NumericSliderFieldProps = CommonProps & (
    | {
        /** Key into the descriptor table, which supplies range, step and scale. */
        property: string;
        min?: undefined;
        max?: undefined;
        step?: undefined;
    }
    | {
        property?: undefined;
        min: number;
        max: number;
        step: number;
    }
);

/**
 * Label, readout, slider and number box — the row the property panel uses for
 * every scalar.
 *
 * The rounding, the parse guard and the clamp live here so they cannot drift
 * between the thirty-odd properties using them. Each one was hand-written
 * before, and they had already diverged: some clamped a typed value, some let
 * it through, and the slider and the box disagreed about which fallback to show
 * for an unset property.
 */

/** A hard bound in box units, or undefined where the property has none. */
function boxBound(bound: number | undefined, displayScale: number): number | undefined {
    return bound === undefined ? undefined : bound * displayScale;
}

export function NumericSliderField({
    id,
    label,
    value,
    onChange,
    property,
    min: minProp,
    max: maxProp,
    step: stepProp,
    displayScale: displayScaleProp,
    decimals = 2,
    readoutFractionDigits,
    unit = '',
    mixedLabel = 'Mixed',
    isMixed = false,
    inputMin,
    inputMax,
    inputStep,
    clamp = false,
    disabled = false,
    className = 'space-y-1',
    labelClassName = 'text-xs',
    readoutClassName = 'text-xs text-muted-foreground',
    controlsClassName = 'flex gap-2 items-center',
    inputClassName = 'h-8 w-16 text-xs',
}: NumericSliderFieldProps) {
    // The descriptor wins where there is one. A row either names its property
    // or states its own numbers, never both.
    const descriptor = property === undefined ? undefined : describeProperty(property);
    // `soft?` because a descriptor may carry only a legal domain — `width` has
    // a floor and no comfortable range. No row names one of those, so the
    // fallback is unreachable rather than a quiet default.
    const min = descriptor?.soft?.min ?? minProp ?? 0;
    const max = descriptor?.soft?.max ?? maxProp ?? 1;
    const step = descriptor?.step ?? stepProp ?? 1;
    const displayScale = displayScaleProp ?? descriptor?.displayScale ?? 1;

    const displayDecimals = displayScale === 1 ? decimals : 0;
    const boxValue = roundNum(value * displayScale, displayDecimals);
    const shown = readoutFractionDigits === undefined
        ? String(boxValue)
        : boxValue.toFixed(readoutFractionDigits);
    const readout = isMixed ? mixedLabel : `${shown}${unit}`;

    const commit = (raw: string): void => {
        // Through the shared reader, which is what every bare number box in the
        // editor uses. This had its own parse and guarded `NaN` alone — so a
        // typed `1e999` reached the document through all seventy-six of these
        // rows, `Infinity` being truthy and finite-looking to an `isNaN` test.
        //
        // A described property is held to its hard domain and to nothing else,
        // which the reader does: a scale of 8 is unusual, an opacity of 5 is
        // not a value.
        if (descriptor && property !== undefined) {
            commitNumber(raw, onChange, { property, displayScale });
            return;
        }

        const entry = readNumericEntry(raw, { displayScale });
        if (entry.kind !== 'value') return;
        if (!clamp) {
            onChange(entry.value);
            return;
        }
        // Against the box's own bounds, not the slider's. They are the same
        // unless a caller widens them, and a caller that does means the slider
        // to cover the everyday range while the box reaches further — clamping
        // to the slider would make the extra range unreachable.
        const lower = (inputMin ?? min * displayScale) / displayScale;
        const upper = (inputMax ?? max * displayScale) / displayScale;
        onChange(Math.max(lower, Math.min(upper, entry.value)));
    };

    return (
        <div className={className}>
            <div className="flex items-center justify-between">
                <Label htmlFor={id} className={labelClassName}>{label}</Label>
                <span className={readoutClassName}>{readout}</span>
            </div>
            <div className={controlsClassName}>
                <Slider
                    id={id}
                    value={[roundNum(value, decimals)]}
                    onValueChange={([next]) => onChange(next)}
                    min={min}
                    max={max}
                    step={step}
                    disabled={disabled}
                    className="flex-1"
                />
                <NumberInput
                    type="number"
                    // The box's own bounds, which are also what the drag reads.
                    // For a described property they are the hard domain or
                    // nothing at all — an absent bound lets the drag reach
                    // wherever typing can, so one control does not answer two
                    // gestures with two different ceilings, which is what it
                    // did: the Scale box accepted a typed 8 and stopped a drag
                    // dead at 3.
                    min={descriptor ? boxBound(descriptor.hard?.min, displayScale) : inputMin ?? min * displayScale}
                    max={descriptor ? boxBound(descriptor.hard?.max, displayScale) : inputMax ?? max * displayScale}
                    step={inputStep ?? step * displayScale}
                    value={boxValue}
                    disabled={disabled}
                    onChange={(e) => commit(e.target.value)}
                    className={inputClassName}
                />
            </div>
        </div>
    );
}
